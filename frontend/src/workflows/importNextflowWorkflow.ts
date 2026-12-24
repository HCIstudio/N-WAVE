// Imports a Nextflow script as a workflow: the canvas is built from the
// script (see import/importScript.ts), and the original source is kept with
// the workflow for reference.
//
// Import runs entirely in the browser: the draft is then saved through the
// normal "create workflow" path (POST /workflows in a real deployment, or the
// in-browser store in the demo). The backend has no import endpoint: the
// frontend owns all graph logic (generation and import), the backend owns
// persistence and execution.

import type { Edge, Node } from "@xyflow/react";
import type { NodeData } from "../components/nodes/BaseNode";
import { getNfCoreCatalog } from "../api/nfcore";
import type { ExecutionSettings } from "../types/execution";
import type { FileContent } from "../utils/fileContent";
import { DEFAULT_EXECUTION_SETTINGS } from "../pages/workflow/executionSettings";
import { carriedConfigParts, laterNextflowVersion, requiredNextflowVersion } from "../project/projectConfig";
import { canKeepAsWritten, type ImportedSource, importedSourceFor } from "../project/preservedSource";
import { importNextflowScript, type NfCoreCatalogForImport } from "./import/importScript";

interface ImportNextflowWorkflowInput {
  name?: string;
  description?: string;
  rawSource: string;
  sourceKey?: string | null;
  /** The nf-core catalog; loaded when the script includes nf-core components and none is given. */
  catalog?: NfCoreCatalogForImport | null;
  /** For a project: its .nf files by path, the script's path among them, and its nextflow.config. */
  files?: Record<string, string>;
  path?: string;
  config?: string;
  /** For a project: its input files by name. */
  inputs?: Record<string, FileContent>;
  /** Each subworkflow's steps in a group (default), or one flat workflow. */
  groupSubworkflows?: boolean;
}

export interface ImportedWorkflowDraft {
  name: string;
  description: string;
  nodes: Node<NodeData>[];
  edges: Edge[];
  executionSettings: ExecutionSettings;
  originType: "imported";
  sourceFormat: "nextflow";
  sourceKey: string | null;
  rawSource: string;
  importWarnings: string[];
  isBuiltin: false;
  isReadOnly: false;
}

/** The draft to save, and what the import keeps to write the project back as written (a project file). */
export interface ImportedWorkflow {
  draft: ImportedWorkflowDraft;
  importedSource: ImportedSource;
}

/** The script's workflow name: its N-WAVE header, else its first named workflow or process. */
const inferWorkflowName = (rawSource: string): string | null =>
  rawSource.match(/^\s*\/\/\s*(.+)\n\/\/ Written by N-WAVE/)?.[1]?.trim() ??
  rawSource.match(/\bworkflow\s+([A-Za-z0-9_]+)\s*\{/)?.[1] ??
  rawSource.match(/\bprocess\s+([A-Za-z0-9_]+)\s*\{/)?.[1] ??
  null;

const usesNfCore = (source: string): boolean => /\b(modules|subworkflows)\/nf-core\//.test(source);

/**
 * A project's workflow settings: what its config gives runs (plugins,
 * environment, shell, resources by label), and the Nextflow version its
 * manifest asks for at least, which the workflow then runs with.
 */
export const projectSettings = (config: string | undefined): ExecutionSettings => {
  const carried = config ? carriedConfigParts(config) : { text: "", leftOut: [] };
  const nextflowVersion = config ? requiredNextflowVersion(config) : null;
  if (!carried.text && !nextflowVersion && carried.leftOut.length === 0) return DEFAULT_EXECUTION_SETTINGS;
  return {
    ...DEFAULT_EXECUTION_SETTINGS,
    nextflow: { version: laterNextflowVersion(DEFAULT_EXECUTION_SETTINGS.nextflow.version, nextflowVersion ?? undefined) },
    project: {
      ...(carried.text ? { config: carried.text } : {}),
      ...(nextflowVersion ? { nextflowVersion } : {}),
      ...(carried.leftOut.length > 0 ? { leftOut: carried.leftOut } : {}),
    },
  };
};

/** Import a script or project: the draft to save, and what the import keeps to write the project back. */
export const importNextflowProject = async ({
  name,
  description,
  rawSource,
  sourceKey,
  catalog,
  files,
  path,
  config,
  inputs,
  groupSubworkflows,
}: ImportNextflowWorkflowInput): Promise<ImportedWorkflow> => {
  const normalizedSource = rawSource.trim();
  if (!normalizedSource) {
    throw new Error("Nextflow source is required for import.");
  }

  let nfCoreCatalog = catalog ?? null;
  const warnings: string[] = [];
  if (!nfCoreCatalog && [normalizedSource, ...Object.values(files ?? {})].some(usesNfCore)) {
    try {
      nfCoreCatalog = await getNfCoreCatalog();
    } catch {
      warnings.push("The nf-core catalog couldn't be loaded, so nf-core modules in the script aren't recognized.");
    }
  }

  const main = path ?? "main.nf";
  const asWritten = canKeepAsWritten(main, files?.[main] ?? normalizedSource);
  const imported = importNextflowScript(normalizedSource, {
    catalog: nfCoreCatalog,
    files,
    path,
    config,
    inputs,
    groupSubworkflows,
    asWritten,
    configAsWritten: config !== undefined && asWritten,
  });
  // The nf-core components the canvas uses aren't registered here: the workflow
  // page registers the installed ones and asks to install the rest, the same
  // right after the import as after a reload.

  if (imported.nodes.length === 0) {
    warnings.push("No Nextflow process blocks were found to visualize.");
  }

  const draft: ImportedWorkflowDraft = {
    name: name?.trim() || imported.name || inferWorkflowName(normalizedSource) || "Imported Nextflow Workflow",
    description:
      description?.trim() ||
      "Imported from a Nextflow script: each process, module and channel step is a node.",
    nodes: imported.nodes,
    edges: imported.edges,
    executionSettings: projectSettings(config),
    originType: "imported",
    sourceFormat: "nextflow",
    sourceKey: sourceKey?.trim() || null,
    rawSource: normalizedSource,
    importWarnings: [...warnings, ...imported.warnings],
    isBuiltin: false,
    isReadOnly: false,
  };
  return {
    draft,
    importedSource: importedSourceFor({
      rawSource: files && path && files[path] !== undefined ? files[path] : `${normalizedSource}\n`,
      files,
      path,
      groupOrigins: imported.groupOrigins,
      nodes: imported.nodes,
      edges: imported.edges,
    }),
  };
};

export const importNextflowWorkflow = async (input: ImportNextflowWorkflowInput): Promise<ImportedWorkflowDraft> =>
  (await importNextflowProject(input)).draft;
