import type { Node } from "@xyflow/react";
import { getNfCoreModuleFiles } from "../api/nfcore";
import type { NodeData } from "../components/nodes/BaseNode";
import type { RunProfile } from "../execution/runProfiles";
import { getWorkflowInputFiles } from "../utils/inputFiles";
import {
  buildProjectFiles,
  extractNextflowConfig,
  type ProjectExportInput,
  type ProjectInputFile,
  resolveNfCoreComponents,
  toProjectName,
  zipProject,
} from "./exportProject";

/** Input files of the workflow (File Input uploads, samplesheets). */
export const collectInputFiles = (
  nodes: Node<NodeData>[],
): ProjectInputFile[] => getWorkflowInputFiles(nodes);

/** Fetch the files of an nf-core module or subworkflow, naming it on failure. */
const fetchFiles = async (
  id: string,
  kind: string,
): Promise<Record<string, string>> => {
  try {
    return await getNfCoreModuleFiles(id);
  } catch (error: unknown) {
    throw new Error(
      `Could not get the files of nf-core ${kind} ${id.replace(/^nf-core\/(subworkflows\/)?/, "")}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
};

/**
 * Build the project zip for a workflow: fetches the nf-core module and
 * subworkflow files the script needs (from the backend, or from GitHub in
 * the demo), including what the subworkflows include.
 */
export const exportWorkflowProject = async ({
  workflowName,
  script,
  nodes,
  nextflowVersion,
  profiles,
  errorStrategy,
  projectFiles,
  catalogComponents,
  preserved,
  ownConfig,
}: {
  workflowName: string;
  script: string;
  nodes: Node<NodeData>[];
  nextflowVersion?: string;
  profiles?: RunProfile[];
  errorStrategy?: ProjectExportInput["errorStrategy"];
  projectFiles?: ProjectExportInput["projectFiles"];
  catalogComponents?: string[];
  preserved?: ProjectExportInput["preserved"];
  ownConfig?: string;
}): Promise<{ fileName: string; blob: Blob }> => {
  // A preserved project's other scripts include components too.
  const workflowScript = [extractNextflowConfig(script).script, ...Object.values(preserved?.files ?? {})].join("\n");
  const catalog = new Set(catalogComponents ?? []);
  /** The project's own copy of a component, unless a node needs the catalog's. */
  const ownCopy = (dir: string): string | undefined => {
    const content = projectFiles?.[`${dir}/main.nf`] ?? projectFiles?.[`${dir}.nf`];
    if (content === undefined || catalog.has(dir)) return undefined;
    return typeof content === "string" ? content : new TextDecoder().decode(content);
  };

  // Subworkflows first: what they include decides which modules to fetch.
  const subworkflowFiles: Record<string, Record<string, string>> = {};
  for (;;) {
    const { unresolved } = resolveNfCoreComponents(
      workflowScript,
      (name) => subworkflowFiles[name]?.["main.nf"] ?? ownCopy(`subworkflows/nf-core/${name}`),
    );
    if (unresolved.length === 0) break;
    await Promise.all(
      unresolved.map(async (name) => {
        const files = await fetchFiles(
          `nf-core/subworkflows/${name}`,
          "subworkflow",
        );
        if (!files["main.nf"]) {
          throw new Error(`nf-core subworkflow ${name} has no main.nf.`);
        }
        subworkflowFiles[name] = files;
      }),
    );
  }
  const { modules } = resolveNfCoreComponents(
    workflowScript,
    (name) => subworkflowFiles[name]?.["main.nf"] ?? ownCopy(`subworkflows/nf-core/${name}`),
  );
  // Modules the project has its own copy of are written as it has them.
  const moduleFiles = Object.fromEntries(
    await Promise.all(
      modules
        .filter((module) => ownCopy(`modules/nf-core/${module}`) === undefined)
        .map(async (module) => [module, await fetchFiles(`nf-core/${module}`, "module")] as const),
    ),
  );

  const files = buildProjectFiles({
    workflowName,
    script,
    inputFiles: collectInputFiles(nodes),
    moduleFiles,
    subworkflowFiles,
    nextflowVersion,
    profiles,
    errorStrategy,
    projectFiles,
    catalogComponents,
    preserved,
    ...(ownConfig !== undefined ? { ownConfig } : {}),
  });
  return {
    fileName: `${toProjectName(workflowName)}.zip`,
    blob: await zipProject(workflowName, files),
  };
};
