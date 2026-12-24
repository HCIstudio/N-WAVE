// The fidelity checks (#402): import each pipeline as the import dialog does,
// export it as "Export project" does, and compare the export with the
// original code. Writes a table per pipeline and compares the numbers with
// the committed baseline: a number that gets worse fails.
//
//   npx vite-node scripts/fidelity/run.ts -- [options] [pipeline ids…]
//
//   --small             only the small set (as CI runs on every pull request)
//   --shard <i>/<n>     only every n-th pipeline, from the i-th (CI runs all of them in n jobs)
//   --nextflow          also run `nextflow lint` and `nextflow run -preview -profile test`
//                       (needs Java; the Nextflow launcher is downloaded when not on PATH)
//   --stub              also run the original and the export with `-stub -profile test`
//                       and compare their tasks (implies --nextflow)
//   --run               also run the original and the export with `-profile test` (and docker)
//                       and compare the files they publish, for the pipelines small enough
//                       (`run` in pipelines.ts; implies --nextflow)
//   --generated         export every workflow from the canvas, not the project's code as written
//   --update-baseline   write today's numbers into baseline.json instead of comparing
//   --cache <dir>       where pipelines are cloned (default: $TMPDIR/nwave-fidelity)
//   --out <dir>         where the exports, results.json and results.md go
//                       (default: <cache>/out)

import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import type { Edge, Node } from "@xyflow/react";
import type { NodeData } from "../../src/components/nodes/BaseNode";
import { buildProjectFiles, isExecutable, type ProjectFileContent, resolveNfCoreComponents } from "../../src/export/exportProject";
import { generateNextflowScript } from "../../src/generators/core/generateNextflowScript";
import { checkWorkflow } from "../../src/pages/workflow/workflowCheck";
import { catalogComponentsOf } from "../../src/project/projectComponents";
import { withRunValues } from "../../src/project/runValues";
import { laterNextflowVersion, withProjectConfig } from "../../src/project/projectConfig";
import { registerDynamicNodeDefinitions } from "../../src/registry/nodeDefinitions";
import catalog from "../../src/registry/nfcore/catalog.json";
import { getWorkflowInputFiles } from "../../src/utils/inputFiles";
import { importNextflowScript, type NfCoreCatalogForImport } from "../../src/workflows/import/importScript";
import { readProject } from "../../src/workflows/import/readProject";
import { projectSettings } from "../../src/workflows/importNextflowWorkflow";
import { groupProblem, renamedGroup, withGroup, withoutGroup } from "../../src/groups/groups";
import { boxesOf, compareDag, type DagComparison, readCanvas, readDag } from "./dag";
import { canKeepAsWritten, type ImportedSource, importedSourceFor, preserveSource, preservedExport, withoutNwaveParts } from "../../src/project/preservedSource";
import { compareWorkflows, differingFiles, isConfigDownloadFailure, median, type ProjectTexts, type WorkflowComparison } from "./compare";
import { type FidelityPipeline, PIPELINES } from "./pipelines";

const here = dirname(new URL(import.meta.url).pathname);
const BASELINE = join(here, "baseline.json");

// ---------------------------------------------------------------- options

const args = process.argv.slice(2).filter((arg) => arg !== "--");
const flag = (name: string) => args.includes(name);
const option = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const optionValues = new Set(["--cache", "--out", "--shard"].flatMap((name) => (option(name) ? [option(name)] : [])));
const wanted = args.filter((arg) => !arg.startsWith("--") && !optionValues.has(arg));
const runStub = flag("--stub");
const runReal = flag("--run");
/** Export as N-WAVE did before it kept a project's own code (to compare). */
const preserve = !flag("--generated");
const runNextflow = flag("--nextflow") || runStub || runReal;
const cacheDir = resolve(option("--cache") ?? join(tmpdir(), "nwave-fidelity"));
const outDir = resolve(option("--out") ?? join(cacheDir, "out"));
const shard = /^(\d+)\/(\d+)$/.exec(option("--shard") ?? "");
if (option("--shard") !== undefined && (!shard || Number(shard[1]) < 1 || Number(shard[1]) > Number(shard[2]))) throw new Error("--shard takes <i>/<n>, like 2/8");
const selected = PIPELINES.filter((pipeline) => (wanted.length > 0 ? wanted.includes(pipeline.id) : !flag("--small") || pipeline.small)).filter(
  (_, index) => !shard || index % Number(shard[2]) === Number(shard[1]) - 1,
);

// ---------------------------------------------------------------- files

/** Clone a pipeline at its ref, once. */
const checkout = (pipeline: FidelityPipeline): string => {
  const dir = join(cacheDir, "src", pipeline.id);
  // A pattern project: copied fresh, so Nextflow's runs of it stay out of the repository.
  if (pipeline.local) {
    rmSync(dir, { recursive: true, force: true });
    cpSync(join(here, "patterns", pipeline.local), dir, { recursive: true });
    return dir;
  }
  if (existsSync(join(dir, ".done"))) return dir;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dirname(dir), { recursive: true });
  execFileSync("git", ["clone", "--quiet", "--depth", "1", "--branch", pipeline.ref, pipeline.repository, dir], { stdio: "inherit" });
  rmSync(join(dir, ".git"), { recursive: true, force: true });
  writeFileSync(join(dir, ".done"), "");
  return dir;
};

/** Every file under a folder, by path from it. */
const readTree = (root: string): Record<string, Uint8Array> => {
  const entries: Record<string, Uint8Array> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === ".done") continue;
      // What Nextflow's runs of the original leave in its folder (its work and logs go elsewhere, but not its history).
      if (dir === root && (name === "work" || name === ".nextflow" || name.startsWith(".nextflow.log"))) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else entries[relative(root, path)] = new Uint8Array(readFileSync(path));
    }
  };
  walk(root);
  return entries;
};

const asText = (content: ProjectFileContent): string => (typeof content === "string" ? content : new TextDecoder().decode(content));

const texts = (files: Record<string, ProjectFileContent>): ProjectTexts =>
  Object.fromEntries(Object.entries(files).filter(([path]) => /\.(nf|config)$/.test(path)).map(([path, content]) => [path, asText(content)]));

const writeTree = (root: string, files: Record<string, ProjectFileContent>) => {
  rmSync(root, { recursive: true, force: true });
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    // As the export's zip has them: bin/ (on Nextflow's PATH) and run.sh executable.
    writeFileSync(target, content, isExecutable(path) ? { mode: 0o755 } : {});
  }
};

// ---------------------------------------------------------------- nf-core files

interface CatalogEntry {
  id: string;
  source: { commit: string; path: string };
  files?: { paths?: string[] };
}
const catalogEntries = new Map<string, CatalogEntry>(
  [...(catalog as { modules: CatalogEntry[] }).modules, ...((catalog as { subworkflows?: CatalogEntry[] }).subworkflows ?? [])].map((entry) => [
    entry.id,
    entry,
  ]),
);

/** The files of an nf-core component at the catalog's commit, cached on disk. */
const componentFiles = async (id: string): Promise<Record<string, string>> => {
  const entry = catalogEntries.get(id);
  if (!entry) throw new Error(`${id} is not in the nf-core catalog`);
  const files: Record<string, string> = {};
  for (const file of entry.files?.paths ?? ["main.nf", "meta.yml"]) {
    const cached = join(cacheDir, "nf-core", entry.source.commit, entry.source.path, file);
    if (!existsSync(cached)) {
      const url = `https://raw.githubusercontent.com/nf-core/modules/${entry.source.commit}/${entry.source.path}/${file}`;
      const response = await fetch(url);
      if (response.status === 404) continue;
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      mkdirSync(dirname(cached), { recursive: true });
      writeFileSync(cached, await response.text());
    }
    files[file] = readFileSync(cached, "utf8");
  }
  return files;
};

/** The nf-core files a script needs from the catalog: those the project has no own copy of. */
const nfCoreFiles = async (script: string, own: Record<string, ProjectFileContent>) => {
  const subworkflowFiles: Record<string, Record<string, string>> = {};
  const ownFile = (dir: string, file: string) => own[`${dir}/${file}`] ?? own[`${dir}.nf`];
  for (;;) {
    const { unresolved } = resolveNfCoreComponents(script, (name) => {
      const mine = ownFile(`subworkflows/nf-core/${name}`, "main.nf");
      return mine === undefined ? subworkflowFiles[name]?.["main.nf"] : asText(mine);
    });
    if (unresolved.length === 0) break;
    for (const name of unresolved) subworkflowFiles[name] = await componentFiles(`nf-core/subworkflows/${name}`);
  }
  // The project's own copies too: what they include decides the modules (the export keeps them as they are).
  for (const path of Object.keys(own)) {
    const name = path.match(/^subworkflows\/nf-core\/(.+)\/main\.nf$/)?.[1];
    if (name && !subworkflowFiles[name]) subworkflowFiles[name] = { "main.nf": asText(own[path]) };
  }
  const { modules } = resolveNfCoreComponents(script, (name) => {
    const mine = ownFile(`subworkflows/nf-core/${name}`, "main.nf");
    return mine === undefined ? subworkflowFiles[name]?.["main.nf"] : asText(mine);
  });
  const moduleFiles: Record<string, Record<string, string>> = {};
  for (const module of modules) {
    if (ownFile(`modules/nf-core/${module}`, "main.nf") === undefined) moduleFiles[module] = await componentFiles(`nf-core/${module}`);
  }
  return { moduleFiles, subworkflowFiles };
};

// ---------------------------------------------------------------- import and export

interface Imported {
  nodes: Node<NodeData>[];
  edges: Edge[];
  warnings: string[];
  settings: ReturnType<typeof projectSettings>;
  /** What the import keeps to write the project back as written. */
  source: ImportedSource;
}

/** Import a project's files as the import dialog does (subworkflows grouped). */
const importProject = (entries: Record<string, ProjectFileContent>): { imported: Imported; support: Record<string, Uint8Array>; main: string } => {
  const project = readProject(entries);
  const result = importNextflowScript(project.source.trim(), {
    catalog: catalog as unknown as NfCoreCatalogForImport,
    files: project.files,
    path: project.path,
    config: project.config,
    inputs: project.inputs,
    groupSubworkflows: true,
    // As the app imports it: a project kept as written keeps its config too.
    configAsWritten: preserve && project.config !== undefined && canKeepAsWritten(project.path, project.files[project.path] ?? project.source),
  });
  registerDynamicNodeDefinitions(result.definitions);
  return {
    imported: {
      nodes: result.nodes,
      edges: result.edges,
      warnings: result.warnings,
      settings: projectSettings(project.config || undefined),
      source: importedSourceFor({
        rawSource: project.source,
        files: project.files,
        path: project.path,
        groupOrigins: result.groupOrigins,
        nodes: result.nodes,
        edges: result.edges,
      }),
    },
    support: project.support,
    main: project.path,
  };
};

/** Export an imported canvas as "Export project" does. */
const exportProject = async (name: string, imported: Imported, support: Record<string, Uint8Array>) => {
  const settings = imported.settings;
  const generate = (nodes: Node<NodeData>[], edges: Edge[]) => generateNextflowScript(nodes, edges, name, "results", "{workflow_name}");
  const kept = preserve ? preservedExport(imported.source, imported.nodes, imported.edges, generate) : null;
  // As "Export project" does (pages/workflow/workflowExport.ts).
  const ownConfig = preserve && !kept ? imported.source.files["nextflow.config"] : undefined;
  const script = kept?.script ?? (ownConfig !== undefined ? generate(imported.nodes, imported.edges) : withProjectConfig(generate(imported.nodes, imported.edges), settings.project?.config));
  const { moduleFiles, subworkflowFiles } = await nfCoreFiles([script, ...Object.values(kept?.preserved.files ?? {})].join("\n"), support);
  return buildProjectFiles({
    workflowName: name,
    script,
    ...(kept ? { preserved: kept.preserved } : {}),
    ...(ownConfig !== undefined ? { ownConfig } : {}),
    inputFiles: getWorkflowInputFiles(imported.nodes),
    moduleFiles,
    subworkflowFiles,
    nextflowVersion: laterNextflowVersion(settings.nextflow.version, settings.project?.nextflowVersion),
    projectFiles: support,
    catalogComponents: kept ? [] : catalogComponentsOf(imported.nodes),
  });
};

// ---------------------------------------------------------------- Nextflow

const launcher = (): string => {
  const onPath = spawnSync("sh", ["-c", "command -v nextflow"], { encoding: "utf8" }).stdout.trim();
  if (onPath) return onPath;
  const local = join(cacheDir, "bin", "nextflow");
  if (!existsSync(local)) {
    mkdirSync(dirname(local), { recursive: true });
    execFileSync("sh", ["-c", `curl -fsSL https://get.nextflow.io -o '${local}' && chmod +x '${local}'`], { stdio: "inherit" });
  }
  return local;
};

interface NextflowOutcome {
  ok: boolean;
  /** The first line that says what went wrong. */
  error?: string;
  /** Tasks by process name (stub runs). */
  tasks?: Record<string, number>;
}

export const errorLine = (output: string): string | undefined => {
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^Picked up _JAVA_OPTIONS/.test(line) && !/^-- Check '\.nextflow\.log'/.test(line))
    // A stack trace's frames say nothing without what was thrown above them.
    .filter((line) => !/^(at [\w.$/<>]+\(|\.\.\. \d+ more)/.test(line));
  const at = lines.findIndex((text) => /^(ERROR|Error|- cause:|Caused by|.*error:)/.test(text) || /Script compilation error/.test(text) || /^(Exception in thread|[\w.]+\.\w*(Error|Exception)\b)/.test(text));
  // The line and what it goes on to say (a validation error lists the parameters below it).
  const said = at === -1 ? lines.slice(-1) : lines.slice(at, at + 3);
  return said.join(" ").slice(0, 400) || undefined;
};

/**
 * Nextflow's environment: the version, and no AWS credentials, so public test data on S3
 * (nf-core's iGenomes) is read anonymously, as on a CI runner.
 */
const nextflowEnv = (version: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, NXF_VER: version, NXF_ANSI_LOG: "false", NXF_DISABLE_CHECK_LATEST: "true" };
  for (const name of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_PROFILE"]) delete env[name];
  return env;
};

/** Pauses before another try at a config file that couldn't be downloaded. */
const DOWNLOAD_PAUSES = [10_000, 30_000];

/** Runs Nextflow, again after a pause when a config file from the web couldn't be read. */
const launchNextflow = (dir: string, version: string, command: string[], timeout: number) => {
  for (let attempt = 0; ; attempt++) {
    const result = spawnSync(launcher(), command, {
      cwd: dir,
      env: nextflowEnv(version),
      encoding: "utf8",
      timeout,
      maxBuffer: 64 * 1024 * 1024,
    });
    const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    const pause = DOWNLOAD_PAUSES[attempt];
    if (result.status === 0 || pause === undefined || !isConfigDownloadFailure(output)) return { ok: result.status === 0, stdout: result.stdout ?? "", output };
    console.warn(`A config file couldn't be downloaded, trying again in ${pause / 1000} s: ${errorLine(output)}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
  }
};

const nextflow = (dir: string, version: string, command: string[], timeout = 20 * 60_000): { ok: boolean; output: string } => {
  const { ok, output } = launchNextflow(dir, version, command, timeout);
  return { ok, output };
};

const lint = (dir: string, version: string): NextflowOutcome => {
  // `nextflow lint` arrived in 25.04; 25.04's stops with an error of its own on some projects (ErrorCollector).
  const { ok, output } = nextflow(dir, laterNextflowVersion(version, "25.10.4"), ["lint", "-o", "concise", "."]);
  const errors = output.match(/(\d+) files? had (\d+) errors?/);
  return ok && !errors ? { ok: true } : { ok: false, error: errorLine(output) };
};

/** `-profile test` where the pipeline has a test profile (nf-core's do; small examples run on their defaults). */
const testProfile = (dir: string): string[] => {
  const configs = ["nextflow.config", "conf/test.config"].map((file) => join(dir, file)).filter(existsSync);
  return configs.some((file) => /\btest\s*\{|includeConfig\s+['"][^'"]*test\.config/.test(readFileSync(file, "utf8"))) ? ["-profile", "test"] : [];
};

/**
 * `--outdir <out>` where the project has that parameter: a project that declares its parameters
 * (a typed `params { }` block) stops on one it doesn't declare.
 */
const outdirOption = (dir: string, out: string): string[] => {
  const declares = ["main.nf", "nextflow.config"].map((file) => join(dir, file)).some((file) => existsSync(file) && /\boutdir\b/.test(readFileSync(file, "utf8")));
  return declares ? ["--outdir", out] : [];
};

/** How long a preview may take: one that hasn't ended by then waits on something that never comes. */
const PREVIEW_TIMEOUT = 8 * 60_000;
/** A stub run's tasks touch files only: one that runs longer waits on something it never gets. */
const STUB_TIMEOUT = 30 * 60_000;

/**
 * Why a preview didn't end, from its log: the operators Nextflow names as still waiting (a preview
 * runs no task, so an operator that waits on a task's output waits for ever).
 */
const previewHang = (log: string, timeout = PREVIEW_TIMEOUT): string => {
  const text = existsSync(log) ? readFileSync(log, "utf8") : "";
  const active = text.match(/The following nodes are still active:\n((?:\s+\[[^\n]*\n)+)/)?.[1];
  const nodes = active ? [...active.matchAll(/\[(\w+)\]\s*([^\n]*)/g)].map((match) => `${match[1]} ${match[2].trim()}`) : [];
  // Tasks submitted that never completed (a stub run): what ran when it was stopped.
  const submitted = [...text.matchAll(/Submitted process > (\S+(?: \([^)]*\))?)/g)].map((match) => match[1]);
  const completed = new Set([...text.matchAll(/Task completed > TaskHandler\[[^\]]*?name: ([^;]+);/g)].map((match) => match[1].trim()));
  const running = submitted.filter((task) => !completed.has(task));
  const waiting = [...running.map((task) => `task ${task}`), ...nodes];
  return `doesn't end within ${timeout / 60_000} minutes${waiting.length > 0 ? `, still waiting: ${waiting.slice(0, 6).join(", ")}${waiting.length > 6 ? ", …" : ""}` : ""}`;
};

const preview = (dir: string, version: string, out: string, dag?: string): NextflowOutcome => {
  const log = join(out, "nextflow.log");
  const started = Date.now();
  const { ok, output } = nextflow(dir, version, ["-log", log, "run", "main.nf", "-preview", ...testProfile(dir), ...outdirOption(dir, out), "-work-dir", join(out, "work"), ...(dag ? ["-with-dag", dag] : [])], PREVIEW_TIMEOUT);
  if (ok) return { ok: true };
  return { ok: false, error: Date.now() - started >= PREVIEW_TIMEOUT ? previewHang(log) : errorLine(output) };
};

/**
 * The config Nextflow resolves for a project with its test profile (`nextflow config`), its folder
 * and the time of day made alike; null when Nextflow can't read it.
 */
const resolvedConfig = (dir: string, version: string): string | null => {
  const result = launchNextflow(dir, version, ["config", ...stubProfiles(dir), "."], 5 * 60_000);
  if (!result.ok) return null;
  return result.stdout.split(dir).join("<project>").replace(/\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}/g, "<time>");
};

/** The first line where two configs differ, as `original → export`. */
const firstDifference = (original: string, other: string): string => {
  const a = original.split("\n");
  const b = other.split("\n");
  const at = a.findIndex((line, index) => line !== b[index]);
  const index = at === -1 ? a.length : at;
  return `${(a[index] ?? "").trim() || "(end)"} → ${(b[index] ?? "").trim() || "(end)"}`;
};

/** Docker runs here (a stub still runs its tool for its version, in the tool's container). */
let dockerRuns: boolean | undefined;
const hasDocker = (): boolean => {
  dockerRuns ??= spawnSync("docker", ["info"], { encoding: "utf8", timeout: 30_000 }).status === 0;
  return dockerRuns;
};

/** The profiles a stub run uses: the test profile, and the pipeline's docker profile where Docker runs. */
const stubProfiles = (dir: string): string[] => {
  const test = testProfile(dir);
  const config = join(dir, "nextflow.config");
  const docker = hasDocker() && existsSync(config) && /\bdocker\s*\{/.test(readFileSync(config, "utf8"));
  const profiles = [...(test.length > 0 ? ["test"] : []), ...(docker ? ["docker"] : [])];
  return profiles.length > 0 ? ["-profile", profiles.join(",")] : [];
};

const stub = (dir: string, version: string, out: string): NextflowOutcome => {
  const trace = join(out, "trace.txt");
  const started = Date.now();
  const { ok, output } = nextflow(dir, version, ["-log", join(out, "nextflow.log"), "run", "main.nf", "-stub", ...stubProfiles(dir), ...outdirOption(dir, out), "-work-dir", join(out, "work"), "-with-trace", trace], STUB_TIMEOUT);
  if (!ok) return { ok: false, error: Date.now() - started >= STUB_TIMEOUT ? previewHang(join(out, "nextflow.log"), STUB_TIMEOUT) : errorLine(output) };
  const tasks: Record<string, number> = {};
  const rows = existsSync(trace) ? readFileSync(trace, "utf8").split("\n").slice(1).filter(Boolean) : [];
  const header = existsSync(trace) ? readFileSync(trace, "utf8").split("\n")[0].split("\t") : [];
  const nameColumn = header.indexOf("name");
  for (const row of rows) {
    const name = (row.split("\t")[nameColumn] ?? "").replace(/\s*\(.*\)$/, "").split(":").at(-1) ?? "";
    tasks[name] = (tasks[name] ?? 0) + 1;
  }
  return { ok: true, tasks };
};

/** Files a run publishes, by path from its output folder: not Nextflow's reports, whose names carry the time. */
const publishedFiles = (root: string): string[] => {
  if (!existsSync(root)) return [];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(relative(root, path));
    }
  };
  walk(root);
  return files.filter((path) => !path.startsWith("pipeline_info/")).sort();
};

/** A run with the test profile (`-profile test,docker`): the files it publishes. */
const realRun = (dir: string, version: string, out: string): NextflowOutcome & { files?: string[] } => {
  const results = join(out, "results");
  rmSync(out, { recursive: true, force: true });
  const { ok, output } = nextflow(dir, version, ["-log", join(out, "nextflow.log"), "run", "main.nf", ...stubProfiles(dir), ...outdirOption(dir, results), "-work-dir", join(out, "work")], 90 * 60_000);
  if (!ok) return { ok: false, error: errorLine(output) };
  // A project without --outdir publishes where its code says, in its folder.
  return { ok: true, files: publishedFiles(outdirOption(dir, results).length > 0 ? results : join(dir, "results")) };
};

// ---------------------------------------------------------------- results

export interface PipelineResult {
  id: string;
  /** Import notes, and the workflow check's errors and warnings. */
  importNotes: number;
  checkErrors: number;
  checkWarnings: number;
  /** The project's own workflows the main script reaches, and how many the export keeps. */
  workflows: number;
  kept: number;
  sameFile: number;
  sameInterface: number;
  medianSimilarity: number;
  /** The export imported and exported again gives the same files. */
  secondExportIdentical: boolean;
  secondExportDiffers?: string[];
  nextflowVersion?: string;
  lint?: NextflowOutcome;
  preview?: NextflowOutcome;
  originalPreview?: NextflowOutcome;
  originalLint?: NextflowOutcome;
  stub?: NextflowOutcome;
  originalStub?: NextflowOutcome;
  /** `nextflow config` of the export with the test profile is the original's (#406). */
  sameConfig?: boolean;
  configDifference?: string;
  /** Config a run of the unedited project adds to the project's own (N-WAVE's settings for its steps): none (#406). */
  runConfig?: string;
  /** Runs with the test profile (--run), and whether the export published the same files as the original. */
  run?: NextflowOutcome;
  originalRun?: NextflowOutcome;
  sameFiles?: boolean;
  /** Files only one of them published (at most 20). */
  filesDiffer?: string[];
  /** Stub runs: every process ran as many tasks as in the original. */
  sameTasks?: boolean;
  /** Nextflow's graph of the original (its preview) against the canvas: what the canvas has of it. */
  dag?: DagComparison;
  error?: string;
  notes?: string[];
  problems?: string[];
  details?: WorkflowComparison[];
  /** Each edit's export compared with the original (#410). */
  edits?: Record<string, EditResult & { rewrittenNames?: string[]; patchedNames?: string[]; changed?: string[]; why?: Record<string, string> }>;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

// ---------------------------------------------------------------- edits (#410)

/** An edit of an imported canvas, and what its export should keep. */
interface Edit {
  id: string;
  /** The edited canvas, or null when the pipeline has nothing to edit this way. */
  apply: (nodes: Node<NodeData>[], edges: Edge[], script: string, config: string) => { nodes: Node<NodeData>[]; edges: Edge[] } | null;
}

const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** The process in the most nested group that has an output: where an edit inside a subworkflow goes. */
const innermostStep = (nodes: Node<NodeData>[]): Node<NodeData> | undefined =>
  nodes
    .filter((node) => node.type === "process" && typeof node.data.group === "string" && (node.data.outputs ?? []).length > 0)
    .sort((a, b) => ((b.data.groupParents as string[] | undefined)?.length ?? 0) - ((a.data.groupParents as string[] | undefined)?.length ?? 0))[0];

/** Two steps of the innermost subworkflow, one reading the other's output, that can be grouped. */
const groupablePair = (nodes: Node<NodeData>[], edges: Edge[]): string[] | null => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const steps = nodes
    .filter((node) => node.type === "process" && typeof node.data.group === "string" && !node.data.branch)
    .sort((a, b) => ((b.data.groupParents as string[] | undefined)?.length ?? 0) - ((a.data.groupParents as string[] | undefined)?.length ?? 0));
  for (const step of steps) {
    for (const edge of edges.filter((candidate) => candidate.source === step.id)) {
      const next = byId.get(edge.target);
      if (next?.type !== "process" || next.data.group !== step.data.group || next.data.branch) continue;
      const pair = [step.id, next.id];
      if (groupProblem(nodes, edges, pair, "FIDELITY_GROUP") === null) return pair;
    }
  }
  return null;
};

const EDITS: Edit[] = [
  // Moving steps changes no code: the export is the project as written.
  { id: "moved", apply: (nodes, edges) => ({ nodes: nodes.map((node) => ({ ...node, position: { x: node.position.x + 40, y: node.position.y + 40 } })), edges }) },
  // A step's resources: only the config changes.
  {
    id: "cpus",
    apply: (nodes, edges) => {
      // As an nf-core module's settings panel does: resources overridden, with their CPUs.
      const module = (node: Node<NodeData>) => typeof node.data.nwaveNfCoreModuleId === "string" && node.data.nfcoreSubworkflowTakes === undefined && node.data.nwaveNfCoreSupportsResources !== false;
      const step = innermostStep(nodes.filter(module));
      if (!step) return null;
      return { nodes: nodes.map((node) => (node.id === step.id ? { ...node, data: { ...node.data, overrideResources: true, cpus: 3 } } : node)), edges };
    },
  },
  // A step's setting (a value it is given): its call changes.
  {
    id: "setting",
    apply: (nodes, edges, script) => {
      // A value the code shows (one N-WAVE leaves out of its code changes nothing to keep).
      // Not a list or map (`[ [:], fasta ]`): text in its place would give a step what it can't take.
      const shown = (value: unknown) => typeof value === "string" && value.trim().length > 2 && !/^[[{]/.test(value.trim()) && script.includes(value.trim());
      const step = nodes.find((node) => typeof node.data.group === "string" && Object.values((node.data.customNodeValues as Record<string, unknown> | undefined) ?? {}).some(shown));
      if (!step) return null;
      const values = { ...(step.data.customNodeValues as Record<string, unknown>) };
      const key = Object.keys(values).find((name) => shown(values[name])) as string;
      // As the step's settings panel would: a box ticked the other way, a number one more, else text.
      const type = ((step.data.customNodeValueInputs as Array<{ name: string; settingType?: string }> | undefined) ?? []).find((input) => input.name === key)?.settingType;
      const value = String(values[key]).trim();
      values[key] = type === "boolean" ? String(value !== "true") : type === "integer" && /^-?\d+$/.test(value) ? String(Number(value) + 1) : "'fidelity'";
      return { nodes: nodes.map((node) => (node.id === step.id ? { ...node, data: { ...node.data, customNodeValues: values } } : node)), edges };
    },
  },
  // A parameter's default changed: set in a Parameters node, as the project panel's "use in runs" does.
  {
    id: "parameter",
    apply: (nodes, edges, _script, config) => {
      // One no step computes with: a report's title, else a new one.
      const name = config.match(/^\s+(\w*title\w*)\s*=/m)?.[1] ?? "fidelity_title";
      const create = (): Node<NodeData> => ({ id: "fidelity_parameters", type: "parameters", position: { x: 0, y: -300 }, data: { label: "Parameters", icon: "Settings2", parameters: [], outputs: [] } as unknown as NodeData });
      return { nodes: withRunValues(nodes, [{ name, type: "text", value: "fidelity" }], create).nodes, edges };
    },
  },
  // A step replaced with another tool: a custom node with the same inputs and outputs in its place, connected as it was.
  {
    id: "replace",
    apply: (nodes, edges) => {
      const source = (node: Node<NodeData>) => (node.data.customNodeDefinition as { source?: string } | undefined)?.source;
      // One process, not an nf-core subworkflow's node.
      const single = (node: Node<NodeData>) => node.data.nfcoreSubworkflowTakes === undefined && (source(node)?.match(/^process\s+\w+/gm)?.length ?? 0) === 1;
      const step = nodes.find((node) => node.type === "process" && typeof node.data.group === "string" && single(node) && edges.some((edge) => edge.source === node.id));
      const definition = step?.data.customNodeDefinition as { id: string; processName: string; source: string } | undefined;
      if (!step || !definition) return null;
      const processName = "FIDELITY_TOOL";
      const other = {
        ...definition,
        id: "fidelity-tool",
        label: processName,
        processType: "fidelity_tool",
        processName,
        source: definition.source.replace(/^process\s+\w+/m, `process ${processName}`),
      };
      const { scriptComments: _comments, scriptAssigned: _assigned, ...data } = step.data as Record<string, unknown>;
      const id = "fidelity_tool";
      const replacement = { ...step, id, data: { ...data, label: processName, processType: other.processType, customNodeId: other.id, customNodeDefinition: other } as unknown as NodeData };
      return {
        nodes: nodes.map((node) => (node.id === step.id ? replacement : node)),
        edges: edges.map((edge) => ({ ...edge, source: edge.source === step.id ? id : edge.source, target: edge.target === step.id ? id : edge.target })),
      };
    },
  },
  // A step removed whose outputs nothing else reads but the versions: its call (and its versions) go.
  {
    id: "remove",
    apply: (nodes, edges) => {
      const byId = new Map(nodes.map((node) => [node.id, node]));
      const leaf = nodes.find(
        (node) =>
          node.type === "process" &&
          typeof node.data.group === "string" &&
          edges.filter((edge) => edge.source === node.id).every((edge) => /version/i.test(`${edge.sourceHandle ?? ""} ${byId.get(edge.target)?.data.label ?? ""}`)),
      );
      if (!leaf) return null;
      return { nodes: nodes.filter((node) => node.id !== leaf.id), edges: edges.filter((edge) => edge.source !== leaf.id && edge.target !== leaf.id) };
    },
  },
  // Channel code edited: that statement changes.
  {
    id: "code",
    apply: (nodes, edges) => {
      const node = nodes.find((candidate) => candidate.type === "channelOperator" && typeof candidate.data.group === "string" && typeof candidate.data.channelOperatorCode === "string" && /^output\.\w+ = input\.[^\n]+$/.test(candidate.data.channelOperatorCode as string));
      if (!node) return null;
      const code = `${node.data.channelOperatorCode as string}.unique()`;
      return { nodes: nodes.map((candidate) => (candidate.id === node.id ? { ...candidate, data: { ...candidate.data, channelOperatorCode: code } } : candidate)), edges };
    },
  },
  // A group renamed (as the canvas renames it): its workflow by the new name, called by it.
  {
    id: "rename",
    apply: (nodes, edges) => {
      const group = innermostStep(nodes)?.data.group as string | undefined;
      return group ? { nodes: renamedGroup(nodes, group, `${group}_RENAMED`), edges } : null;
    },
  },
  // An input reconnected: a step that read channel code made from another step's output reads that output itself.
  {
    id: "reconnect",
    apply: (nodes, edges) => {
      const byId = new Map(nodes.map((node) => [node.id, node]));
      const sameGroup = (a: Node<NodeData>, b: Node<NodeData>) => a.data.group === b.data.group && JSON.stringify(a.data.branch ?? null) === JSON.stringify(b.data.branch ?? null);
      for (const edge of edges) {
        const code = byId.get(edge.source);
        const target = byId.get(edge.target);
        if (code?.type !== "channelOperator" || target?.type !== "process" || typeof target.data.group !== "string" || edge.data?.when) continue;
        const into = edges.filter((other) => other.target === code.id);
        const from = into.length === 1 ? byId.get(into[0].source) : undefined;
        if (from?.type !== "process" || !sameGroup(from, target) || !sameGroup(code, target) || into[0].data?.when) continue;
        const moved: Edge = { ...edge, id: `${edge.id}-reconnected`, source: from.id, sourceHandle: into[0].sourceHandle, data: { fromCode: true } };
        return { nodes, edges: [...edges.filter((other) => other.id !== edge.id), moved] };
      }
      return null;
    },
  },
  // Two steps of a subworkflow grouped: a workflow of their own, called where they were.
  {
    id: "group",
    apply: (nodes, edges) => {
      const pair = groupablePair(nodes, edges);
      return pair ? { nodes: withGroup(nodes, pair, "FIDELITY_GROUP"), edges } : null;
    },
  },
  // Grouped and ungrouped again: nothing changes.
  {
    id: "regroup",
    apply: (nodes, edges) => {
      const pair = groupablePair(nodes, edges);
      return pair ? { nodes: withoutGroup(withGroup(nodes, pair, "FIDELITY_GROUP"), "FIDELITY_GROUP"), edges } : null;
    },
  },
  // A subworkflow ungrouped: its steps in the workflow that called it.
  {
    id: "ungroup",
    apply: (nodes, edges) => {
      const group = innermostStep(nodes)?.data.group as string | undefined;
      return group ? { nodes: withoutGroup(nodes, group), edges } : null;
    },
  },
  // A step added inside a subworkflow: that subworkflow changes.
  {
    id: "view",
    apply: (nodes, edges) => {
      const step = innermostStep(nodes);
      const output = step?.data.outputs?.[0]?.name;
      if (!step || !output) return null;
      const id = "fidelity_view";
      // Channel code (a display node can't be in a group).
      const view: Node<NodeData> = {
        id,
        type: "channelOperator",
        position: { x: step.position.x + 200, y: step.position.y },
        data: {
          label: "ch_fidelity_view",
          channelOperatorTemplate: "custom",
          channelOperatorCode: "output.ch_fidelity_view = input.in.view()",
          inputs: [{ name: "in" }],
          outputs: [{ name: "ch_fidelity_view" }],
          channelNames: { ch_fidelity_view: "ch_fidelity_view" },
          channelLocalsAsWritten: true,
          group: step.data.group,
          groupColor: step.data.groupColor,
          ...(step.data.groupParents ? { groupParents: step.data.groupParents } : {}),
          ...(step.data.branch ? { branch: step.data.branch } : {}),
        } as NodeData,
      };
      return { nodes: [...nodes, view], edges: [...edges, { id: `e-${step.id}-${id}`, source: step.id, sourceHandle: output, target: id, targetHandle: "in" }] };
    },
  },
];

interface EditResult {
  /** Workflows written from the canvas. */
  rewritten: number;
  /** Workflows the edit was made in as written. */
  patched: number;
  /** The project's own scripts (and config) that differ from the original. */
  changedFiles: number;
  lint?: boolean;
  preview?: boolean;
  lintError?: string;
  previewError?: string;
  /** A stub run of the edited export (--stub). */
  stub?: boolean;
  stubError?: string;
}

const checkPipeline = async (pipeline: FidelityPipeline): Promise<PipelineResult> => {
  const source = checkout(pipeline);
  const entries = readTree(source);
  const first = importProject(entries);
  const problems = checkWorkflow(first.imported.nodes, first.imported.edges, {
    missingNfCoreComponents: [],
    settings: first.imported.settings,
    docker: null,
    nextflow: null,
    limits: null,
  });
  const exported = await exportProject(pipeline.id, first.imported, first.support);
  const comparison = compareWorkflows(texts(entries as Record<string, ProjectFileContent>), texts(exported), { original: first.main, exported: "main.nf" });
  // The export imported again and exported again: the same files.
  const second = importProject(exported);
  const again = await exportProject(pipeline.id, second.imported, second.support);
  // N-WAVE's layout line and config block are the canvas's, not code.
  const codeOf = (path: string, text: string) => (path.endsWith(".nf") ? withoutNwaveParts(text) : text);
  const differs = differingFiles(exported, again, codeOf);
  const result: PipelineResult = {
    id: pipeline.id,
    importNotes: first.imported.warnings.length,
    checkErrors: problems.filter((problem) => problem.level === "error").length,
    checkWarnings: problems.filter((problem) => problem.level === "warning").length,
    workflows: comparison.length,
    kept: comparison.filter((workflow) => workflow.kept).length,
    sameFile: comparison.filter((workflow) => workflow.sameFile).length,
    sameInterface: comparison.filter((workflow) => workflow.sameTakes && workflow.sameEmits).length,
    medianSimilarity: round(median(comparison.map((workflow) => workflow.similarity))),
    secondExportIdentical: differs.length === 0,
    ...(differs.length > 0 ? { secondExportDiffers: differs.slice(0, 20) } : {}),
    notes: first.imported.warnings,
    problems: problems.map((problem) => `${problem.level}: ${problem.message}`),
    details: comparison,
  };
  const exportDir = join(outDir, pipeline.id, "export");
  writeTree(exportDir, exported);
  // The second export's files that differ, to compare.
  if (differs.length > 0) writeTree(join(outDir, pipeline.id, "second-export"), Object.fromEntries(differs.filter((path) => path in again).map((path) => [path, again[path]])));
  const version = laterNextflowVersion(first.imported.settings.nextflow.version, first.imported.settings.project?.nextflowVersion);
  // The original first: an edit's export is linted, previewed and run where the original is.
  const dagFile = join(outDir, pipeline.id, "dag-original.dot");
  if (runNextflow) {
    result.originalLint = lint(source, version);
    // Nextflow's graph of the original, compared with the canvas (#408).
    result.originalPreview = preview(source, version, join(outDir, pipeline.id, "preview-original"), dagFile);
    if (runStub) result.originalStub = stub(source, version, join(outDir, pipeline.id, "stub-original"));
  }
  // Edits: what the export changes besides them.
  if (preserve) {
    // What a run of the project as imported passes to Nextflow besides the project's own config (runWorkflow: -c).
    const unedited = preserveSource(first.imported.source, first.imported.nodes, first.imported.edges, (nodes, edges) => generateNextflowScript(nodes, edges, pipeline.id, "results", "{workflow_name}"));
    const runConfig = /\/\*\s*N-WAVE_NEXTFLOW_CONFIG\s*([\s\S]*?)\*\//.exec(unedited?.script ?? "")?.[1].trim();
    if (runConfig) result.runConfig = runConfig.slice(0, 500);
    result.edits = {};
    const generate = (nodes: Node<NodeData>[], edges: Edge[]) => generateNextflowScript(nodes, edges, pipeline.id, "results", "{workflow_name}");
    for (const edit of EDITS) {
      const script = generate(first.imported.nodes, first.imported.edges);
      const edited = edit.apply(copyOf(first.imported.nodes), copyOf(first.imported.edges), script, first.imported.source.files["nextflow.config"] ?? "");
      if (!edited) continue;
      const project = preserveSource(first.imported.source, edited.nodes, edited.edges, generate);
      const files = await exportProject(pipeline.id, { ...first.imported, nodes: edited.nodes, edges: edited.edges }, first.support);
      const own = (path: string) => (path.endsWith(".nf") || path.endsWith(".config")) && !/^(modules|subworkflows)\/nf-core\//.test(path);
      const changed = differingFiles(
        Object.fromEntries(Object.entries(entries).filter(([path]) => own(path))),
        Object.fromEntries(Object.entries(files).filter(([path]) => own(path))),
        codeOf,
      );
      const dir = join(outDir, pipeline.id, `edit-${edit.id}`);
      writeTree(dir, files);
      result.edits[edit.id] = {
        rewritten: project?.rewritten.length ?? -1,
        patched: project?.patched.length ?? 0,
        changedFiles: changed.length,
        rewrittenNames: project?.rewritten.slice(0, 20),
        patchedNames: project?.patched.slice(0, 20),
        why: Object.fromEntries(Object.entries(project?.why ?? {}).filter(([, reason]) => !reason.startsWith("a workflow it calls")).slice(0, 10)),
        changed: changed.slice(0, 20),
        ...(runNextflow ? nextflowOfEdit(dir, version, join(outDir, pipeline.id, `preview-edit-${edit.id}`), result) : {}),
      };
    }
  }
  if (runNextflow) {
    result.nextflowVersion = version;
    result.lint = lint(exportDir, version);
    result.preview = preview(exportDir, version, join(outDir, pipeline.id, "preview-export"));
    // The config a run and the export use: the project's own, as Nextflow resolves it (#406).
    const configs = [resolvedConfig(source, version), resolvedConfig(exportDir, version)];
    if (configs[0] !== null) {
      result.sameConfig = configs[0] === configs[1];
      if (!result.sameConfig) result.configDifference = configs[1] === null ? "Nextflow can't read the export's config" : firstDifference(configs[0], configs[1]);
    }
    const dag = result.originalPreview.ok && existsSync(dagFile) ? readDag(readFileSync(dagFile, "utf8"), boxesOf(first.imported.nodes)) : null;
    // A preview that runs no process (its test parameters pick none) has nothing to compare.
    if (dag && dag.processes.length > 0) result.dag = compareDag(dag, readCanvas(first.imported.nodes, first.imported.edges));
    if (runReal && pipeline.run) {
      const exportRun = realRun(exportDir, version, join(outDir, pipeline.id, "run-export"));
      const originalRun = realRun(source, version, join(outDir, pipeline.id, "run-original"));
      result.run = { ok: exportRun.ok, ...(exportRun.error ? { error: exportRun.error } : {}) };
      result.originalRun = { ok: originalRun.ok, ...(originalRun.error ? { error: originalRun.error } : {}) };
      if (exportRun.files && originalRun.files) {
        const only = [...exportRun.files.filter((file) => !originalRun.files?.includes(file)).map((file) => `export: ${file}`), ...originalRun.files.filter((file) => !exportRun.files?.includes(file)).map((file) => `original: ${file}`)];
        result.sameFiles = only.length === 0;
        if (only.length > 0) result.filesDiffer = only.slice(0, 20);
      }
    }
    if (runStub) {
      result.stub = stub(exportDir, version, join(outDir, pipeline.id, "stub-export"));
      if (result.stub.tasks && result.originalStub?.tasks) {
        result.sameTasks = JSON.stringify(Object.entries(result.stub.tasks).sort()) === JSON.stringify(Object.entries(result.originalStub.tasks).sort());
      }
    }
  }
  return result;
};

/**
 * Lint and preview of an edit's export, with Nextflow's error where one fails: each only where the
 * original passes it (where it fails, here too, the edit's would say nothing and take long).
 */
const nextflowOfEdit = (dir: string, version: string, out: string, original: PipelineResult) => {
  const linted = original.originalLint?.ok ? lint(dir, version) : undefined;
  const previewed = original.originalPreview?.ok ? preview(dir, version, out) : undefined;
  // With --stub, an export that previews also runs as a stub (#410), where the original's does. One
  // whose original's preview doesn't end (it waits on what a preview never gives) runs as a stub too.
  const stubbed = runStub && original.originalStub?.ok && (previewed?.ok ?? true) ? stub(dir, version, `${out}-stub`) : undefined;
  return {
    ...(linted ? { lint: linted.ok } : {}),
    ...(previewed ? { preview: previewed.ok } : {}),
    ...(linted && !linted.ok ? { lintError: linted.error } : {}),
    ...(previewed && !previewed.ok ? { previewError: previewed.error } : {}),
    ...(stubbed ? { stub: stubbed.ok } : {}),
    ...(stubbed && !stubbed.ok ? { stubError: stubbed.error } : {}),
  };
};

const yes = (value: boolean | undefined) => (value === undefined ? "–" : value ? "yes" : "no");
const outcome = (value: NextflowOutcome | undefined) => (value === undefined ? "–" : value.ok ? "ok" : "fails");

/** `moved 0/0/0, view 0/1/1 ✗`: per edit, the workflows rewritten, patched and the files changed (✗: lint, preview or stub run fails). */
const editsCell = (result: PipelineResult): string =>
  Object.entries(result.edits ?? {})
    .map(([id, edit]) => `${id} ${edit.rewritten}/${edit.patched}/${edit.changedFiles}${edit.lint === false || edit.preview === false || edit.stub === false ? " ✗" : ""}`)
    .join(", ") || "–";

const table = (results: PipelineResult[]): string => {
  const head = [
    "| Pipeline | Notes | Check errors | Check warnings | Workflows kept | Same file | Same takes and emits | Median similarity | Second export identical | Lint (original) | Preview (original) | Nextflow's processes, connections on the canvas | Same config | Stub, same tasks | Run, same files | Edits: rewritten/patched/files changed |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  const rows = results.map((result) =>
    result.error
      ? `| ${result.id} | error: ${result.error.replace(/\|/g, "\\|").slice(0, 120)} | | | | | | | | | | | | | | |`
      : `| ${result.id} | ${result.importNotes} | ${result.checkErrors} | ${result.checkWarnings} | ${result.kept} of ${result.workflows} | ${result.sameFile} | ${result.sameInterface} | ${result.medianSimilarity} | ${yes(result.secondExportIdentical)} | ${outcome(result.lint)} (${outcome(result.originalLint)}) | ${outcome(result.preview)} (${outcome(result.originalPreview)}) | ${result.dag ? `${result.dag.processes.join(" of ")}, ${result.dag.connections.join(" of ")}` : "–"} | ${result.sameConfig === undefined ? "–" : yes(result.sameConfig && !result.runConfig)} | ${result.stub ? `${outcome(result.stub)}, ${yes(result.sameTasks)}` : "–"} | ${result.run ? `${outcome(result.run)}, ${yes(result.sameFiles)}` : "–"} | ${editsCell(result)} |`,
  );
  return [...head, ...rows].join("\n");
};

/** Each Nextflow check that failed, with Nextflow's first line about it (the log shows them where the artifact can't be read). */
const failuresOf = (results: PipelineResult[]): string[] =>
  results.flatMap((result) => {
    const checks: Array<[string, NextflowOutcome | undefined]> = [
      ["lint", result.lint],
      ["original's lint", result.originalLint],
      ["preview", result.preview],
      ["original's preview", result.originalPreview],
      ["stub run", result.stub],
      ["original's stub run", result.originalStub],
      ["run", result.run],
      ["original's run", result.originalRun],
    ];
    const lines = checks.filter(([, check]) => check && !check.ok).map(([name, check]) => `${result.id}: ${name}: ${check?.error ?? "fails"}`);
    if (result.sameTasks === false) lines.push(`${result.id}: other tasks than the original's stub run: ${JSON.stringify(result.stub?.tasks)} (original: ${JSON.stringify(result.originalStub?.tasks)})`);
    if (result.sameFiles === false) lines.push(`${result.id}: other files than the original published: ${result.filesDiffer?.join(", ")}`);
    if (result.sameConfig === false) lines.push(`${result.id}: other config than the original's: ${result.configDifference}`);
    if (result.dag && (result.dag.missingProcesses.length > 0 || result.dag.missingConnections.length > 0)) {
      lines.push(`${result.id}: not on the canvas, of Nextflow's graph: ${[...result.dag.missingProcesses, ...result.dag.missingConnections].slice(0, 12).join(", ")}`);
    }
    if (result.runConfig) lines.push(`${result.id}: a run adds config: ${result.runConfig.replace(/\s+/g, " ").slice(0, 200)}`);
    for (const [id, edit] of Object.entries(result.edits ?? {})) {
      if (edit.lint === false) lines.push(`${result.id}: edit ${id}: lint: ${edit.lintError ?? "fails"}`);
      if (edit.preview === false) lines.push(`${result.id}: edit ${id}: preview: ${edit.previewError ?? "fails"}`);
      if (edit.stub === false) lines.push(`${result.id}: edit ${id}: stub run: ${edit.stubError ?? "fails"}`);
    }
    return lines.map((line) => line.replace(/\s+/g, " ").slice(0, 400));
  });

// ---------------------------------------------------------------- baseline

/** The numbers the baseline keeps, per pipeline. */
type BaselineEntry = Pick<
  PipelineResult,
  "importNotes" | "checkErrors" | "checkWarnings" | "kept" | "sameFile" | "sameInterface" | "medianSimilarity" | "secondExportIdentical"
> & {
  /** Edits whose export keeps every workflow as written (#410). */
  editsAsWritten?: number;
  /** Edits whose export lints and previews wherever the original does (#410). */
  editsRunning?: number;
  /** Edits whose export runs as a stub (#410). */
  editsStub?: number;
  lint?: boolean;
  preview?: boolean;
  sameConfig?: boolean;
  sameTasks?: boolean;
  sameFiles?: boolean;
  dagProcesses?: number;
  dagConnections?: number;
  error?: boolean;
};

const baselineOf = (result: PipelineResult): BaselineEntry => ({
  importNotes: result.importNotes,
  checkErrors: result.checkErrors,
  checkWarnings: result.checkWarnings,
  kept: result.kept,
  sameFile: result.sameFile,
  sameInterface: result.sameInterface,
  medianSimilarity: result.medianSimilarity,
  secondExportIdentical: result.secondExportIdentical,
  ...(result.lint ? { lint: result.lint.ok } : {}),
  ...(result.preview ? { preview: result.preview.ok } : {}),
  ...(result.edits ? { editsAsWritten: Object.values(result.edits).filter((edit) => edit.rewritten === 0).length } : {}),
  ...(result.edits && result.lint ? { editsRunning: Object.values(result.edits).filter((edit) => edit.lint !== false && edit.preview !== false).length } : {}),
  ...(result.edits && result.stub ? { editsStub: Object.values(result.edits).filter((edit) => edit.stub === true).length } : {}),
  ...(result.sameConfig !== undefined ? { sameConfig: result.sameConfig && !result.runConfig } : {}),
  ...(result.sameTasks !== undefined ? { sameTasks: result.sameTasks } : {}),
  ...(result.sameFiles !== undefined ? { sameFiles: result.sameFiles } : {}),
  ...(result.dag ? { dagProcesses: result.dag.processes[0], dagConnections: result.dag.connections[0] } : {}),
  ...(result.error ? { error: true } : {}),
});

/** What got better than the baseline, in words: the baseline should say so (--update-baseline). */
export const improvements = (id: string, now: BaselineEntry, before: BaselineEntry | undefined): string[] => {
  if (!before || now.error) return [];
  const better: string[] = [];
  for (const key of ["kept", "sameFile", "sameInterface", "dagProcesses", "dagConnections", "editsAsWritten", "editsRunning", "editsStub"] as const) if (now[key] !== undefined && (now[key] ?? 0) > (before[key] ?? 0)) better.push(`${id}: ${key} ${before[key]} → ${now[key]}`);
  for (const key of ["importNotes", "checkErrors", "checkWarnings"] as const) if ((now[key] ?? 0) < (before[key] ?? 0)) better.push(`${id}: ${key} ${before[key]} → ${now[key]}`);
  if (now.medianSimilarity > before.medianSimilarity + 0.005) better.push(`${id}: medianSimilarity ${before.medianSimilarity} → ${now.medianSimilarity}`);
  for (const key of ["secondExportIdentical", "lint", "preview", "sameConfig", "sameTasks", "sameFiles"] as const) if (before[key] === false && now[key] === true) better.push(`${id}: ${key} holds now`);
  return better;
};

/** Edits that change no code: moved steps, and steps grouped and ungrouped again. */
const CHANGES_NOTHING = new Set(["moved", "regroup"]);

/** Edits missing from their export: none of the project's files changed. They fail the check too. */
export const lostEdits = (result: Pick<PipelineResult, "id" | "edits">): string[] =>
  Object.entries(result.edits ?? {})
    .filter(([id, edit]) => !CHANGES_NOTHING.has(id) && edit.changedFiles === 0)
    .map(([id]) => `${result.id}: the edit "${id}" changes nothing in the export`);

/**
 * Edits whose export Nextflow refuses where it takes the original's: N-WAVE's to fix, so they fail
 * the check whatever the baseline says (it only counts them, and would accept one that always failed).
 */
export const brokenEdits = (result: Pick<PipelineResult, "id" | "edits" | "originalLint" | "originalPreview" | "originalStub">): string[] =>
  Object.entries(result.edits ?? {}).flatMap(([id, edit]) => {
    const broken = [
      { step: "lint", failed: edit.lint === false && result.originalLint?.ok, error: edit.lintError },
      { step: "preview", failed: edit.preview === false && result.originalPreview?.ok, error: edit.previewError },
      { step: "stub run", failed: edit.stub === false && result.originalStub?.ok, error: edit.stubError },
    ].find((outcome) => outcome.failed);
    return broken ? [`${result.id}: the ${broken.step} of the edit "${id}" fails, the original's doesn't${broken.error ? ` (${broken.error})` : ""}`] : [];
  });

/** What got worse than the baseline, in words. */
export const regressions = (id: string, now: BaselineEntry, before: BaselineEntry | undefined): string[] => {
  if (!before) return [];
  const worse: string[] = [];
  if (now.error && !before.error) worse.push(`${id}: the check fails with an error`);
  if (now.error) return worse;
  const fewer = ["kept", "sameFile", "sameInterface", "dagProcesses", "dagConnections", "editsAsWritten", "editsRunning", "editsStub"] as const;
  for (const key of fewer) if (now[key] !== undefined && before[key] !== undefined && now[key] < before[key]) worse.push(`${id}: ${key} ${before[key]} → ${now[key]}`);
  const more = ["importNotes", "checkErrors", "checkWarnings"] as const;
  for (const key of more) if ((now[key] ?? 0) > (before[key] ?? 0)) worse.push(`${id}: ${key} ${before[key]} → ${now[key]}`);
  if (now.medianSimilarity < before.medianSimilarity - 0.005) worse.push(`${id}: medianSimilarity ${before.medianSimilarity} → ${now.medianSimilarity}`);
  for (const key of ["secondExportIdentical", "lint", "preview", "sameConfig", "sameTasks", "sameFiles"] as const) {
    if (before[key] === true && now[key] === false) worse.push(`${id}: ${key} no longer holds`);
  }
  return worse;
};

// ---------------------------------------------------------------- main

const main = async () => {
  mkdirSync(outDir, { recursive: true });
  const results: PipelineResult[] = [];
  for (const pipeline of selected) {
    const started = Date.now();
    process.stdout.write(`${pipeline.id} … `);
    try {
      results.push(await checkPipeline(pipeline));
    } catch (error) {
      results.push({
        id: pipeline.id,
        importNotes: 0,
        checkErrors: 0,
        checkWarnings: 0,
        workflows: 0,
        kept: 0,
        sameFile: 0,
        sameInterface: 0,
        medianSimilarity: 0,
        secondExportIdentical: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    process.stdout.write(`${((Date.now() - started) / 1000).toFixed(1)} s\n`);
  }
  writeFileSync(join(outDir, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
  writeFileSync(join(outDir, "results.md"), `${table(results)}\n`);
  const failures = failuresOf(results);
  process.stdout.write(`\n${table(results)}\n${failures.length > 0 ? `\nWhat failed, in Nextflow's words:\n${failures.map((line) => `- ${line}`).join("\n")}\n` : ""}\nDetails: ${join(outDir, "results.json")}\n`);

  const baseline: Record<string, BaselineEntry> = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
  if (flag("--update-baseline")) {
    for (const result of results) {
      const entry = baselineOf(result);
      // Nextflow's outcomes are kept from an earlier run made with --nextflow when this one ran without.
      const before = baseline[result.id];
      baseline[result.id] = {
        ...entry,
        ...(entry.lint === undefined && before?.lint !== undefined ? { lint: before.lint } : {}),
        ...(entry.preview === undefined && before?.preview !== undefined ? { preview: before.preview } : {}),
        ...(entry.sameTasks === undefined && before?.sameTasks !== undefined ? { sameTasks: before.sameTasks } : {}),
        ...(entry.sameConfig === undefined && before?.sameConfig !== undefined ? { sameConfig: before.sameConfig } : {}),
        ...(entry.sameFiles === undefined && before?.sameFiles !== undefined ? { sameFiles: before.sameFiles } : {}),
        ...(entry.editsRunning === undefined && before?.editsRunning !== undefined ? { editsRunning: before.editsRunning } : {}),
        ...(entry.editsStub === undefined && before?.editsStub !== undefined ? { editsStub: before.editsStub } : {}),
        ...(entry.dagProcesses === undefined && before?.dagProcesses !== undefined ? { dagProcesses: before.dagProcesses, dagConnections: before.dagConnections } : {}),
      };
    }
    const sorted = Object.fromEntries(PIPELINES.filter((pipeline) => baseline[pipeline.id]).map((pipeline) => [pipeline.id, baseline[pipeline.id]]));
    writeFileSync(BASELINE, `${JSON.stringify(sorted, null, 2)}\n`);
    process.stdout.write(`Baseline written: ${BASELINE}\n`);
    return;
  }
  // Each pipeline's baseline entry, for a baseline made from a CI job's log (its artifacts may not be at hand).
  process.stdout.write(`\n${results.map((result) => `BASELINE ${JSON.stringify({ id: result.id, ...baselineOf(result) })}`).join("\n")}\n`);
  const compared = results.map((result) => {
    const now = baselineOf(result);
    const before = baseline[result.id];
    // Compare Nextflow's outcomes only when this run had them.
    const comparable = before && {
      ...before,
      ...(now.lint === undefined ? { lint: undefined } : {}),
      ...(now.preview === undefined ? { preview: undefined } : {}),
      ...(now.sameTasks === undefined ? { sameTasks: undefined } : {}),
      ...(now.sameFiles === undefined ? { sameFiles: undefined } : {}),
      ...(now.sameConfig === undefined ? { sameConfig: undefined } : {}),
    };
    // Nextflow's words for what no longer holds.
    const said = (line: string) => {
      const outcome = line.endsWith("lint no longer holds") ? result.lint : line.endsWith("preview no longer holds") ? result.preview : line.endsWith("sameTasks no longer holds") ? result.stub : undefined;
      return outcome?.error ? `${line} (${outcome.error})` : line;
    };
    return { worse: [...regressions(result.id, now, comparable).map(said), ...brokenEdits(result), ...lostEdits(result)], better: improvements(result.id, now, comparable) };
  });
  const better = compared.flatMap((entry) => entry.better);
  if (better.length > 0) {
    process.stdout.write(`\nBetter than the baseline (run with --update-baseline and commit baseline.json):\n${better.map((line) => `- ${line}`).join("\n")}\n`);
  }
  const worse = compared.flatMap((entry) => entry.worse);
  if (worse.length > 0) {
    process.stdout.write(`\nWorse than the baseline:\n${worse.map((line) => `- ${line}`).join("\n")}\n`);
    process.exit(1);
  }
  process.stdout.write("\nNothing is worse than the baseline.\n");
};

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
