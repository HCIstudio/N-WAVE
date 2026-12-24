// Builds a self-contained Nextflow project from a generated workflow script:
// the files the backend would otherwise add at run time (module config,
// nf-core module and subworkflow files, input files) plus a README with the
// run command.

import { getSubworkflowIncludes } from "../registry/nfcore/subworkflowSource";
import {
  type PipelineLaunch,
  pipelineParamsFile,
} from "../registry/pipelines/launch";
import { base64ToBytes, type FileEncoding } from "../utils/fileContent";
import {
  buildProfilesBlock,
  describeProfile,
  type RunProfile,
  usableProfiles,
} from "../execution/runProfiles";

/** Pinned Nextflow version the generated scripts are tested with. */
import { splitProject } from "./splitProject";
import type { ExecutionSettings } from "../types/execution";

type ErrorStrategy = ExecutionSettings["errorHandling"]["strategy"];

export const DEFAULT_NEXTFLOW_VERSION = "25.04.4";

export interface ProjectInputFile {
  name: string;
  /** File content; undefined when the workflow only knows the file name. */
  content?: string;
  /** "base64" for binary files; text otherwise. */
  encoding?: FileEncoding;
}

/** A project file: text, or bytes (binary input files). */
export type ProjectFileContent = string | Uint8Array;

/** An input file's content as it goes into the project. */
const inputFileContent = (file: ProjectInputFile): ProjectFileContent =>
  file.encoding === "base64" ? base64ToBytes(file.content ?? "") : (file.content ?? "");

export interface ProjectExportInput {
  workflowName: string;
  /** The generated (or imported) Nextflow script. */
  script: string;
  inputFiles: ProjectInputFile[];
  /** nf-core module files keyed by module path ("fastqc", "star/align"). */
  moduleFiles: Record<string, Record<string, string>>;
  /** nf-core subworkflow files keyed by name ("bam_stats_samtools"). */
  subworkflowFiles?: Record<string, Record<string, string>>;
  nextflowVersion?: string;
  /** The workflow's run profiles, besides the built-in `docker` one. */
  profiles?: RunProfile[];
  /** What Nextflow does when a step fails, as in the execution settings. */
  errorStrategy?: ErrorStrategy;
  /**
   * The imported project's other files (lib/, bin/, assets/, …), by path.
   * Written as they were; a file N-WAVE generates (main.nf, README.md, …)
   * takes the place of one with the same path.
   */
  projectFiles?: Record<string, ProjectFileContent>;
  /**
   * The nf-core component folders ("modules/nf-core/fastqc") whose catalog
   * version nodes use. Every other component the project has its own copy
   * of is written as the project has it (the version it pins).
   */
  catalogComponents?: string[];
  /**
   * An imported project written back as written (project/preservedSource.ts): `script` is its
   * main script, at `main`; its other own files go where they were, and its nextflow.config
   * as written, with N-WAVE's changes after it, instead of the one N-WAVE writes.
   */
  preserved?: {
    main: string;
    files: Record<string, string>;
    /** The project's nextflow.config with N-WAVE's changes; none when it had none. */
    config?: string;
  };
  /**
   * An imported project's own nextflow.config, where its scripts can't be written back as written
   * (a DSL1 pipeline): kept as written in front of what N-WAVE adds, since the code written out
   * from the canvas reads its parameters as before.
   */
  ownConfig?: string;
}

/**
 * Split the config the generator embeds in `N-WAVE_NEXTFLOW_CONFIG`
 * comments out of the script. Mirrors extractNwaveNextflowAssets in
 * backend/src/execution/nextflowScript.ts.
 */
export const extractNextflowConfig = (
  script: string,
): { script: string; config: string } => {
  const configBlocks: string[] = [];
  const cleaned = script.replace(
    /\/\*\s*N-WAVE_NEXTFLOW_CONFIG\s*([\s\S]*?)\*\//g,
    (_match, block: string) => {
      // The generator writes `*/` in values as `*\/`.
      configBlocks.push(block.replace(/\*\\\//g, "*/").trim());
      return "";
    },
  );
  return {
    script: cleaned.replace(/\n{3,}/g, "\n\n"),
    config: configBlocks.filter(Boolean).join("\n\n"),
  };
};

/**
 * nf-core modules a script includes, by module path ("star/align").
 * Mirrors getReferencedNfCoreModules in the backend.
 */
export const getReferencedNfCoreModules = (script: string): string[] => {
  const modules = new Set<string>();
  for (const match of script.matchAll(
    /from\s+['"](?:\.{1,2}\/)+modules\/nf-core\/([A-Za-z0-9_/-]+?)(?:\/main(?:\.nf)?)?['"]/g,
  )) {
    const modulePath = match[1];
    if (
      modulePath &&
      !modulePath.split("/").some((segment) => !segment || segment === "..")
    ) {
      modules.add(modulePath);
    }
  }
  return Array.from(modules).sort();
};

/**
 * nf-core subworkflows a script includes, by name ("bam_stats_samtools").
 * Mirrors getReferencedNfCoreSubworkflows in the backend.
 */
export const getReferencedNfCoreSubworkflows = (script: string): string[] => {
  const subworkflows = new Set<string>();
  for (const match of script.matchAll(
    /from\s+['"](?:\.{1,2}\/)+subworkflows\/nf-core\/([A-Za-z0-9_-]+)(?:\/main(?:\.nf)?)?['"]/g,
  )) {
    subworkflows.add(match[1]);
  }
  return Array.from(subworkflows).sort();
};

/**
 * Every nf-core module and subworkflow a project needs: the ones the script
 * includes plus, recursively, the ones those subworkflows include.
 * `subworkflowSource` returns a subworkflow's main.nf (or undefined when it
 * isn't known yet).
 */
export const resolveNfCoreComponents = (
  script: string,
  subworkflowSource: (name: string) => string | undefined,
): { modules: string[]; subworkflows: string[]; unresolved: string[] } => {
  const modules = new Set(getReferencedNfCoreModules(script));
  const subworkflows = new Set<string>();
  const unresolved: string[] = [];
  const queue = getReferencedNfCoreSubworkflows(script);
  while (queue.length > 0) {
    const name = queue.shift() as string;
    if (subworkflows.has(name)) continue;
    subworkflows.add(name);
    const source = subworkflowSource(name);
    if (source === undefined) {
      unresolved.push(name);
      continue;
    }
    const includes = getSubworkflowIncludes(source);
    for (const module of includes.modules) modules.add(module);
    queue.push(...includes.subworkflows);
  }
  return {
    modules: Array.from(modules).sort(),
    subworkflows: Array.from(subworkflows).sort(),
    unresolved,
  };
};

const textOf = (content: ProjectFileContent | undefined): string | undefined =>
  content === undefined ? undefined : typeof content === "string" ? content : new TextDecoder().decode(content);

/**
 * What N-WAVE adds to a project's own nextflow.config: the error strategy and the run profiles
 * the workflow's settings give it, when they do.
 */
export const nwaveConfigAdditions = (profiles: RunProfile[] = [], errorStrategy?: ErrorStrategy): string => {
  const parts = [...errorStrategyConfig(errorStrategy), ...(usableProfiles(profiles).length > 0 ? ["", buildProfilesBlock(profiles)] : [])];
  return parts.join("\n").trim();
};

/** A folder/file-name friendly version of the workflow name. */
export const toProjectName = (workflowName: string): string =>
  workflowName
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._]+|_+$/g, "") || "workflow";

const isPlainFileName = (name: string): boolean =>
  /^[^/\\]+$/.test(name) && name !== "." && name !== "..";

/** The README's line for an input file: included, missing, or a name a project can't hold. */
const inputFileLine = (file: ProjectInputFile): string =>
  file.content === undefined
    ? `- \`inputs/${file.name}\`: **not included**, add this file before running`
    : isPlainFileName(file.name)
      ? `- \`inputs/${file.name}\` (included)`
      : `- \`${file.name}\`: **not included**, its name isn't a plain file name; add it to \`inputs/\` under a name without \`/\` or \`\\\``;

/** A relative path without "..": "main.nf", "templates/tximport.r". */
const isSafeRelativePath = (filePath: string): boolean =>
  filePath.split("/").every(isPlainFileName);

/** Nextflow's execution report, timeline and trace, as N-WAVE's own runs get them. */
const REPORTS_CONFIG = [
  "// Nextflow's execution report, timeline and trace for every run",
  "report {",
  "  enabled = true",
  "  file = \"${params.outdir}/pipeline_info/execution_report.html\"",
  "  overwrite = true",
  "}",
  "timeline {",
  "  enabled = true",
  "  file = \"${params.outdir}/pipeline_info/execution_timeline.html\"",
  "  overwrite = true",
  "}",
  "trace {",
  "  enabled = true",
  "  file = \"${params.outdir}/pipeline_info/execution_trace.txt\"",
  "  overwrite = true",
  "}",
].join("\n");

/** process.errorStrategy, when it isn't Nextflow's default ("terminate"); as runs in N-WAVE get it. */
const errorStrategyConfig = (strategy?: ErrorStrategy): string[] =>
  strategy && strategy !== "terminate"
    ? ["", "// What Nextflow does when a step fails (the workflow's execution settings)", `process.errorStrategy = '${strategy}'`]
    : [];

export const buildNextflowConfig = (
  generatedConfig: string,
  profiles: RunProfile[] = [],
  errorStrategy?: ErrorStrategy,
): string =>
  [
    "// Generated by N-WAVE.",
    usableProfiles(profiles).length > 0
      ? "// Run with: nextflow run main.nf -profile docker (or one of the profiles below)"
      : "// Run with: nextflow run main.nf -profile docker",
    "",
    "params {",
    "  outdir   = 'results'",
    '  inputdir = "${projectDir}/inputs"',
    "}",
    ...(generatedConfig.trim()
      ? ["", "// Module settings from the N-WAVE nodes", generatedConfig.trim()]
      : []),
    ...errorStrategyConfig(errorStrategy),
    "",
    REPORTS_CONFIG,
    "",
    buildProfilesBlock(profiles),
    "",
  ].join("\n");

/**
 * An imported project's nextflow.config as written, with what N-WAVE's script needs after it: the
 * nodes' module settings, the inputs folder where the script reads it, and the execution settings.
 */
export const ownProjectConfig = (
  own: string,
  generatedConfig: string,
  script: string,
  profiles: RunProfile[] = [],
  errorStrategy?: ErrorStrategy,
): string => {
  const additions = nwaveConfigAdditions(profiles, errorStrategy);
  const extra = [
    /\bparams\.inputdir\b/.test(script) && !/\binputdir\s*=/.test(own) ? `params.inputdir = "\${projectDir}/inputs"` : "",
    generatedConfig.trim() ? `// Module settings from the N-WAVE nodes\n${generatedConfig.trim()}` : "",
    additions ? `// From N-WAVE's execution settings\n${additions}` : "",
  ].filter(Boolean);
  return extra.length === 0 ? own : `${own.replace(/\s+$/, "")}\n\n${extra.join("\n\n")}\n`;
};

/** The README's section on running through the workflow's own profiles. */
const profilesSection = (
  profiles: RunProfile[],
  command: (name: string) => string,
): string[] => {
  const usable = usableProfiles(profiles);
  if (usable.length === 0) return [];
  return [
    "## Run profiles",
    "",
    "The project has these profiles of its own:",
    "",
    ...usable.map((profile) => `- \`${profile.name}\`: ${describeProfile(profile)}`),
    "",
    "Use one of them in place of `docker`, for example:",
    "",
    "```bash",
    command(usable[0]?.name ?? ""),
    "```",
    "",
    ...(usable.some((profile) => profile.executor === "slurm")
      ? [
          "On a cluster, start Nextflow where jobs can be submitted (a login node, or",
          "a job of its own) and keep the project on a file system the compute nodes",
          "share: each step runs as its own job in `work/`.",
          "",
        ]
      : []),
    ...(usable.some((profile) => profile.containerEngine === "singularity" || profile.containerEngine === "apptainer")
      ? [
          "Singularity and Apptainer pull each step's image on first use; set",
          "`NXF_SINGULARITY_CACHEDIR` (or `NXF_APPTAINER_CACHEDIR`) to a shared folder to",
          "pull them once.",
          "",
        ]
      : []),
    ...(usable.some((profile) => profile.executor === "awsbatch")
      ? [
          "AWS Batch needs AWS credentials where Nextflow runs, and the job queue's",
          "compute environment needs the AWS CLI (see",
          "[Nextflow's AWS Batch guide](https://www.nextflow.io/docs/latest/aws.html)).",
          "",
        ]
      : []),
  ];
};

export const buildReadme = ({
  projectName,
  workflowName,
  modules,
  subworkflows = [],
  inputFiles,
  nextflowVersion,
  profiles = [],
}: {
  projectName: string;
  workflowName: string;
  modules: string[];
  subworkflows?: string[];
  inputFiles: ProjectInputFile[];
  nextflowVersion: string;
  profiles?: RunProfile[];
}): string => {
  const hasProfiles = usableProfiles(profiles).length > 0;

  return [
    `# ${workflowName}`,
    "",
    "A Nextflow workflow exported from [N-WAVE](https://github.com/HCIstudio/N-WAVE).",
    "",
    "## Requirements",
    "",
    `- [Nextflow](https://www.nextflow.io/docs/latest/install.html) (tested with ${nextflowVersion})`,
    hasProfiles
      ? "- [Docker](https://docs.docker.com/get-docker/), running (for the `docker` profile), or what your profile below uses"
      : "- [Docker](https://docs.docker.com/get-docker/), running",
    "",
    "## Run",
    "",
    "```bash",
    `cd ${projectName}`,
    "nextflow run main.nf -profile docker",
    "```",
    "",
    "Outputs of Display Output nodes are written to `results/`; intermediate files",
    "stay in Nextflow's `work/` directory. Use `--outdir <dir>` to write results",
    "elsewhere and `-resume` to continue a run.",
    "",
    ...profilesSection(profiles, (name) => `nextflow run main.nf -profile ${name}`),
    "## Inputs",
    "",
    ...(inputFiles.length === 0
      ? ["This workflow reads no input files."]
      : [
          "Input files are read from `inputs/` (change with `--inputdir <dir>`).",
          "",
          ...inputFiles.map(inputFileLine),
        ]),
    "",
    "## Contents",
    "",
    "- `main.nf`: the workflow",
    hasProfiles
      ? "- `nextflow.config`: parameters, module settings, the run profiles, and Nextflow's execution report, timeline and trace (written to `results/pipeline_info/`)"
      : "- `nextflow.config`: parameters, module settings, the `docker` profile, and Nextflow's execution report, timeline and trace (written to `results/pipeline_info/`)",
    ...(modules.length > 0
      ? [
          "- `modules/nf-core/`: the nf-core modules the workflow uses:",
          ...modules.map((module) => `  - \`${module}\``),
        ]
      : []),
    ...(subworkflows.length > 0
      ? [
          "- `subworkflows/nf-core/`: the nf-core subworkflows the workflow uses:",
          ...subworkflows.map((subworkflow) => `  - \`${subworkflow}\``),
        ]
      : []),
    ...(inputFiles.length > 0 ? ["- `inputs/`: input files"] : []),
    "",
  ].join("\n");
};

/**
 * All files of the exported project, keyed by path inside the project
 * folder. Throws when a module the script includes has no files.
 */
export const buildProjectFiles = (
  input: ProjectExportInput,
): Record<string, ProjectFileContent> => {
  const projectName = toProjectName(input.workflowName);
  const { script, config } = extractNextflowConfig(input.script);
  const subworkflowFiles = input.subworkflowFiles ?? {};
  // A preserved project's other files include components too.
  const { modules, subworkflows, unresolved } = resolveNfCoreComponents(
    [script, ...Object.values(input.preserved?.files ?? {})].join("\n"),
    (name) => subworkflowFiles[name]?.["main.nf"] ?? textOf(input.projectFiles?.[`subworkflows/nf-core/${name}/main.nf`] ?? input.projectFiles?.[`subworkflows/nf-core/${name}.nf`]),
  );
  if (unresolved.length > 0) {
    throw new Error(`Missing files for nf-core subworkflow ${unresolved[0]}.`);
  }
  const nextflowVersion = input.nextflowVersion || DEFAULT_NEXTFLOW_VERSION;

  const kept = Object.fromEntries(
    Object.entries(input.projectFiles ?? {}).filter(([path]) => isSafeRelativePath(path) && !path.startsWith(".nwave/")),
  );
  const readme = buildReadme({
    projectName,
    workflowName: input.workflowName || projectName,
    modules,
    subworkflows,
    inputFiles: input.inputFiles,
    nextflowVersion,
    profiles: input.profiles,
  });
  const preserved = input.preserved;
  const files: Record<string, ProjectFileContent> = preserved
    ? {
        // The project's own files where they were, its README and its config as written.
        ...kept,
        ...Object.fromEntries(Object.entries(preserved.files).filter(([path]) => isSafeRelativePath(path))),
        [preserved.main]: script,
        "nextflow.config": preserved.config ?? buildNextflowConfig(config, input.profiles, input.errorStrategy),
        ...(kept["README.md"] ? {} : { "README.md": readme }),
      }
    : (() => {
        // Processes and named workflows in their own files, as Nextflow projects have them.
        const split = splitProject(script);
        return {
          ...kept,
          ...split.files,
          "main.nf": split.main,
          "nextflow.config":
            input.ownConfig !== undefined
              ? ownProjectConfig(input.ownConfig, config, script, input.profiles, input.errorStrategy)
              : buildNextflowConfig(config, input.profiles, input.errorStrategy),
          ...(input.ownConfig !== undefined && kept["README.md"] ? {} : { "README.md": readme }),
        };
      })();

  // The project's own copy of a component stays, unless a node needs the catalog's.
  const catalog = new Set(input.catalogComponents ?? []);
  const ownCopy = (dir: string) => (`${dir}/main.nf` in kept || `${dir}.nf` in kept) && !catalog.has(dir);
  const writeCatalog = (dir: string, componentFiles: Record<string, string>) => {
    for (const path of Object.keys(files)) if (path.startsWith(`${dir}/`) && path in kept) delete files[path];
    for (const [name, content] of Object.entries(componentFiles)) {
      if (isSafeRelativePath(name)) files[`${dir}/${name}`] = content;
    }
  };

  for (const subworkflow of subworkflows) {
    const dir = `subworkflows/nf-core/${subworkflow}`;
    if (!ownCopy(dir)) writeCatalog(dir, subworkflowFiles[subworkflow] ?? {});
  }

  for (const module of modules) {
    const dir = `modules/nf-core/${module}`;
    if (ownCopy(dir)) continue;
    const moduleFiles = input.moduleFiles[module];
    if (!moduleFiles?.["main.nf"]) {
      throw new Error(`Missing files for nf-core module ${module}.`);
    }
    writeCatalog(dir, moduleFiles);
  }

  for (const file of input.inputFiles) {
    if (file.content !== undefined && isPlainFileName(file.name)) {
      files[`inputs/${file.name}`] = inputFileContent(file);
    }
  }

  return files;
};

/**
 * The project for a workflow with a Pipeline node: the launch command (in
 * README.md and run.sh), the params file and the input files. The pipeline
 * itself is pulled from GitHub by Nextflow.
 */
export const buildPipelineProjectFiles = ({
  workflowName,
  launch,
  nextflowVersion = DEFAULT_NEXTFLOW_VERSION,
  profiles = [],
}: {
  workflowName: string;
  launch: PipelineLaunch;
  nextflowVersion?: string;
  /** The workflow's run profiles, written to profiles.config. */
  profiles?: RunProfile[];
}): Record<string, ProjectFileContent> => {
  const projectName = toProjectName(workflowName);
  const hasProfiles = usableProfiles(profiles).length > 0;
  // The launch with the profile in place of Docker, reading profiles.config.
  const commandWith = (name: string): string =>
    `${launch.command.replace(
      `-profile ${launch.profiles.join(",")}`,
      `-profile ${launch.profiles.map((profile) => (profile === "docker" ? name : profile)).join(",")}`,
    )} -c profiles.config`;
  const included = launch.inputFiles.filter((file) => file.content !== undefined);
  const files: Record<string, ProjectFileContent> = {
    "run.sh": `#!/usr/bin/env bash\n# Generated by N-WAVE.\nset -euo pipefail\ncd "$(dirname "$0")"\n${launch.command} "$@"\n`,
    "README.md": [
      `# ${workflowName || projectName}`,
      "",
      `Runs [nf-core/${launch.name}](https://nf-co.re/${launch.name}/${launch.version}) ${launch.version}, exported from [N-WAVE](https://github.com/HCIstudio/N-WAVE).`,
      "",
      "## Requirements",
      "",
      `- [Nextflow](https://www.nextflow.io/docs/latest/install.html) (tested with ${nextflowVersion})`,
      "- [Docker](https://docs.docker.com/get-docker/), running",
      "",
      "## Run",
      "",
      "```bash",
      `cd ${projectName}`,
      launch.command,
      "```",
      "",
      "or `./run.sh`. Nextflow downloads the pipeline and its containers on the first run.",
      "Results are written to `results/` (the MultiQC report is under `results/multiqc/`).",
      "Add `-resume` to continue a run.",
      "",
      ...profilesSection(profiles, commandWith).map((line) =>
        line === "The project has these profiles of its own:"
          ? "`profiles.config` has these profiles of the workflow's own:"
          : line,
      ),
      ...(Object.keys(launch.params).length > 0
        ? ["Parameters are in `params.json`.", ""]
        : []),
      ...(launch.inputFiles.length > 0
        ? [
            "## Inputs",
            "",
            ...launch.inputFiles.map(inputFileLine),
            "",
          ]
        : []),
    ].join("\n"),
  };
  if (Object.keys(launch.params).length > 0) {
    files["params.json"] = pipelineParamsFile(launch);
  }
  if (hasProfiles) {
    files["profiles.config"] = `// Generated by N-WAVE: the workflow's run profiles.\n${buildProfilesBlock(profiles, { builtIn: false })}\n`;
  }
  for (const file of included) {
    if (isPlainFileName(file.name)) {
      files[`inputs/${file.name}`] = inputFileContent(file);
    }
  }
  return files;
};

/**
 * Zip the project into a single folder named after the workflow. fflate is
 * loaded on demand so it stays out of the main bundle.
 */
/** Files the project runs as commands. */
export const isExecutable = (filePath: string): boolean => filePath.startsWith("bin/") || filePath === "run.sh";

export const zipProject = async (
  workflowName: string,
  files: Record<string, ProjectFileContent>,
): Promise<Blob> => {
  const { strToU8, zipSync } = await import("fflate");
  type Entry = Uint8Array | [Uint8Array, { os: number; attrs: number }];
  const projectName = toProjectName(workflowName);
  const entries = Object.fromEntries(
    Object.entries(files).map(([filePath, content]) => {
      const bytes = typeof content === "string" ? strToU8(content) : content;
      // Scripts run as commands (bin/, which Nextflow puts on the PATH, and run.sh) stay executable.
      const entry: Entry = isExecutable(filePath) ? [bytes, { os: 3, attrs: 0o755 << 16 }] : bytes;
      return [`${projectName}/${filePath}`, entry];
    }),
  );
  const zipped = zipSync(entries, { level: 6 });
  return new Blob([zipped], { type: "application/zip" });
};
