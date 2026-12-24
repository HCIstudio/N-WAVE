// "Analyse" a workflow: its generated Nextflow code is checked with
// `nextflow lint` and analysed with BioFlow-Insight (POST /api/analysis), and
// what they find becomes problems of the workflow check, on the node whose
// code they're in.

import type { Edge, Node } from "@xyflow/react";
import api, { isDemoMode } from "../api";
import type { NodeData } from "../components/nodes/BaseNode";
import { generateNextflowScript, generateNextflowScriptWithNames } from "../generators/core/generateNextflowScript";
import type { WorkflowProblem } from "../pages/workflow/workflowCheck";
import { catalogComponentsOf } from "../project/projectComponents";
import { type ImportedSource, preserveSource } from "../project/preservedSource";
import { getApiErrorMessage } from "../utils/errors";
import { VIEW_ONLY_KEYS } from "../groups/folding";
import { type BioflowResult, nodeByName, nodesOfSteps } from "./bioflow";
import { analysisKeyText, DEMO_NOT_RECORDED, sha256Hex } from "./demoAnalysis";
import { type LineOwners, lineOwners } from "./scriptLines";

export interface LintProblem {
  level: "error" | "warning";
  file: string;
  line: number;
  column: number;
  message: string;
}

export interface LintResult {
  tool: { name: string; image: string };
  files: string[];
  problems: LintProblem[];
}

/** One tool's part: its result, or why there is none. */
export type AnalysisPart<T> =
  | { status: "done"; result: T }
  | { status: "unavailable"; reason: string }
  | { status: "failed"; reason: string };

export interface AnalysisResponse {
  lint: AnalysisPart<LintResult>;
  bioflow: AnalysisPart<BioflowResult>;
}

export interface WorkflowAnalysis extends AnalysisResponse {
  /** The script that was analysed, and which node wrote each of its lines. */
  script: string;
  owners: LineOwners;
  /** The name each node has in the generated script (its process, call or channel), by node id. */
  names: Map<string, string>;
}

const FROM_CANVAS =
  "BioFlow-Insight couldn't read the project's own code, so the structure is that of the script N-WAVE writes from the canvas.";

/**
 * Analyse the workflow's code: the script generated from the canvas or, for an
 * imported project (`importedSource`), the project as written with what was
 * edited, as runs and the export have it. Throws when it can't be sent.
 */
export const analyseWorkflow = async (
  nodes: Node<NodeData>[],
  edges: Edge[],
  workflowName: string,
  workflowId?: string,
  importedSource: ImportedSource | null = null,
): Promise<WorkflowAnalysis> => {
  const { script: generated, names } = generateNextflowScriptWithNames(
    nodes,
    edges,
    workflowName || "workflow",
    "results",
  );
  const written = importedSource
    ? preserveSource(importedSource, nodes, edges, (canvasNodes, canvasEdges) =>
        generateNextflowScript(canvasNodes, canvasEdges, workflowName || "workflow", "results"),
      )
    : null;
  const script = written?.script ?? generated;
  const owners = lineOwners(script, names, nodes);
  if (isDemoMode) {
    // The built-in examples, analysed when the demo was built.
    const recorded = (await import("../demo/analysisResults.json"))
      .default as unknown as Record<string, AnalysisResponse>;
    const found = recorded[await sha256Hex(analysisKeyText(script))];
    const unavailable = {
      status: "unavailable",
      reason: DEMO_NOT_RECORDED,
    } as const;
    return found
      ? { ...found, script, owners, names }
      : { script, owners, names, lint: unavailable, bioflow: unavailable };
  }
  try {
    const { data } = await api.post<AnalysisResponse>(
      "/analysis",
      // The backend reads an imported project's own nf-core components from the saved workflow.
      {
        nextflowScript: script,
        workflowId,
        ...(written ? { files: written.files } : { catalogComponents: catalogComponentsOf(nodes) }),
      },
      { timeout: 10 * 60_000 },
    );
    // BioFlow-Insight can't read every way to write Nextflow: the script N-WAVE writes is plainer.
    if (written && data.bioflow.status === "done" && data.bioflow.result.error && data.bioflow.result.steps.length === 0) {
      const { data: plain } = await api
        .post<{ result: BioflowResult }>(
          "/analysis/bioflow",
          { nextflowScript: generated, workflowId, catalogComponents: catalogComponentsOf(nodes) },
          { timeout: 10 * 60_000 },
        )
        .catch(() => ({ data: null }));
      if (plain && plain.result.steps.length > 0) {
        const result = { ...plain.result, error: null, notes: [FROM_CANVAS, ...plain.result.notes] };
        return { ...data, bioflow: { status: "done", result }, script, owners, names };
      }
    }
    return { ...data, script, owners, names };
  } catch (caught) {
    throw new Error(
      getApiErrorMessage(caught, "The workflow could not be analysed."),
    );
  }
};

const nfCoreFile = /^(modules|subworkflows)\/nf-core\/(.+)\/main\.nf$/;

/**
 * The node a file of the analysed project belongs to: an nf-core component's
 * file → its node; a file with one step's process → that step's node.
 */
const nodeOfFile = (
  nodes: Node<NodeData>[],
  bioflow: BioflowResult | null,
  names: Map<string, string>,
) => {
  const nodeOfStep = bioflow ? nodesOfSteps(bioflow, nodeByName(names)) : new Map<string, string>();
  const nodesIn = new Map<string, Set<string>>();
  for (const step of bioflow?.steps ?? []) {
    const nodeId = nodeOfStep.get(step.id);
    if (step.file && nodeId) nodesIn.set(step.file, (nodesIn.get(step.file) ?? new Set()).add(nodeId));
  }
  return (file: string): string | undefined => {
    const match = nfCoreFile.exec(file);
    const id = match && `nf-core/${match[1] === "subworkflows" ? "subworkflows/" : ""}${match[2]}`;
    const component = id ? nodes.find((node) => node.data.nwaveNfCoreModuleId === id)?.id : undefined;
    const found = nodesIn.get(file);
    return component ?? (found?.size === 1 ? [...found][0] : undefined);
  };
};

/**
 * What the analysis found, as workflow-check problems. They are advisory:
 * shown, never blocking a run (lint is stricter than the Nextflow that runs).
 */
export const analysisProblems = (
  analysis: WorkflowAnalysis,
  nodes: Node<NodeData>[],
): WorkflowProblem[] => {
  const problems: WorkflowProblem[] = [];
  const bioflow = analysis.bioflow.status === "done" ? analysis.bioflow.result : null;
  const nodeOf = nodeOfFile(nodes, bioflow, analysis.names);
  if (analysis.lint.status === "done") {
    for (const found of analysis.lint.result.problems) {
      const nodeId =
        found.file === "main.nf"
          ? analysis.owners.get(found.line)
          : nodeOf(found.file);
      const where =
        found.file === "main.nf"
          ? `line ${found.line}`
          : `${found.file}, line ${found.line}`;
      problems.push({
        id: `lint:${found.file}:${found.line}:${found.column}:${found.message}`,
        level: found.level,
        message: `${found.message} (nextflow lint, ${where})`,
        nodeId,
        advisory: true,
      });
    }
  }
  const lintFoundErrors = problems.some((problem) => problem.level === "error");
  if (analysis.bioflow.status === "done" && analysis.bioflow.result.error) {
    const { error } = analysis.bioflow.result;
    // "Nextflow's parser found an error" says what lint said, without where.
    if (error.code === "ewlsif" && lintFoundErrors) return problems;
    const nodeId =
      error.file && error.file !== "main.nf"
        ? nodeOf(error.file)
        : undefined;
    problems.push({
      id: `bioflow:${error.code}`,
      level: "error",
      message: `${error.message} (BioFlow-Insight${error.file ? `, ${error.file}` : ""})`,
      nodeId,
      advisory: true,
    });
  }
  return problems;
};

/** A node's data without what only the canvas shows (a folded group). */
const codeData = (data: NodeData): NodeData => {
  if (!VIEW_ONLY_KEYS.some((key) => key in data)) return data;
  const copy: Record<string, unknown> = { ...data };
  for (const key of VIEW_ONLY_KEYS) delete copy[key];
  return copy as NodeData;
};

/** What changes the generated code: nodes' types and settings, and the connections (not positions). */
export const codeSignature = (nodes: Node<NodeData>[], edges: Edge[]): string =>
  JSON.stringify([
    nodes.map((node) => [node.id, node.type, codeData(node.data)]),
    edges.map((edge) => [
      edge.source,
      edge.sourceHandle,
      edge.target,
      edge.targetHandle,
    ]),
  ]);

/**
 * What changes the workflow's structure: as codeSignature, without the
 * Parameters nodes' values (which change when a step runs, not which steps
 * there are and where they're called).
 */
export const structureSignature = (nodes: Node<NodeData>[], edges: Edge[]): string =>
  codeSignature(
    nodes.map((node) =>
      node.type === "parameters"
        ? {
            ...node,
            data: {
              ...node.data,
              parameters: Array.isArray(node.data.parameters)
                ? (node.data.parameters as Array<{ name?: unknown; type?: unknown }>).map(({ name, type }) => ({ name, type }))
                : node.data.parameters,
            },
          }
        : node,
    ),
    edges,
  );

