// The check of a workflow before it runs: problems in plain language, each on
// the node it is about where there is one. Errors block the run (it would
// fail, or do nothing); warnings let it run.

import { placementOf } from "../../generators/core/placement";
import { branchChain, branchConditions, exclusiveArms } from "../../branches/branches";
import type { Edge, Node } from "@xyflow/react";
import type { NodeData } from "../../components/nodes/BaseNode";
import { getNodeParameters, validateParameters } from "../../registry/params";
import { getPipelineLaunchIssues } from "../../registry/pipelines/launch";
import { findExtraConnections, inputLabel } from "../../registry/portArity";
import { connectionHints } from "../../registry/portTypes";
import { getSamplesheetMapping, parseSamplesheet } from "../../registry/samplesheet";
import type { ExecutionSettings } from "../../types/execution";
import { getNodeInputFiles, getWorkflowInputFiles, isFileContentMissing } from "../../utils/inputFiles";
import { describeCycle, findCycle } from "../../registry/workflowCycles";
import { contractedEdges, groupOf, groupTitle, loopingSteps } from "../../groups/groups";
import { nestingOf } from "../../groups/nesting";
import { isPlaceholder } from "../../metamodel/placeholder";

/** "note": something to know, no fault; it marks no step and counts as no problem. */
export type ProblemLevel = "error" | "warning" | "note";

export interface WorkflowProblem {
  /** Stable while the problem lasts (a list key). */
  id: string;
  level: ProblemLevel;
  message: string;
  /** The node the problem is about, if any. */
  nodeId?: string;
  /** About the server (Docker, Nextflow), which can be checked again. */
  system?: boolean;
  /** Found by the analysis (nextflow lint, BioFlow-Insight): shown, never blocking a run. */
  advisory?: boolean;
}

/** GET /execute/docker-status */
export interface DockerStatus {
  dockerAvailable: boolean;
  error?: string;
  details?: string;
}

/** GET /execute/nextflow-status */
export interface NextflowStatus {
  nextflowAvailable: boolean;
  dockerNextflowAvailable: boolean;
  error?: string;
}

/** GET /execute/limits */
export interface ServerLimits {
  maxCpus: number;
  maxMemory: string;
  maxMemoryBytes: number;
}

export interface CheckContext {
  /** Install ids of nf-core components the canvas uses but lacks. */
  missingNfCoreComponents: string[];
  settings: ExecutionSettings;
  /** Null while unknown (or in the demo, which doesn't run workflows). */
  docker: DockerStatus | null;
  nextflow: NextflowStatus | null;
  limits: ServerLimits | null;
}

/** Nodes that only document the workflow. */
const PASSIVE_TYPES = new Set(["note"]);

const labelOf = (node: Node<NodeData>): string =>
  String(node.data.label || node.type || "This node");

const MEMORY_UNITS: Record<string, number> = {
  B: 1,
  KB: 1024,
  MB: 1024 ** 2,
  GB: 1024 ** 3,
  TB: 1024 ** 4,
};

/** Bytes of a Nextflow memory value such as "4.GB" or "512 MB", or null. */
export const memoryBytes = (value: string): number | null => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*\.?\s*([KMGT]?B)\s*$/i.exec(value);
  if (!match) return null;
  return Number(match[1]) * MEMORY_UNITS[match[2].toUpperCase()];
};

/**
 * Which inputs a node can't do without: all of a channel operator's, else
 * the first (the generator skips a node without it; nf-core modules pass
 * their other inputs empty).
 */
const requiredInputs = (node: Node<NodeData>): string[] => {
  const inputs = (Array.isArray(node.data.inputs) ? node.data.inputs : [])
    .map((port) => port?.name)
    .filter((name): name is string => typeof name === "string" && name !== "");
  if (node.type === "channelOperator") return inputs;
  // An nf-core step the code calls without its first files on purpose (an index built
  // from references only, `BBMAP_BBSPLIT([[:], []], …)`): the run passes it empty.
  if (node.data.nfcoreWithoutPrimary === true) return [];
  return inputs.slice(0, 1);
};

const checkNodes = (
  nodes: Node<NodeData>[],
  edges: Edge[],
  context: CheckContext,
): WorkflowProblem[] => {
  const problems: WorkflowProblem[] = [];
  const add = (node: Node<NodeData>, key: string, level: ProblemLevel, message: string) =>
    problems.push({ id: `${node.id}:${key}`, level, message, nodeId: node.id });
  const uploadedFiles = nodes
    .filter((node) => node.type === "fileInput")
    .flatMap((node) => getNodeInputFiles(node))
    .map((file) => file.name);
  const missing = new Set(context.missingNfCoreComponents);
  // Code kept as written (an if block N-WAVE can't draw, say): the steps it calls run from there.
  const keptCode = nodes
    .filter((node) => node.type === "channelOperator")
    .map((node) => String(node.data.channelOperatorCode ?? ""))
    .join("\n");
  const calledInCode = (node: Node<NodeData>): boolean => {
    if (node.data.definitionOnly !== true) return false;
    const name = String(node.data.label ?? "").replace(/[^A-Za-z0-9_]/g, "");
    return name !== "" && new RegExp(`(?<![\\w.])${name}\\s*\\(|\\|\\s*${name}\\b`).test(keptCode);
  };

  for (const node of nodes) {
    if (PASSIVE_TYPES.has(node.type ?? "")) continue;
    const incoming = edges.filter((edge) => edge.target === node.id);
    const outgoing = edges.filter((edge) => edge.source === node.id);
    const connected = incoming.length > 0 || outgoing.length > 0;
    const label = labelOf(node);

    const moduleId = node.data.nwaveNfCoreModuleId;
    if (typeof moduleId === "string" && missing.has(moduleId)) {
      add(node, "nfcore", "error", `${moduleId} isn't installed, so this node can't run. Install it at the top of the workflow check.`);
      continue;
    }

    // Parameters are used by name in scripts, without connections; a
    // pipeline runs on its own (it checks its inputs below); a branch
    // (if/else) chooses its arms' steps, which hold its connections.
    if (node.type === "branch") {
      const conditions = branchConditions(node);
      const switchOn = typeof node.data.switchParameter === "string" ? node.data.switchParameter : null;
      if (switchOn !== null && !switchOn) {
        add(node, "branch-condition", "error", `“${label}” has no parameter to switch on: choose one in its settings.`);
      } else if (switchOn !== null && (conditions.length === 0 || ((node.data.switchValues as unknown[]) ?? []).some((value) => !String(value ?? "").trim()))) {
        add(node, "branch-condition", "error", `“${label}” has a case without a value: give each case one, or remove it.`);
      } else if (conditions.length === 0 || conditions.some((condition) => !condition)) {
        add(node, "branch-condition", "error", `“${label}” has an arm without a condition: write one (params.x == 'y'), or remove the arm.`);
      } else if (!nodes.some((other) => (other.data.branch as { id?: unknown } | undefined)?.id === node.id)) {
        add(node, "branch-steps", "warning", `“${label}” has no steps in its arms, so it chooses nothing. Draw lines from its exits to the steps.`);
      }
      continue;
    }
    // Code placed outside the workflow block (a function, `params.x = …`) is part of the script as it is.
    const placed = node.type === "channelOperator" && placementOf(node.data) !== null;
    // Channel code or a step that reads no channel runs as written (a check, a log message,
    // a subworkflow taking values only): nothing to connect.
    const standalone = (node.type === "channelOperator" || node.type === "process") && (node.data.inputs?.length ?? 0) === 0;
    // Called from kept code, with what that code passes: nothing to connect on the canvas.
    if (!connected && calledInCode(node)) continue;
    // A DSL1 step reads channels the code makes outside processes, which aren't drawn (import note).
    if (!connected && node.data.dsl1 === true) continue;
    if (!connected && !placed && !standalone && node.type !== "parameters" && node.type !== "pipeline" && node.type !== "branch") {
      add(node, "unconnected", "warning", `“${label}” isn't connected to anything, so it won't take part in the run.`);
      continue;
    }

    if (node.type === "fileInput") {
      const files = Array.isArray(node.data.files) ? node.data.files : [];
      if (files.length === 0) {
        add(node, "nofile", "error", `Add a file to “${label}”: it has nothing to pass on.`);
      }
      const lost = files
        .filter(isFileContentMissing)
        .map((file) => file.name || file.originalName || "a file");
      if (lost.length > 0) {
        add(node, "lostfile", "error", `Upload ${lost.map((name) => `“${name}”`).join(", ")} again: files over 256 KB aren't kept after a reload.`);
      }
      continue;
    }

    if (node.type === "samplesheet") {
      const text = typeof node.data.samplesheet === "string" ? node.data.samplesheet : "";
      const { issues } = parseSamplesheet(text, getSamplesheetMapping(node.data), uploadedFiles);
      for (const [index, issue] of issues.entries()) {
        add(node, `samplesheet${index}`, issue.level, issue.line ? `Line ${issue.line}: ${issue.message}` : issue.message);
      }
      continue;
    }

    if (node.type === "parameters") {
      const parameters = getNodeParameters(node.data);
      const otherNames = nodes
        .filter((other) => other.type === "parameters" && other.id !== node.id)
        .flatMap((other) => getNodeParameters(other.data))
        .map((parameter) => parameter.name);
      for (const [index, issue] of validateParameters(parameters, otherNames, uploadedFiles).entries()) {
        add(node, `param${index}`, issue.level, issue.message);
      }
      for (const parameter of parameters) {
        if ((parameter.type === "text" || parameter.type === "number") && String(parameter.value ?? "").trim() === "") {
          add(node, `empty:${parameter.name}`, "warning", `params.${parameter.name} has no value.`);
        }
      }
      continue;
    }

    if (node.type === "pipeline") continue;

    const unconnected = (node.data.dsl1 === true ? [] : requiredInputs(node)).filter(
      (port) => !incoming.some((edge) => edge.targetHandle === port),
    );
    if (unconnected.length > 0) {
      add(node, "input", "error", `Connect something to the ${unconnected.map((port) => `“${port}”`).join(" and ")} input of “${label}”: it can't run without ${unconnected.length > 1 ? "them" : "it"}.`);
    }
  }
  return problems;
};

const checkWorkflowWide = (
  nodes: Node<NodeData>[],
  edges: Edge[],
): WorkflowProblem[] => {
  const problems: WorkflowProblem[] = [];
  if (nodes.every((node) => PASSIVE_TYPES.has(node.type ?? ""))) {
    problems.push({ id: "empty", level: "error", message: "The workflow is empty: add nodes with the + button." });
  }
  const pipeline = nodes.find((node) => node.type === "pipeline");
  for (const [index, message] of getPipelineLaunchIssues(nodes, edges).entries()) {
    problems.push({ id: `pipeline${index}`, level: "error", message, nodeId: pipeline?.id });
  }
  // A loop can't be generated (channels flow one way).
  const cycle = findCycle(edges);
  if (cycle) {
    problems.push({
      id: "cycle",
      level: "error",
      message: `The workflow has a loop: ${describeCycle(cycle, nodes)}. A step's output can't come back to its own input; remove one of these connections.`,
      nodeId: cycle[0],
    });
  } else {
    // A group (#221) whose data leaves it and comes back: its subworkflow can't be written.
    const groupCycle = findCycle(contractedEdges(nodes, edges));
    const group = groupCycle?.find((id) => id.startsWith("group:"))?.slice("group:".length);
    if (group) {
      // Through a branch (if/else): the steps after it, which can't be in the group.
      const byId = new Map(nodes.map((node) => [node.id, node]));
      const throughBranch = groupCycle?.some((id) => {
        const node = byId.get(id);
        return node !== undefined && (node.type === "branch" || branchChain(node, nodes).length > 0);
      });
      const looping = throughBranch ? loopingSteps(nodes, edges, group) : [];
      problems.push({
        id: `group-cycle:${group}`,
        level: "error",
        message:
          looping.length > 0
            ? `Data leaves the group “${groupTitle(group)}” and comes back into it through a branch (if/else) or a step outside. Take the steps after it out of the group.`
            : `Data leaves the group “${groupTitle(group)}” and comes back into it through a step outside. Add that step to the group, or take steps out of it.`,
        nodeId: looping[0] ?? nodes.find((node) => groupOf(node) === group)?.id,
      });
    } else {
      // Through a branch (if/else): the group is called before the branch's block, which sets what it reads.
      for (const name of nestingOf(nodes).groups) {
        const looping = loopingSteps(nodes, edges, name);
        if (looping.length === 0) continue;
        problems.push({
          id: `group-cycle:${name}`,
          level: "error",
          message: `Data leaves the group “${groupTitle(name)}” and comes back into it through a branch (if/else) or a step outside. Take the steps after it out of the group.`,
          nodeId: looping[0],
        });
      }
    }
  }

  // A step from a DAW model that has no implementation yet: it would only fail.
  for (const node of nodes) {
    if (!isPlaceholder(node)) continue;
    problems.push({
      id: `placeholder:${node.id}`,
      level: "error",
      message: `“${String(node.data.label || node.type)}” has no implementation yet. Write its script in its Code tab, or replace it with a node from the library.`,
      nodeId: node.id,
    });
  }

  // Several connections into a one-connection input (saved before the rule):
  // the run would use them all, which the step doesn't expect.
  for (const { node, handle, count } of findExtraConnections(nodes, edges)) {
    const label = String(node.data.label || node.type);
    problems.push({
      id: `extra:${node.id}:${handle}`,
      level: "error",
      message: `“${label}” takes one connection on “${inputLabel(node, handle)}” but has ${count}. Mix them in a Channel Operator (or join text files into one with Join files) and connect that instead.`,
      nodeId: node.id,
    });
  }
  // Data from one arm of a branch into another of the same branch: that arm doesn't run then.
  for (const edge of edges) {
    const source = nodes.find((node) => node.id === edge.source);
    const target = nodes.find((node) => node.id === edge.target);
    if (!source || !target) continue;
    if (!exclusiveArms(branchChain(source, nodes), branchChain(target, nodes))) continue;
    problems.push({
      id: `arms:${edge.id}`,
      level: "error",
      message: `“${String(target.data.label || target.type)}” reads “${String(source.data.label || source.type)}”, which is in another arm of the same branch: only one of them runs. Connect it to a step after the branch instead.`,
      nodeId: target.id,
    });
  }
  // Ports that don't fit: a warning on the step the connection feeds.
  for (const [edgeId, hint] of Object.entries(connectionHints(nodes, edges))) {
    problems.push({
      id: `fit:${edgeId}`,
      level: "warning",
      message: `${hint.message} ${hint.fix}`,
      nodeId: edges.find((edge) => edge.id === edgeId)?.target,
    });
  }
  // Imported .nf processes: runs use the imported script, not the canvas.
  const imported = nodes.filter((node) => node.data.importedProcess === true);
  if (imported.length > 0) {
    problems.push({
      id: "imported",
      level: "warning",
      message: `${imported.map(labelOf).map((label) => `“${label}”`).join(", ")} ${imported.length === 1 ? "comes" : "come"} from the imported .nf file. Runs and exports use that file as it is, so changes on the canvas don't apply until these steps are removed.`,
      nodeId: imported[0].id,
    });
  }
  try {
    getWorkflowInputFiles(nodes);
  } catch (error) {
    problems.push({ id: "inputfiles", level: "error", message: error instanceof Error ? error.message : String(error) });
  }
  return problems;
};

const checkServer = (nodes: Node<NodeData>[], context: CheckContext): WorkflowProblem[] => {
  const problems: WorkflowProblem[] = [];
  const { docker, nextflow, limits, settings } = context;
  if (nextflow && !nextflow.nextflowAvailable && !nextflow.dockerNextflowAvailable) {
    problems.push({
      id: "nextflow",
      level: "error",
      system: true,
      message: "Nextflow isn't available on the server: install Nextflow, or start Docker so N-WAVE can use Nextflow's container.",
    });
  }
  const needsDocker =
    settings.container?.enabled ||
    nodes.some((node) => node.type === "pipeline" || typeof node.data.nwaveNfCoreModuleId === "string");
  if (docker && !docker.dockerAvailable && needsDocker) {
    problems.push({
      id: "docker",
      level: "error",
      system: true,
      message: `This workflow runs its steps in Docker, which isn't available (${docker.error ?? "unknown reason"}). Start Docker, then check again.`,
    });
  }
  if (limits) {
    const cpus = settings.resources?.maxCpus;
    if (typeof cpus === "number" && cpus > limits.maxCpus) {
      problems.push({
        id: "cpus",
        level: "warning",
        message: `The run asks for ${cpus} CPU cores, but this server allows ${limits.maxCpus}: it will get ${limits.maxCpus}.`,
      });
    }
    const memory = memoryBytes(settings.resources?.maxMemory ?? "");
    if (memory !== null && memory > limits.maxMemoryBytes) {
      problems.push({
        id: "memory",
        level: "warning",
        message: `The run asks for ${settings.resources.maxMemory} of memory, but this server allows ${limits.maxMemory}: it will get ${limits.maxMemory}.`,
      });
    }
  }
  return problems;
};

/** Everything that stops the workflow from running well, errors first. */
export const checkWorkflow = (
  nodes: Node<NodeData>[],
  edges: Edge[],
  context: CheckContext,
): WorkflowProblem[] => {
  const problems = [
    ...checkWorkflowWide(nodes, edges),
    ...checkNodes(nodes, edges, context),
    ...checkServer(nodes, context),
  ];
  return [
    ...problems.filter((problem) => problem.level === "error"),
    ...problems.filter((problem) => problem.level === "warning"),
  ];
};

/**
 * The check's problems without "isn't connected" for a step that code calls or
 * reads: the canvas draws that connection dashed (`code:from->to` problems), and
 * the step takes part in the run.
 */
export const connectedInCode = (problems: WorkflowProblem[], canvasProblems: WorkflowProblem[]): WorkflowProblem[] => {
  const inCode = new Set(
    canvasProblems.flatMap((problem) => (problem.id.startsWith("code:") ? problem.id.slice("code:".length).split("->") : [])),
  );
  return inCode.size === 0 ? problems : problems.filter((problem) => !(problem.nodeId && inCode.has(problem.nodeId) && problem.id === `${problem.nodeId}:unconnected`));
};
