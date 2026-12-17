// Imports a DAW model (metamodel/dawModel.ts) as a workflow: N-WAVE's own
// models give their canvas back, others open as a skeleton to fill in.
// Like a Nextflow import, it runs in the browser and is saved through the
// normal "create workflow" path.

import type { Edge, Node } from "@xyflow/react";
import { getNfCoreCatalog } from "../api/nfcore";
import type { NodeData } from "../components/nodes/BaseNode";
import { readDawModel } from "../metamodel/dawModel";
import { type DawCatalog, fromDawModel } from "../metamodel/fromDawModel";
import type { ExecutionSettings } from "../types/execution";
import { DEFAULT_EXECUTION_SETTINGS } from "../pages/workflow/executionSettings";

export interface ImportedDawWorkflowDraft {
  name: string;
  description: string;
  nodes: Node<NodeData>[];
  edges: Edge[];
  executionSettings: ExecutionSettings;
  originType: "imported";
  sourceFormat: "visual";
  sourceKey: string | null;
  rawSource: null;
  importWarnings: string[];
  isBuiltin: false;
  isReadOnly: false;
}

export const importDawWorkflow = async ({
  name,
  description,
  source,
  sourceKey,
  catalog,
}: {
  name?: string;
  description?: string;
  source: string;
  sourceKey?: string | null;
  /** The nf-core catalog; loaded when the model refers to nf-core and none is given. */
  catalog?: DawCatalog | null;
}): Promise<ImportedDawWorkflowDraft> => {
  const { model, warnings } = readDawModel(source);
  let nfCoreCatalog = catalog ?? null;
  if (!nfCoreCatalog && /nf-core\//.test(source)) {
    try {
      nfCoreCatalog = (await getNfCoreCatalog()) as unknown as DawCatalog;
    } catch {
      warnings.push("The nf-core catalog couldn't be loaded, so nf-core modules in the model aren't recognized.");
    }
  }
  const canvas = fromDawModel(model, nfCoreCatalog);
  // Its nf-core nodes come from the installed components: the workflow page asks
  // to install the rest, the same right after the import as after a reload.
  if (canvas.nodes.length === 0) warnings.push("The model has no tasks or storages to show.");
  // The model's settings over the defaults, so a setting it doesn't have is
  // still set. Keeps the model's own key order: exporting as a DAW model
  // again then gives back the same file, not DEFAULT_EXECUTION_SETTINGS's order.
  const executionSettings: Record<string, unknown> = { ...(canvas.executionSettings ?? {}) };
  for (const [key, value] of Object.entries(DEFAULT_EXECUTION_SETTINGS)) {
    if (!(key in executionSettings)) executionSettings[key] = value;
  }
  return {
    name: name?.trim() || canvas.name || "Imported DAW model",
    description: description?.trim() || canvas.description || "Imported from a DAW model.",
    nodes: canvas.nodes,
    edges: canvas.edges,
    executionSettings: executionSettings as unknown as ExecutionSettings,
    originType: "imported",
    sourceFormat: "visual",
    sourceKey: sourceKey?.trim() || null,
    rawSource: null,
    importWarnings: [...warnings, ...canvas.warnings],
    isBuiltin: false,
    isReadOnly: false,
  };
};
