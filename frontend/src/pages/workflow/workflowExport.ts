// Downloading the workflow as a script and exporting it as a runnable
// project.

import { catalogComponentsOf } from "../../project/projectComponents";
import { laterNextflowVersion, withProjectConfig } from "../../project/projectConfig";
import type { Edge, Node } from "@xyflow/react";
import type { NodeData } from "../../components/nodes/BaseNode";
import { generateNextflowScript } from "../../generators";
import {
  buildPipelineLaunch,
  pipelineLaunchScript,
} from "../../registry/pipelines/launch";
import type { ExecutionSettings } from "../../types/execution";
import { usesImportedSource } from "./runRequest";
import { canKeepAsWritten, preservedExport } from "../../project/preservedSource";
import { logActivity } from "../../activity/activityLog";
import { serializeDawModel, toDawModel } from "../../metamodel/toDawModel";
import type { BioflowResult } from "../../analysis/bioflow";
import { graphModel } from "../../analysis/graphViews";
import {
  canvasDiagram,
  DIAGRAM_FORMATS,
  type Diagram,
  type DiagramFormat,
  graphDiagram,
  renderDiagram,
} from "../../export/diagrams";

import { downloadBlob } from "../../utils/download";

export interface WorkflowSource {
  nodes: Node<NodeData>[];
  edges: Edge[];
  workflowName: string;
  settings: ExecutionSettings;
  /**
   * An imported .nf workflow's own source, used as is while it has no nodes
   * or still has processes N-WAVE only shows (see usesImportedSource).
   */
  rawSource: string | null;
  sourceFormat: "visual" | "nextflow";
  /** The stored workflow's id: its imported project's other files go into the export. */
  workflowId?: string;
}

const fileBaseName = (workflowName: string) =>
  workflowName.replace(/\s+/g, "_") || "workflow";

const textBlob = (text: string) =>
  new Blob([text], { type: "text/plain;charset=utf-8" });

/**
 * The file "Download" saves: a Pipeline node's launch script, an imported
 * workflow's own source, or the generated Nextflow script. Throws when the
 * script can't be generated (e.g. a cycle).
 */
export const scriptDownload = (
  source: WorkflowSource,
): { fileName: string; content: string } => {
  const base = fileBaseName(source.workflowName);
  const launch = buildPipelineLaunch(source.nodes, source.edges);
  if (launch) {
    return { fileName: `${base}.sh`, content: pipelineLaunchScript(launch) };
  }
  if (usesImportedSource(source)) {
    return { fileName: `${base}.nf`, content: source.rawSource ?? "" };
  }
  return {
    fileName: `${base}.nf`,
    content: generateNextflowScript(
      source.nodes,
      source.edges,
      source.workflowName || "workflow",
      source.settings?.output?.directory || "results",
      source.settings?.output?.namingPattern ?? "{workflow_name}_{timestamp}",
    ),
  };
};

export const downloadScript = (source: WorkflowSource) => {
  const { fileName, content } = scriptDownload(source);
  downloadBlob(textBlob(content), fileName);
  logActivity("workflow.exported", { kind: "script" });
};

/** Copy the same script to the clipboard. */
export const copyScript = async (source: WorkflowSource): Promise<void> => {
  await navigator.clipboard.writeText(scriptDownload(source).content);
  logActivity("workflow.exported", { kind: "script-copy" });
};

/**
 * Download the workflow as a DAW model: an instance of the consolidated
 * metamodel of workflow languages, as JSON (metamodel/dawModel.ts).
 */
export const downloadDawModel = (source: WorkflowSource, description?: string): string => {
  const fileName = `${fileBaseName(source.workflowName)}.daw.json`;
  const model = toDawModel({
    nodes: source.nodes,
    edges: source.edges,
    workflowName: source.workflowName || "Workflow",
    description,
    settings: source.settings as unknown as Record<string, unknown>,
  });
  downloadBlob(new Blob([serializeDawModel(model)], { type: "application/json;charset=utf-8" }), fileName);
  logActivity("workflow.exported", { kind: "daw-model" });
  return fileName;
};

/** Whether runs and the export use an imported project's own nextflow.config, with N-WAVE's changes after it. */
export const usesOwnConfig = async (source: Pick<WorkflowSource, "workflowId" | "sourceFormat">): Promise<boolean> => {
  if (!source.workflowId || source.sourceFormat !== "nextflow") return false;
  const { readImportedSourceOf } = await import("../../api/projectFiles");
  const imported = await readImportedSourceOf(source.workflowId);
  return imported?.files["nextflow.config"] !== undefined && canKeepAsWritten(imported.main, imported.files[imported.main] ?? "");
};

/** The nextflow.config the workflow's runs and its export use: N-WAVE's, or an imported project's own with N-WAVE's changes. */
export const nextflowConfigFor = async (source: WorkflowSource): Promise<string> => {
  const name = source.workflowName || "workflow";
  const profiles = source.settings?.runProfiles ?? [];
  const { buildNextflowConfig, buildPipelineProjectFiles, extractNextflowConfig } = await import("../../export/exportProject");
  const launch = buildPipelineLaunch(source.nodes, source.edges);
  if (launch) {
    const files = buildPipelineProjectFiles({ workflowName: name, launch, nextflowVersion: source.settings?.nextflow?.version, profiles });
    const config = files["nextflow.config"];
    return typeof config === "string" ? config : new TextDecoder().decode(config);
  }
  const generate = (nodes: Node<NodeData>[], edges: Edge[]) =>
    generateNextflowScript(nodes, edges, name, "results", source.settings?.output?.namingPattern ?? "{workflow_name}_{timestamp}");
  // An imported project's export has its own config as written, with N-WAVE's changes after it.
  const { nwaveConfigAdditions } = await import("../../export/exportProject");
  const { readImportedSourceOf } = await import("../../api/projectFiles");
  const importedSource = source.workflowId && source.sourceFormat === "nextflow" ? await readImportedSourceOf(source.workflowId) : null;
  const kept = importedSource
    ? preservedExport(importedSource, source.nodes, source.edges, generate, nwaveConfigAdditions(profiles, source.settings?.errorHandling?.strategy))
    : null;
  if (kept?.preserved.config !== undefined) return kept.preserved.config;
  const script = usesImportedSource(source) ? (source.rawSource ?? "") : generate(source.nodes, source.edges);
  return buildNextflowConfig(
    extractNextflowConfig(withProjectConfig(script, source.settings?.project?.config)).config,
    profiles,
    source.settings?.errorHandling?.strategy,
  );
};

/** Download the workflow as a zipped, runnable project; returns its file name. */
export const exportProject = async (source: WorkflowSource): Promise<string> => {
  const name = source.workflowName || "workflow";
  const nextflowVersion = source.settings?.nextflow?.version;
  const profiles = source.settings?.runProfiles ?? [];
  const launch = buildPipelineLaunch(source.nodes, source.edges);
  if (launch) {
    const { buildPipelineProjectFiles, toProjectName, zipProject } =
      await import("../../export/exportProject");
    const fileName = `${toProjectName(name)}.zip`;
    downloadBlob(
      await zipProject(
        name,
        buildPipelineProjectFiles({ workflowName: name, launch, nextflowVersion, profiles }),
      ),
      fileName,
    );
    logActivity("workflow.exported", { kind: "project" });
    return fileName;
  }
  const generate = (nodes: Node<NodeData>[], edges: Edge[]) =>
    generateNextflowScript(nodes, edges, name, "results", source.settings?.output?.namingPattern ?? "{workflow_name}_{timestamp}");
  const { exportWorkflowProject } = await import("../../export/exportWorkflow");
  const { nwaveConfigAdditions } = await import("../../export/exportProject");
  const { readImportedSourceOf, readProjectFiles } = await import("../../api/projectFiles");
  const projectFiles = source.workflowId ? await readProjectFiles(source.workflowId) : {};
  // An imported project: its own files as written, with what was edited on the canvas in them.
  const importedSource = source.workflowId && source.sourceFormat === "nextflow" ? await readImportedSourceOf(source.workflowId) : null;
  const kept = importedSource
    ? preservedExport(importedSource, source.nodes, source.edges, generate, nwaveConfigAdditions(profiles, source.settings?.errorHandling?.strategy))
    : null;
  // One whose scripts can't be written back (a DSL1 pipeline) keeps its nextflow.config as written.
  const ownConfig = importedSource && !kept && !usesImportedSource(source) ? importedSource.files["nextflow.config"] : undefined;
  const script = kept
    ? kept.script
    : ownConfig !== undefined
      ? generate(source.nodes, source.edges)
      : withProjectConfig(usesImportedSource(source) ? (source.rawSource ?? "") : generate(source.nodes, source.edges), source.settings?.project?.config);
  const { fileName, blob } = await exportWorkflowProject({
    projectFiles,
    workflowName: name,
    script,
    ...(kept ? { preserved: kept.preserved } : {}),
    ...(ownConfig !== undefined ? { ownConfig } : {}),
    nodes: source.nodes,
    nextflowVersion: nextflowVersion ? laterNextflowVersion(nextflowVersion, source.settings?.project?.nextflowVersion) : source.settings?.project?.nextflowVersion,
    profiles,
    errorStrategy: source.settings?.errorHandling?.strategy,
    // Code kept as written calls the project's own copies.
    catalogComponents: kept ? [] : catalogComponentsOf(source.nodes),
  });
  downloadBlob(blob, fileName);
  logActivity("workflow.exported", { kind: "project" });
  return fileName;
};

/** What a diagram shows: the editor's canvas, or a graph view of the code (as the view switch names them). */
export type DiagramSource = "editor" | "metro" | "specification" | "dependencies";

/** The diagrams there are: the editor, and with a current analysis the two graph views. */
export const diagramSources = (
  bioflow: BioflowResult | null,
  metro = false,
): Array<{ id: DiagramSource; label: string; formats?: DiagramFormat[] }> => [
  { id: "editor", label: "Editor: the canvas as drawn" },
  // Drawn by the canvas (metroPicture.ts): a picture only.
  ...(metro ? [{ id: "metro" as const, label: "Metro map: the simplified overview", formats: ["png" as const] }] : []),
  ...(bioflow?.specification
    ? [{ id: "specification" as const, label: "Specification graph: every process, operation and channel" }]
    : []),
  ...(bioflow ? [{ id: "dependencies" as const, label: "Process dependency graph: which process depends on which" }] : []),
];

const diagramOf = (source: WorkflowSource, which: Exclude<DiagramSource, "metro">, bioflow: BioflowResult | null): Diagram | null => {
  if (which === "editor") return canvasDiagram(source.nodes, source.edges);
  const model = bioflow ? graphModel(bioflow, which) : null;
  return model ? graphDiagram(model) : null;
};

/** Download a diagram; returns its file name. */
export const downloadDiagram = async (
  source: WorkflowSource,
  which: DiagramSource,
  format: DiagramFormat,
  bioflow: BioflowResult | null,
  metro: (() => Promise<Blob>) | null = null,
): Promise<string> => {
  if (which === "metro") {
    if (!metro) throw new Error("There is no metro map to draw. Turn it on in the settings.");
    const fileName = `${fileBaseName(source.workflowName)}.metro.png`;
    downloadBlob(await metro(), fileName);
    logActivity("workflow.exported", { kind: "diagram", source: which, format: "png" });
    return fileName;
  }
  const diagram = diagramOf(source, which, bioflow);
  if (!diagram) throw new Error("There is no analysis of this workflow to draw. Analyse it first.");
  const extension = DIAGRAM_FORMATS.find((entry) => entry.format === format)?.extension ?? "";
  const fileName = `${fileBaseName(source.workflowName)}${which === "editor" ? "" : `.${which}`}${extension}`;
  downloadBlob(await renderDiagram(diagram, format, source.workflowName || "workflow"), fileName);
  logActivity("workflow.exported", { kind: "diagram", source: which, format });
  return fileName;
};
