// Running a workflow or nf-core pipeline: setting up its folder, starting
// Nextflow, streaming its output to the browser (and the run's log), and
// recording how it ended.

import { isDeletingRunDir } from "../runs/deleteRun";
import { copyProjectFilesInto, ownComponentSource, writeProjectScripts } from "../workflows/projectFiles";
import fs from "node:fs";
import path from "node:path";
import type { Response } from "express";
import {
  getPipelineNextflowRequirement,
  resolvePipelineNextflowVersion,
} from "../pipelines/nextflowRequirement";
import {
  findResumableRun,
  finishRun,
  recordRunProcess,
  isRunDirInUse,
  RUN_LOG_FILE,
  recordRun,
} from "../runs/runIndex";
import { getErrorMessage } from "../utils/errors";
import type { PipelineRunRequest } from "../validation/schemas";
import {
  DEFAULT_NEXTFLOW_VERSION,
  resolveOutputName,
  sanitizeWorkflowName,
} from "./command";
import { buildNextflowLaunch } from "./nextflowLauncher";
import { preparePipelineRun, prepareScriptRun } from "./prepareRun";
import {
  buildResourceLimitsConfig,
  describeRunLimits,
  resolveRunLimits,
  resolveTimeoutMs,
} from "./resources";
import {
  createRunDirectories,
  linkProjectFiles,
  moveNextflowMetadata,
  openRunDirectories,
  restoreNextflowMetadata,
  writeInputFiles,
} from "./runDirectory";
import { describeRunExit } from "./runExit";
import { startRun } from "./runner";
import { isRunLive, registerRun, unregisterRun } from "./runRegistry";
import type { ExecutionSettings } from "./types";
import { acceptedRunParams, readConfigs } from "./runParams";
import type { RunProfile } from "./runProfile";
import { removeRunTaskContainers } from "./taskContainers";
import { isLaunchGateBusy, isLaunchLine, passLaunchGate } from "./launchGate";
import { clearRunCache, isClearingWorkflowCache } from "../runs/workflowCache";
import { buildReportsConfig } from "../runs/runReports";
import { readFeatures } from "../settings/features";
import { describeMonitorSummary, type RunningMonitor, startIoMonitor } from "../monitor/ioMonitor";
import { backendContainer, CONTAINER_RESULTS } from "./nextflowLauncher";

export interface WorkflowRunRequest {
  /** The Nextflow script ("" for a pipeline). */
  nextflowScript: string;
  workflowName: string;
  settings: ExecutionSettings;
  fileContent?: Record<string, string>;
  /** Files of fileContent that are base64 (binary files). */
  fileEncoding?: Record<string, "base64">;
  pipeline?: PipelineRunRequest;
  /** Keeps the run in this workflow's history. */
  workflowId?: string;
  /** Resume the workflow's last run: reuse its unchanged steps (Nextflow -resume). */
  resume?: boolean;
  /** Run the steps through this run profile (e.g. on SLURM). */
  runProfile?: RunProfile;
  /** nf-core component folders whose catalog version the nodes need, not the project's own copy. */
  catalogComponents?: string[];
  /** An imported project's own scripts besides the main one, by path: written next to the script. */
  projectScripts?: Record<string, string>;
  /** Run with the project's own nextflow.config (N-WAVE's config comes after it, so it wins). */
  projectConfig?: boolean;
  /** The script is the project's own code as written. */
  asWritten?: boolean;
}

/** Headers for the streamed run output. */
const STREAM_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Transfer-Encoding": "chunked",
  "Cache-Control": "no-cache",
  Connection: "keep-alive",
  // Ask proxies (nginx) not to buffer the stream, and browsers not to hold
  // back its first kilobyte to sniff the content type.
  "X-Accel-Buffering": "no",
  "X-Content-Type-Options": "nosniff",
};

/**
 * The run's folder name under `outputDirectory`: `outputName`, or with `_2`,
 * `_3`… when that folder exists, so runs never share a folder or log (an
 * empty or `{date}` naming pattern repeats).
 */
export const uniqueOutputName = (outputDirectory: string, outputName: string): string => {
  const base = path.resolve(outputDirectory);
  let candidate = outputName;
  for (let n = 2; fs.existsSync(path.join(base, candidate)); n++) {
    candidate = `${outputName}_${n}`;
  }
  return candidate;
};

/**
 * The run a resumed run continues: the workflow's last run with a cache,
 * unless a run is still going in its folder (two runs can't share one), the
 * cache is being cleared or the folder is being deleted.
 */
const findRunToResume = (workflowId: string | undefined): { id: string; dir: string } | null => {
  if (!workflowId || isClearingWorkflowCache(workflowId)) return null;
  const run = findResumableRun(workflowId);
  return run && !isRunDirInUse(run.dir, isRunLive) && !isDeletingRunDir(run.dir) ? run : null;
};

/**
 * process.errorStrategy for the run's config, when it isn't Nextflow's
 * default ("terminate"): a pipeline keeps its own (nf-core retries some
 * failures) unless another one was chosen.
 */
export const buildErrorStrategyConfig = (strategy: ExecutionSettings["errorStrategy"]): string =>
  strategy && strategy !== "terminate" ? `process.errorStrategy = '${strategy}'` : "";

/** Where a profile runs the steps, for the run's log. */
const describeProfileTarget = (profile: RunProfile): string =>
  [
    profile.executor === "slurm" ? "SLURM" : "this computer",
    profile.queue ? `partition ${profile.queue}` : null,
    profile.containerEngine === "none" ? "no containers" : profile.containerEngine,
  ]
    .filter(Boolean)
    .join(", ");

/** Log files of a resumed run, in the folder it shares with earlier runs. */
export const resumedRunLogs = (id: string): { log: string; nextflowLog: string } => ({
  log: `nwave-run.${id}.log`,
  nextflowLog: `nextflow/.nextflow.${id}.log`,
});

/**
 * Run the workflow and stream its output into `res`. The first line names
 * the run ("N-WAVE run: <id>"), which the browser uses to cancel it and
 * find its results. Setup failures before the stream starts (the run's
 * folder can't be made) answer 500; later ones end the stream with
 * "Failed to setup workflow execution: …".
 */
/** Record how a run ended; a history that can't be written doesn't stop the run's ending. */
const recordEnd = (...args: Parameters<typeof finishRun>): void => {
  try {
    finishRun(...args);
  } catch (error: unknown) {
    console.warn(`Could not record how run ${args[0]} ended:`, error);
  }
};

export const runNextflowWorkflow = async (
  request: WorkflowRunRequest,
  res: Response
): Promise<void> => {
  const { settings, pipeline } = request;
  // Set once the run is recorded, so setup failures land in its history.
  let runId: string | null = null;
  let runLog: fs.WriteStream | null = null;
  let cancelledInSetup = false;
  // Stops the nf-core installs of a run cancelled while it is set up.
  const setupAbort = new AbortController();
  // Resolves on a cancel while the run is set up (e.g. waiting at the gate).
  let onCancelled = () => {};
  const cancelled = new Promise<void>((resolve) => {
    onCancelled = resolve;
  });
  // Opens the pipeline's launch gate (see launchGate.ts) for the next run.
  let openGate = () => {};
  try {
    const name = sanitizeWorkflowName(request.workflowName);
    const outputDirectory = settings.outputDirectory || "results";
    // Identifies the run for cancellation, results, its log and the runner
    // container.
    const id = `${name}_${Date.now()}`;
    const resumed = request.resume ? findRunToResume(request.workflowId) : null;
    const dirs = resumed
      ? openRunDirectories(resumed.dir)
      : createRunDirectories(
          outputDirectory,
          uniqueOutputName(outputDirectory, resolveOutputName(settings.outputNaming, name))
        );
    console.log(`Main output directory: ${dirs.main}`);
    // A resumed run shares the folder, so it keeps its logs apart.
    const logs = resumed ? resumedRunLogs(id) : null;

    // Recorded now, so a failure while setting up is listed too.
    runId = id;
    try {
      recordRun(id, dirs.main, {
        workflowId: request.workflowId,
        workflowName: request.workflowName,
        log: logs?.log,
        nextflowLog: logs?.nextflowLog,
        resumedFrom: resumed?.id,
        features: readFeatures().features,
      });
    } catch (error: unknown) {
      console.warn(`Could not record run ${id}:`, error);
    }
    // Live from now, so its history doesn't call it interrupted while it is
    // set up; a cancel meanwhile stops it before Nextflow starts.
    registerRun(id, {
      stop: () => {
        cancelledInSetup = true;
        setupAbort.abort();
        onCancelled();
      },
    });
    // Everything sent to the browser is also kept in the run's log.
    const log = fs.createWriteStream(path.join(dirs.main, logs?.log ?? RUN_LOG_FILE), {
      flags: "a",
    });
    // A full disk ends the log, not the server; the browser still gets it all.
    let logFailed = false;
    log.on("error", (error) => {
      if (!logFailed) console.warn(`Run log of ${id} can't be written:`, error);
      logFailed = true;
    });
    runLog = log;
    const send = (text: string) => {
      res.write(text);
      if (!logFailed) log.write(text);
    };
    // The run id goes out first, before anything slow (installing nf-core
    // components can take minutes): the browser shows the run and can
    // cancel it from here on.
    res.writeHead(200, STREAM_HEADERS);
    send(`N-WAVE run: ${id}\n`);

    // The run's limits, clamped to what this server allows (see
    // resources.ts); applied as process.resourceLimits.
    const limits = resolveRunLimits(settings);
    const timeoutMs = resolveTimeoutMs(settings.executionTimeout);
    // With the report, timeline and trace every run gets (runs/runReports.ts).
    const resourceConfig = [
      buildResourceLimitsConfig(limits, timeoutMs),
      buildReportsConfig(id),
      buildErrorStrategyConfig(settings.errorStrategy),
    ]
      .filter(Boolean)
      .join("\n\n");

    const scriptPath = path.join(dirs.workflow, `${name}.nf`);
    if (pipeline) {
      console.log(
        `Running nf-core/${pipeline.name} ${pipeline.version} (-profile ${pipeline.profiles.join(",")})`
      );
    }
    const prepared = pipeline
      ? preparePipelineRun(dirs, pipeline, resourceConfig, request.runProfile)
      : await prepareScriptRun(
          dirs,
          scriptPath,
          request.nextflowScript,
          {
            useDocker: settings.useDocker,
            resourceConfig,
            profile: request.runProfile,
            otherScripts: Object.values(request.projectScripts ?? {}),
            ...(request.workflowId
              ? { ownComponent: ownComponentSource(request.workflowId, request.catalogComponents) }
              : {}),
          },
          {
            signal: setupAbort.signal,
            onInstall: (component) => send(`N-WAVE: installing ${component} …\n`),
          }
        );
    writeInputFiles(dirs.inputs, request.fileContent, request.fileEncoding);
    // An imported project's own scripts (its subworkflows and modules as written), where its includes find them.
    if (!pipeline && request.projectScripts) {
      const written = writeProjectScripts(dirs.workflow, request.projectScripts);
      if (written > 0) send(`N-WAVE: added ${written} script${written === 1 ? "" : "s"} of the imported project\n`);
    }
    // An imported project's other files (lib/, bin/, assets/, …) next to the
    // script, where its code finds them (projectDir).
    let copied = 0;
    if (!pipeline && request.workflowId) {
      copied = copyProjectFilesInto(request.workflowId, dirs.workflow, {
        ownComponents: true,
        catalogComponents: request.catalogComponents ?? [],
        withConfig: request.projectConfig === true,
      });
      if (copied > 0) send(`N-WAVE: added ${copied} file${copied === 1 ? "" : "s"} of the imported project (lib/, bin/, assets/, …)\n`);
    }
    if (request.asWritten || copied > 0) linkProjectFiles(dirs, `${name}.nf`);
    if (resumed) restoreNextflowMetadata(dirs);

    const selectedNextflowVersion =
      settings.nextflowVersion || DEFAULT_NEXTFLOW_VERSION;
    // A pipeline may need a newer Nextflow than the one selected
    // (nf-core/rnaseq 3.27.0 needs 25.10.4); run it with that version.
    // So may an imported project, as its manifest says (nextflowVersion = '!>=25.04.0').
    const requiredNextflowVersion = pipeline
      ? await getPipelineNextflowRequirement(pipeline.name, pipeline.version)
      : (settings.requiredNextflowVersion ?? null);
    const nextflowVersion = resolvePipelineNextflowVersion(
      selectedNextflowVersion,
      requiredNextflowVersion
    );
    const raisedNextflowVersion = nextflowVersion !== selectedNextflowVersion;

    const launch = await buildNextflowLaunch({
      runId: id,
      runDir: dirs.main,
      scriptName: name,
      scriptPath,
      pipeline: pipeline
        ? {
            name: pipeline.name,
            version: pipeline.version,
            profiles: pipeline.profiles,
            withParamsFile: Object.keys(pipeline.params).length > 0,
          }
        : undefined,
      hasNfCoreModules: prepared.hasNfCoreModules,
      useProcessDocker: prepared.useProcessDocker,
      maxCpus: limits.cpus,
      maxMemory: limits.memory,
      runParams: pipeline
        ? undefined
        : acceptedRunParams(request.nextflowScript, readConfigs(dirs.workflow)),
      nextflowVersion,
      raisedNextflowVersion,
      resume: Boolean(resumed),
      nextflowLog: logs?.nextflowLog,
      executor: request.runProfile?.executor,
    });
    console.log(`Executing: ${launch.command}`);
    console.log(`Working directory: ${dirs.main}`);

    if (cancelledInSetup) {
      unregisterRun(id);
      send("\nExecution cancelled\n");
      recordEnd(id, "cancelled");
      log.end();
      res.end();
      return;
    }
    send(`${describeRunLimits(limits, timeoutMs)}\n`);
    if (request.runProfile) {
      send(
        `N-WAVE: running through the profile "${request.runProfile.name}" (${describeProfileTarget(request.runProfile)}).\n`
      );
    }
    if (resumed) {
      send(
        `N-WAVE: resuming run ${resumed.id}; steps whose code and inputs haven't changed are reused from its cache.\n`
      );
    } else if (request.resume) {
      send("N-WAVE: nothing to resume (no earlier run of this workflow has a cache, or one is still running); running every step.\n");
    }
    if (pipeline && raisedNextflowVersion) {
      send(
        `N-WAVE: nf-core/${pipeline.name} ${pipeline.version} needs Nextflow ${requiredNextflowVersion} or newer; this run uses ${nextflowVersion}.\n`
      );
    } else if (raisedNextflowVersion) {
      send(
        `N-WAVE: the imported project needs Nextflow ${requiredNextflowVersion} or newer (its manifest); this run uses ${nextflowVersion}.\n`
      );
    }

    // Runs of one pipeline get past its download one at a time.
    if (pipeline) {
      const gate = `nf-core/${pipeline.name}`;
      if (isLaunchGateBusy(gate)) {
        send(`N-WAVE: waiting for another run of ${gate} to finish downloading it.\n`);
      }
      // A cancel doesn't wait for the gate; the run still opens it for the
      // next one when its turn comes.
      const passed = passLaunchGate(gate);
      await Promise.race([passed, cancelled]);
      if (cancelledInSetup) {
        void passed.then((open) => open());
        unregisterRun(id);
        send("\nExecution cancelled\n");
        recordEnd(id, "cancelled");
        log.end();
        res.end();
        return;
      }
      openGate = await passed;
    }
    // The I/O monitor (Global Settings → I/O monitor): attached before
    // Nextflow starts, so it sees the run's first file accesses.
    let monitor: RunningMonitor | null = null;
    if (readFeatures().features.ioMonitor) {
      const inContainer = Boolean(launch.containerName);
      monitor = await startIoMonitor({
        runId: id,
        runDir: dirs.main,
        resultsRoot: inContainer ? CONTAINER_RESULTS : path.dirname(dirs.main),
        results: inContainer ? { volumesFrom: backendContainer() } : { bind: path.dirname(dirs.main) },
        say: send,
      });
      if (cancelledInSetup) {
        await monitor?.stop();
        openGate();
        unregisterRun(id);
        send("\nExecution cancelled\n");
        recordEnd(id, "cancelled");
        log.end();
        res.end();
        return;
      }
    }
    const run = startRun({
      command: launch.command,
      cwd: dirs.main,
      timeoutMs,
      containerName: launch.containerName,
      // Task containers still stopping (or orphaned when Nextflow had to be
      // killed) are removed before the run is reported as stopped.
      cleanUpAfterStop: async () => {
        const removed = await removeRunTaskContainers(path.basename(dirs.main));
        if (removed > 0) {
          send(`\nN-WAVE: removed ${removed} task container${removed === 1 ? "" : "s"} of the stopped run.\n`);
        }
      },
      onOutput: (output) => {
        console.log(`OUTPUT: ${output}`);
        if (isLaunchLine(output)) openGate();
        send(output);
      },
      onExit: (exit) => {
        openGate();
        const ending = describeRunExit(exit, {
          limits,
          timeoutMs,
          runDir: dirs.main,
        });
        console.log(`Execution ${id} ${ending.status}`);
        send(ending.output);
        if (ending.status === "succeeded") moveNextflowMetadata(dirs);
        // A failed run's cache is deleted before the run counts as ended, so
        // no page offers to resume from it and no run resumes into it meanwhile.
        let cleanup: Promise<void> = Promise.resolve();
        if (ending.status === "failed" && settings.cleanupOnFailure) {
          send("N-WAVE: cleanup on failure is on, so the run's work directory is deleted; Resume can't reuse its steps.\n");
          cleanup = clearRunCache(dirs.main).catch((error: unknown) =>
            console.warn(`Could not delete the work directory of run ${id}:`, error)
          );
        }
        void cleanup.then(() => {
          unregisterRun(id);
          recordEnd(id, ending.status, ending.summary);
          // The run has ended: the page may edit the workflow again.
          res.end();
          if (!monitor) {
            log.end();
            return;
          }
          // The monitor stops after the run, keeping its logs in the run's
          // folder; its summary goes into the run's log (the run panel asks
          // for the monitor's numbers until it has stopped).
          const note = (text: string) => {
            if (!logFailed) log.write(text);
          };
          monitor
            .stop()
            .then(
              (summary) => note(describeMonitorSummary(summary)),
              (error: unknown) => note(`N-WAVE: the I/O monitor didn't stop cleanly: ${getErrorMessage(error)}\n`)
            )
            .finally(() => log.end());
        });
      },
    });
    registerRun(id, run);
    // So a backend started after this one can stop what is left of the run.
    try {
      recordRunProcess(id, {
        processGroup: run.processGroup,
        runnerContainer: launch.containerName,
      });
    } catch (error: unknown) {
      console.warn(`Could not record run ${id}'s process:`, error);
    }
  } catch (error: unknown) {
    openGate();
    // Cancelled while installing: the stopped download is no failure.
    if (cancelledInSetup && runId) {
      unregisterRun(runId);
      res.write("\nExecution cancelled\n");
      runLog?.write("\nExecution cancelled\n");
      recordEnd(runId, "cancelled");
      runLog?.end();
      res.end();
      return;
    }
    console.error("Setup error:", error);
    const message = `Failed to setup workflow execution: ${getErrorMessage(error)}`;
    if (runId) {
      unregisterRun(runId);
      runLog?.write(`\n${message}\n`);
      recordEnd(runId, "failed", getErrorMessage(error));
    }
    runLog?.end();
    if (res.headersSent) {
      res.write(`\n${message}\n`);
      res.end();
      return;
    }
    res
      .status(500)
      .json({ error: message, ...(runId ? { runId } : {}) });
  }
};
