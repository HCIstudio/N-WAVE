import { z } from "zod";
import { runProfileSchema } from "../execution/runProfile";

// Request-body schemas for the public API. They bound sizes and shapes and
// reject values that would otherwise reach the shell or the file system
// unchecked. Graph contents (nodes/edges) stay loosely typed on purpose: their
// shape is owned by the frontend and evolves with it.

/** The message for a missing value; a wrong type keeps zod's own message. */
const required = (message: string) => ({
  error: (issue: { input?: unknown }) => (issue.input === undefined ? message : undefined),
});

const MAX_NAME_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 10_000;
const MAX_NODES = 2_000;
const MAX_EDGES = 5_000;
const MAX_SCRIPT_LENGTH = 5_000_000;
const MAX_INPUT_FILES = 1_000;

/** Any JSON object; used for React Flow nodes/edges and settings blobs. */
const jsonObject = z.record(z.string(), z.unknown());

const workflowName = z.string().trim().max(MAX_NAME_LENGTH);
const workflowDescription = z.string().max(MAX_DESCRIPTION_LENGTH);
const workflowNodes = z.array(jsonObject).max(MAX_NODES);
const workflowEdges = z.array(jsonObject).max(MAX_EDGES);
const executionSettingsBlob = jsonObject.nullable();

export const createWorkflowSchema = z.object({
  name: workflowName.optional(),
  description: workflowDescription.optional(),
  nodes: workflowNodes,
  edges: workflowEdges,
  executionSettings: executionSettingsBlob.optional(),
  originType: z.enum(["database", "builtin", "imported"]).optional(),
  sourceFormat: z.enum(["visual", "nextflow"]).optional(),
  sourceKey: z.string().max(1_000).nullable().optional(),
  rawSource: z.string().max(MAX_SCRIPT_LENGTH).nullable().optional(),
  importWarnings: z.array(z.string().max(2_000)).max(1_000).optional(),
  isBuiltin: z.boolean().optional(),
  isReadOnly: z.boolean().optional(),
});
export type CreateWorkflowBody = z.infer<typeof createWorkflowSchema>;

export const updateWorkflowSchema = z
  .object({
    name: workflowName.optional(),
    description: workflowDescription.optional(),
    nodes: workflowNodes.optional(),
    edges: workflowEdges.optional(),
    executionSettings: executionSettingsBlob.optional(),
    /** The revision the change was made on; without it the save always applies. */
    baseRevision: z.number().int().nonnegative().optional(),
  })
  .refine(({ baseRevision: _base, ...changes }) => Object.values(changes).some((value) => value !== undefined), {
    message: "No update data provided",
  });
export type UpdateWorkflowBody = z.infer<typeof updateWorkflowSchema>;

/** A single file name: no directories, no traversal, no NUL bytes. */
const inputFileName = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (name) =>
      name !== "." &&
      name !== ".." &&
      !name.includes("/") &&
      !name.includes("\\") &&
      !name.includes("\0"),
    { message: "must be a plain file name without path separators" }
  );

/** Docker image reference, e.g. ubuntu:22.04 or ghcr.io/org/img@sha256:… */
const dockerImage = z
  .string()
  .max(255)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/:@-]*$/, "must be a Docker image reference");

export const memoryAmount = z
  .string()
  .max(32)
  .regex(/^\d+(\.\d+)?\s*\.?\s*[KMGT]?B$/i, 'must look like "4 GB"');

const nextflowVersion = z
  .string()
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "must be a Nextflow version tag");

const outputNaming = z
  .string()
  .max(MAX_NAME_LENGTH)
  .refine((pattern) => !pattern.split(/[/\\]/).includes(".."), {
    message: "must not contain '..' path segments",
  });

/** Nextflow's error strategies; "terminate" is its default. */
export const ERROR_STRATEGIES = ["terminate", "ignore", "retry", "finish"] as const;

export const executionSettingsSchema = z.object({
  useDocker: z.boolean().default(false),
  containerImage: dockerImage.or(z.literal("")).default("ubuntu:22.04"),
  outputDirectory: z.string().max(4_096).default("results"),
  outputNaming: outputNaming.default("{workflow_name}"),
  maxCpus: z.number().int().min(1).max(1_024).default(4),
  maxMemory: memoryAmount.default("4 GB"),
  // Minutes; 35_791 is the most setTimeout can wait (the UI allows 10_080).
  executionTimeout: z.number().min(0).max(35_791).default(0),
  /** What Nextflow does when a step fails (process.errorStrategy). */
  errorStrategy: z.enum(ERROR_STRATEGIES).default("terminate"),
  publishMode: z.string().max(64).optional(),
  /** Delete the run's work directory (its cache) when it fails. */
  cleanupOnFailure: z.boolean().default(false),
  nextflowVersion: nextflowVersion.optional(),
  requiredNextflowVersion: nextflowVersion.optional(),
});

/** A whole nf-core pipeline to run (Pipeline node). */
export const pipelineRunSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "invalid pipeline name").max(100),
  version: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "invalid pipeline version")
    .max(100),
  profiles: z
    .array(z.string().regex(/^[A-Za-z0-9_-]+$/, "invalid profile name").max(100))
    .min(1)
    .max(10),
  params: z
    .record(
      z.string().regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/, "invalid parameter name"),
      z.union([z.string().max(10_000), z.number(), z.boolean()])
    )
    .refine((params) => Object.keys(params).length <= 1_000)
    .default({}),
});
export type PipelineRunRequest = z.infer<typeof pipelineRunSchema>;

/** A file of a project, by path from its folder (`modules/local/x/main.nf`). */
const projectFilePath = z
  .string()
  .max(1_024)
  .refine(
    (value) =>
      value !== "" &&
      !value.includes("\\") &&
      !value.startsWith("/") &&
      !value.split("/").some((part) => part === ".." || part === ""),
    { message: "must be a path inside the project" }
  );

/** nf-core component folders, e.g. "modules/nf-core/fastqc". */
const catalogComponentsSchema = z
  .array(z.string().max(512).regex(/^(modules|subworkflows)\/nf-core\/[A-Za-z0-9_/-]+$/))
  .max(2_000);

export const executeRequestSchema = z
  .object({
    nextflowScript: z.string().max(MAX_SCRIPT_LENGTH).optional(),
    pipeline: pipelineRunSchema.optional(),
    useDocker: z.boolean().optional(),
    containerImage: dockerImage.or(z.literal("")).optional(),
    outputDirectory: z.string().max(4_096).optional(),
    workflowName: z.string().max(MAX_NAME_LENGTH).optional(),
    /** The saved workflow's id, to list its runs. */
    workflowId: z.string().max(255).optional(),
    /** Resume the workflow's last run (Nextflow -resume); needs workflowId. */
    resume: z.boolean().optional(),
    /**
     * nf-core component folders ("modules/nf-core/fastqc") whose catalog version
     * the nodes need: the project's own copy of these isn't used.
     */
    catalogComponents: catalogComponentsSchema.optional(),
    /** Run the steps through this run profile (SLURM, or this computer). */
    runProfile: runProfileSchema.optional(),
    fileContent: z
      .record(inputFileName, z.string())
      .refine((files) => Object.keys(files).length <= MAX_INPUT_FILES, {
        message: `at most ${MAX_INPUT_FILES} input files are allowed`,
      })
      .optional(),
    /** Files of fileContent sent as base64: binary files such as .fastq.gz. */
    fileEncoding: z.record(inputFileName, z.literal("base64")).optional(),
    /**
     * An imported project's own scripts besides the main one, by path from its folder: as written,
     * with the edited workflows in them. Written next to the script.
     */
    projectScripts: z
      .record(projectFilePath, z.string().max(MAX_SCRIPT_LENGTH))
      .refine((files) => Object.keys(files).length <= MAX_INPUT_FILES, {
        message: `at most ${MAX_INPUT_FILES} files are allowed`,
      })
      .optional(),
    /** The script is the project's own code as written: run it as it is, without N-WAVE's fixes for older scripts. */
    asWritten: z.boolean().optional(),
    /** Run with the project's own nextflow.config as written (its expressions too); N-WAVE's config comes after it. */
    projectConfig: z.boolean().optional(),
    executionSettings: executionSettingsSchema.optional(),
  })
  .refine((body) => Boolean(body.nextflowScript || body.pipeline), {
    message: "nextflowScript or pipeline is required",
  });
export type ExecuteRequestBody = z.infer<typeof executeRequestSchema>;

export const bioflowAnalysisSchema = z.object({
  nextflowScript: z.string().min(1).max(MAX_SCRIPT_LENGTH),
  /** Other files of the project (an imported project's local modules). */
  files: z
    .record(projectFilePath, z.string().max(MAX_SCRIPT_LENGTH))
    .refine((files) => Object.keys(files).length <= MAX_INPUT_FILES, {
      message: `at most ${MAX_INPUT_FILES} files are allowed`,
    })
    .optional(),
  /** The saved workflow's id: its project's own nf-core components are analysed, not the library's. */
  workflowId: z.string().max(255).optional(),
  /** Component folders the nodes take from the library all the same, as in a run. */
  catalogComponents: catalogComponentsSchema.optional(),
});

export const workflowCacheQuerySchema = z.object({
  workflowId: z.string().min(1).max(255),
});

export const cancelExecutionSchema = z.object({
  executionId: z
    .string(required("Execution ID is required"))
    .min(1, "Execution ID is required")
    .max(512),
});

/** Custom node ids, as NODE_ID in frontend/src/registry/nodePacks.ts. */
const CUSTOM_NODE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/;
/** Custom node sources, as MAX_SOURCE_LENGTH in frontend/src/registry/nodePacks.ts. */
const MAX_CUSTOM_NODE_SOURCE_LENGTH = 500_000;
/**
 * Built-in node ids and process types a custom node would shadow ("nfcore_"
 * ids belong to nf-core nodes; "fastqc" and "trimmomatic" to once built-in
 * nodes that saved workflows still name). Keep in step with
 * RESERVED_NODE_IDS in frontend/src/registry/nodePacks.ts.
 */
export const RESERVED_NODE_IDS = [
  "fileInput",
  "samplesheet",
  "parameters",
  "filter",
  "map",
  "merge",
  "channelOperator",
  "process",
  "fastqc",
  "trimmomatic",
  "pipeline",
  "note",
  "outputDisplay",
  "branch",
  "branchElseIf",
  "branchSwitch",
];
const isReservedNodeId = (id: string): boolean =>
  id.toLowerCase().startsWith("nfcore_") ||
  id.toLowerCase().startsWith("channeloperator:") ||
  RESERVED_NODE_IDS.some((reserved) => reserved.toLowerCase() === id.toLowerCase());

const customNodeArgumentFieldSchema = z
  .object({
    kind: z.enum(["path", "val"]),
    name: z.string().min(1).max(MAX_NAME_LENGTH),
    meta: z.boolean().optional(),
  })
  .passthrough();

const customNodeArgumentSchema = z
  .object({
    kind: z.enum(["path", "val", "tuple"]),
    name: z.string().min(1).max(MAX_NAME_LENGTH),
    fields: z.array(customNodeArgumentFieldSchema).max(500),
  })
  .passthrough();

const customNodePortSchema = z
  .object({
    name: z.string().min(1).max(MAX_NAME_LENGTH),
    label: z.string().max(MAX_NAME_LENGTH).optional(),
    kind: z.string().max(32).optional(),
    fileType: z.string().max(MAX_NAME_LENGTH).optional(),
    filePattern: z.string().max(1_000).optional(),
  })
  .passthrough();

export const saveCustomNodeSchema = z.object({
  node: z
    .object(
      {
        id: z
          .string(required("Custom node id is required"))
          .trim()
          .min(1, "Custom node id is required")
          .regex(
            CUSTOM_NODE_ID,
            'must be letters, digits, "_", "-" or "." (up to 120 characters)'
          )
          .refine((id) => !isReservedNodeId(id), {
            message: "is reserved for a built-in or nf-core node",
          }),
        label: z.string().max(MAX_NAME_LENGTH).optional(),
        icon: z.string().max(MAX_NAME_LENGTH).optional(),
        processType: z
          .string()
          .max(MAX_NAME_LENGTH)
          .refine((processType) => !isReservedNodeId(processType), {
            message: "is reserved for a built-in or nf-core node",
          })
          .optional(),
        source: z.string().max(MAX_CUSTOM_NODE_SOURCE_LENGTH).optional(),
        inputs: z.array(customNodePortSchema).max(500).optional(),
        outputs: z.array(customNodePortSchema).max(500).optional(),
        arguments: z.array(customNodeArgumentSchema).max(500).optional(),
      },
      required("Custom node payload is required")
    )
    .passthrough(),
});

export const installNfCoreModuleSchema = z.object({
  id: z
    .string(required("Module id is required"))
    .trim()
    .min(1, "Module id is required")
    .max(MAX_NAME_LENGTH),
});

export const nfCoreModuleSourceQuerySchema = z.object({
  id: z
    .string(required("Module id is required"))
    .regex(
      /^nf-core\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/,
      'must look like "nf-core/fastqc"'
    ),
});
