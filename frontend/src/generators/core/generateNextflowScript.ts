import type { Node, Edge } from "@xyflow/react";
import type { FileObject, NodeData } from "../../components/nodes/BaseNode";
import { sortIncomingEdges } from "../../utils/workflowConnections";
import { getNodeDefinitionForNode } from "../../registry/nodeDefinitions";
import { helperFunctionsFor } from "./helpers";
import { CODE_PLACEMENTS, type CodePlacement, placementOf } from "./placement";
import { closingBracket, closureParameterNames, maskSource, readIncludeItem, topLevelItems } from "../../workflows/import/nextflowSource";
import {
  generateParameterDeclarations,
  getNodeParameters,
  RESERVED_PARAM_NAMES,
  singleQuoted,
  type WorkflowParameter,
} from "../../registry/params";
import {
  generateSamplesheetChannel,
  getSamplesheetFileName,
  getSamplesheetMapping,
} from "../../registry/samplesheet";
import { edgesIntoPort } from "../../registry/portArity";
import { buildMixedChannelExpression } from "./mixChannels";
import { describeCycle, findCycle } from "../../registry/workflowCycles";
import { inputParamName, isFileInputStatus, lowerSnake, processNamesFor, uniqueName } from "./naming";
import { formatLayoutComment } from "./layoutComment";
import { groupColorsOf } from "../../groups/groupColors";
import { type Container, type Nesting, nestingOf } from "../../groups/nesting";
import {
  type BranchMembership,
  armLabel,
  branchChain,
  branchesOf,
  edgeWhenAfter,
  edgeWhenChain,
  innermostFirst,
  isBranchNode,
} from "../../branches/branches";
import { summarizeChannelCode } from "../../registry/channelOperatorSummary";
import { withGroupSelectors } from "../../groups/inlineGroups";
import type { ItemShape } from "../../registry/nodeGeneration";

// Writes a workflow on the canvas as a Nextflow script, the way a person
// would write it: each step a process (or an nf-core module) named after its
// label, called in the order the steps depend on each other, its outputs
// read as `STEP.out.<name>`. Input nodes become channels at the top of the
// workflow. The last line records where each node sits on the canvas, so
// importing the script gives the same canvas back (see layoutComment.ts).
//
// Each node type writes its own code (its definition's generateNextflow);
// this file names things, orders the steps and tidies the result.

/** The first line of every script N-WAVE writes (the backend looks for it). */
export const GENERATED_HEADER = "// Written by N-WAVE: https://github.com/HCIstudio/N-WAVE";

/** Node types that are steps in the workflow (called, in dependency order). */
const STEP_TYPES = new Set(["operator", "filter", "process", "channelOperator", "outputDisplay"]);

/** Nodes whose output is plain files (never `[meta, files]` tuples). */
const FILE_OUTPUT_TYPES = new Set(["fileInput", "operator", "filter"]);

export interface GenerateOptions {
  /** Write the layout comment (default true). */
  layout?: boolean;
}

/**
 * Generates a Nextflow script from the current workflow nodes.
 *
 * @param nodes An array of nodes from the React Flow instance.
 * @param edges An array of edges from the React Flow instance.
 * @param workflowName The name of the workflow.
 * @param outputDirectory The output directory for the workflow.
 * @param outputNamingPattern The output naming pattern for the workflow.
 * @returns A string containing the generated Nextflow script.
 */
export const generateNextflowScript = (
  nodes: Node<NodeData>[],
  edges: Edge[],
  workflowName: string,
  outputDirectory: string,
  outputNamingPattern = "{workflow_name}",
  options: GenerateOptions = {},
): string => generateNextflowScriptWithNames(nodes, edges, workflowName, outputDirectory, outputNamingPattern, options).script;

/**
 * The script, with the name each node has in it (`names`): its process or
 * call name, or the channel it defines. The analysis maps what it finds in
 * the script back to nodes with these.
 */
export const generateNextflowScriptWithNames = (
  nodes: Node<NodeData>[],
  edges: Edge[],
  workflowName: string,
  outputDirectory: string,
  outputNamingPattern = "{workflow_name}",
  options: GenerateOptions = {},
): { script: string; names: Map<string, string> } => {
  // A loop has no order to write its channels in (the workflow check and the
  // canvas say so first; downloads and exports show this message).
  const cycle = findCycle(edges);
  if (cycle) {
    throw new Error(
      `The workflow has a loop (${describeCycle(cycle, nodes)}), so its Nextflow script can't be written. Remove one of these connections.`
    );
  }

  // Only a naming pattern that asks for it puts the date in names. {timestamp}
  // is a Nextflow expression (outputs.ts), resolved per run, not here.
  const dateStr = outputNamingPattern.includes("{date}")
    ? new Date().toISOString().split("T")[0]
    : "";

  const processNames = processNamesFor(nodes);
  // Branches (if / else if / else): each arm's nodes inside its block; a
  // branch in an arm nests. `chainOf`: the branches a node is in, innermost first.
  const branches = branchesOf(nodes);
  const chainOf = new Map<string, BranchMembership[]>(nodes.map((node) => [node.id, branchChain(node, nodes)]));
  // Groups of steps (#221): each a named workflow, called where its first step would be: in the
  // workflow, in an arm of a branch or in another group, as the nodes' groups and branches nest.
  const nesting = nestingOf(nodes);
  /** Each group's nodes, those of the groups in it included. */
  const groups = new Map<string, Node<NodeData>[]>(nesting.groups.map((group) => [group, []]));
  for (const node of nodes) for (const group of nesting.paths.get(node.id) ?? []) groups.get(group)?.push(node);
  for (const [group, members] of groups) if (members.length === 0) groups.delete(group);
  const processNameSet = new Set(processNames.values());
  /** Each group's workflow name: its own, unless a step already has it. */
  const groupWorkflowNames = new Map<string, string>();
  for (const group of groups.keys()) {
    let name = group;
    while (processNameSet.has(name) || [...groupWorkflowNames.values()].includes(name)) name = `${name}_WF`;
    groupWorkflowNames.set(group, name);
  }
  const order =
    groups.size === 0 && branches.size === 0
      ? stepOrder(nodes, edges, processNames)
      : nestedOrder(nodes, edges, processNames, nesting, branches);
  // Lower-case names for channels: unique, apart from the processes' upper-case ones.
  const takenChannels = new Set<string>();

  // Convert outputDirectory to use forward slashes for Nextflow compatibility
  const nfOutputDirectory = outputDirectory.replace(/\\/g, "/");

  let paramsScript = `params.outdir = ${singleQuoted(nfOutputDirectory)}\n`;
  let inputScript = "";
  const channelNameMap = new Map<string, string>();

  // Input nodes read from the input directory; declare it once.
  let inputDirDeclared = false;
  const declareInputDir = () => {
    if (inputDirDeclared) return;
    inputDirDeclared = true;
    paramsScript += `params.inputdir = 'inputs'\n`;
  };

  // `name = value` lines for the exported config's params { } block.
  const paramConfigLines: string[] = [];

  // Parameters keep their names (`params.fasta`, `ch_fasta`): other inputs
  // are named around them.
  for (const node of nodes) {
    if (node.type !== "parameters") continue;
    for (const parameter of getNodeParameters(node.data)) {
      if (parameter.type === "file") takenChannels.add(`ch_${lowerSnake(parameter.name)}`);
    }
  }
  takenChannels.delete("ch_");
  /** The name each node has in the layout line: what the code calls it. */
  const layoutNames = new Map(processNames);

  // Input nodes: params at the top, channels at the start of the workflow.
  let branchCount = 0;
  // Parameters that are declared already: N-WAVE's own and the Parameters nodes'.
  const takenParams = new Set([
    ...RESERVED_PARAM_NAMES,
    ...order.filter((node) => node.type === "parameters").flatMap((node) => getNodeParameters(node.data).map((parameter) => parameter.name)),
  ]);
  for (const node of order) {
    if (node.type === "branch") {
      branchCount += 1;
      layoutNames.set(node.id, `branch_${branchCount}`);
    } else if (node.type === "parameters") {
      const parameters = getNodeParameters(node.data);
      const channelNameFor = (parameter: WorkflowParameter) => `ch_${lowerSnake(parameter.name) || "param"}`;
      layoutNames.set(node.id, uniqueName("params", takenChannels));
      const declarations = generateParameterDeclarations(parameters, channelNameFor);
      for (const parameter of parameters.filter((entry) => entry.type === "file")) {
        channelNameMap.set(`${node.id}.${parameter.name}`, channelNameFor(parameter));
      }
      if (declarations.channels) declareInputDir();
      paramsScript += declarations.script;
      paramConfigLines.push(...declarations.config);
      if (declarations.channels) inputScript += `${declarations.channels}\n`;
    } else if (node.type === "samplesheet") {
      const base = lowerSnake(String(node.data.label || "")) || "samplesheet";
      const channelName = uniqueName(`ch_${base}`, takenChannels);
      layoutNames.set(node.id, channelName);
      channelNameMap.set(`${node.id}.samples`, channelName);
      channelNameMap.set(`${node.id}.out`, channelName);

      declareInputDir();
      const { params, channel } = generateSamplesheetChannel({
        channelName,
        paramName: inputParamName(channelName, takenParams),
        fileName: getSamplesheetFileName(node.data),
        mapping: getSamplesheetMapping(node.data),
      });
      paramsScript += params;
      inputScript += `${channel}\n`;
    } else if (node.type === "fileInput") {
      // "File Input" (the default label) reads `params.files` into `ch_files`.
      const label = String(node.data.label || "");
      const base = isFileInputStatus(label) ? "files" : lowerSnake(label) || "files";
      const channelName = uniqueName(`ch_${base}`, takenChannels);
      layoutNames.set(node.id, channelName);
      const param = `params.${inputParamName(channelName, takenParams)}`;
      channelNameMap.set(`${node.id}.ch_files_out`, channelName);
      channelNameMap.set(`${node.id}.out`, channelName);

      const filenames = (node.data.files || []).map(
        (file: FileObject) => file.name || file.originalName || "unknown_file"
      );
      declareInputDir();
      paramsScript += `${param} = [${filenames.map(singleQuoted).join(", ")}]\n`;
      inputScript +=
        filenames.length > 0
          ? `${channelName} = channel.fromList(${param})\n    .map { name -> file("\${params.inputdir}/\${name}", checkIfExists: true) }\n\n`
          : `${channelName} = channel.empty()\n\n`;
    } else if (node.type === "channelOperator") {
      // Channels named after the node: `ch_<label>` (`ch_<label>_<output>` for
      // several), or as an imported script named them.
      const base = `ch_${lowerSnake(String(node.data.label || "")) || "channels"}`;
      const outputs = node.data.outputs ?? [];
      const kept = (node.data.channelNames ?? {}) as Record<string, string>;
      for (const [index, output] of outputs.entries()) {
        const wanted = kept[output.name];
        // The script's own name when it's free (uniqueName then keeps it as is).
        const keep = Boolean(wanted) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(wanted) && !takenChannels.has(wanted);
        const channelName = uniqueName(
          keep ? wanted : outputs.length === 1 ? base : `${base}_${lowerSnake(output.name) || "out"}`,
          takenChannels,
        );
        channelNameMap.set(`${node.id}.${output.name}`, channelName);
        if (index === 0) layoutNames.set(node.id, channelName);
      }
      // Code without outputs (`ch.view()`) is named after its label in the layout line.
      if (outputs.length === 0 && !placementOf(node.data)) layoutNames.set(node.id, uniqueName(lowerSnake(String(node.data.label || "")) || "channels", takenChannels));
    } else if (node.type === "operator" || node.type === "filter") {
      // Filter, Map and Merge have one output: STEP.out.
      const reference = `${processNames.get(node.id)}.out`;
      for (const output of node.data.outputs ?? []) channelNameMap.set(`${node.id}.${output.name}`, reference);
      channelNameMap.set(`${node.id}.out`, reference);
    } else {
      // A step's outputs: named here, read as STEP.out.<name> once it's called.
      for (const output of node.data.outputs ?? []) {
        const channelName = `${node.id.replace(/[\s-]+/g, "_")}_${output.name}`;
        channelNameMap.set(`${node.id}.${output.name}`, channelName);
      }
      const firstOutputName = node.data.outputs?.[0]?.name;
      if (firstOutputName) {
        const fallbackChannelName = `${node.id.replace(/[\s-]+/g, "_")}_${firstOutputName}`;
        channelNameMap.set(`${node.id}.out`, fallbackChannelName);
        channelNameMap.set(`${node.id}_out`, fallbackChannelName);
        channelNameMap.set(`${node.id}.output`, fallbackChannelName);
      }
    }
  }

  // A channel is set in one workflow: the entry workflow ("") or a group's. Code in another reads it
  // by its name there: a take of the group, for a channel from outside it; `GROUP.out.<emit>`, for
  // one from a group inside (through each group between).
  const scopes = new Map<string, GroupScope>();
  for (const group of groups.keys()) {
    scopes.set(group, {
      group,
      workflow: groupWorkflowNames.get(group) ?? group,
      takes: [],
      emits: [],
      takeNames: new Set(),
      emitNames: new Set(),
      statements: [],
      opened: false,
      calledAs: 0,
    });
  }
  /** The workflow a node is written in. */
  const workflowOf = (id: string): string => {
    const group = (nesting.chains.get(id) ?? []).filter((container) => container.kind === "group").at(-1);
    return group?.kind === "group" ? group.name : "";
  };
  /** The workflow each group is called in. */
  const callerOf = new Map<string, string>();
  for (const [group, members] of groups) {
    const chain = nesting.chains.get(members[0].id) ?? [];
    const outer = chain.slice(0, chain.findIndex((container) => container.kind === "group" && container.name === group)).filter((container) => container.kind === "group").at(-1);
    callerOf.set(group, outer?.kind === "group" ? outer.name : "");
  }
  /** Whether workflow `inner` is `outer` or inside it. */
  const within = (inner: string, outer: string): boolean => {
    let current = inner;
    for (let steps = 0; steps <= groups.size; steps += 1) {
      if (current === outer) return true;
      if (current === "") return false;
      current = callerOf.get(current) ?? "";
    }
    return false;
  };
  /** The group called in `outer` that `inner` is in (or is). */
  const childToward = (outer: string, inner: string): string => {
    let current = inner;
    for (let steps = 0; steps <= groups.size; steps += 1) {
      const caller = callerOf.get(current) ?? "";
      if (caller === outer) return current;
      current = caller;
    }
    return inner;
  };
  /** The workflow each channel is set in, and the step and output it comes from (for names). */
  const ownerOf = new Map<string, string>();
  const origin = new Map<string, ChannelOrigin>();
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  for (const [key, value] of channelNameMap) {
    if (ownerOf.has(value)) continue;
    let id: string | null = null;
    for (let at = key.indexOf("."); at !== -1; at = key.indexOf(".", at + 1)) if (nodeById.has(key.slice(0, at))) id = key.slice(0, at);
    if (!id && key.endsWith("_out") && nodeById.has(key.slice(0, -4))) id = key.slice(0, -4);
    if (!id) continue;
    ownerOf.set(value, workflowOf(id));
    origin.set(value, { ...originOf(processNames.get(id), key.slice(id.length + 1)), named: nodeById.get(id)?.type !== "process" });
  }
  /** Ports that leave a group from more than one step: its emits say which step (`star_index_index`). */
  const portSteps = new Map<string, Map<string, Set<string>>>();
  /** The node (or branch) that makes each channel, and its key in that node's emit names (#emitNames). */
  const makerOf = new Map<string, { node: string; key: string }>();
  const makerFor = (raw: string): { node: string; key: string } | undefined => {
    const known = makerOf.get(raw);
    if (known) return known;
    for (const [key, name] of channelNameMap) {
      const node = key.slice(0, key.lastIndexOf("."));
      if (name === raw && nodeById.has(node)) return { node, key: key.slice(key.lastIndexOf(".") + 1) };
    }
    return undefined;
  };
  const emitOf = (group: string, raw: string, from: ChannelOrigin | undefined = origin.get(raw)): string => {
    const scope = scopes.get(group) as GroupScope;
    const known = scope.emits.find((emit) => emit.raw === raw);
    if (known) return known.name;
    const step = from?.step || "out";
    const port = from?.port ?? "";
    const steps = portSteps.get(group)?.get(port);
    const shared = steps !== undefined && [...steps].some((other) => other !== step);
    // The name the pipeline's workflow gave it (an import); else a channel the code names keeps its
    // name, without `ch_`; else after its step and output.
    const maker = makerFor(raw);
    const hinted = maker ? ((nodeById.get(maker.node)?.data.emitNames as Record<string, Record<string, string>> | undefined)?.[group]?.[maker.key]) : undefined;
    const own = (from?.named || origin.get(raw)?.named) && /^[A-Za-z_]\w*$/.test(raw) ? lowerSnake(raw.replace(/^ch_/, "")) : "";
    const wanted = hinted && /^[A-Za-z_]\w*$/.test(hinted) && !scope.emitNames.has(hinted) ? hinted : own || (!port ? step : shared ? `${step}_${port}` : port);
    const name = uniqueName(wanted, scope.emitNames);
    scope.emits.push({ name, raw });
    return name;
  };
  const takeOf = (group: string, raw: string, from: ChannelOrigin | undefined = origin.get(raw)): string => {
    const scope = scopes.get(group) as GroupScope;
    const known = scope.takes.find((take) => take.raw === raw);
    if (known) return known.name;
    // A channel the code names (`ch_reads`, `ids`) keeps its name; a step's output is named after it.
    const base =
      /^ch_[A-Za-z0-9_]+$/.test(raw) || (origin.get(raw)?.named && /^[A-Za-z_]\w*$/.test(raw))
        ? raw
        : `ch_${from?.step || "input"}${from?.port ? `_${from.port}` : ""}`;
    const name = uniqueName(base, scope.takeNames);
    scope.takes.push({ name, raw });
    return name;
  };
  /** A channel as code in workflow `scope` reads it. */
  const nameIn = (scope: string, raw: string): string => {
    const owner = ownerOf.get(raw) ?? "";
    if (owner === scope) return raw;
    if (within(owner, scope)) {
      const child = childToward(scope, owner);
      return `${(scopes.get(child) as GroupScope).workflow}.out.${emitOf(child, raw)}`;
    }
    return scope === "" ? raw : takeOf(scope, raw);
  };
  /** A group's workflow and those it is called in, outermost first: `NFCORE_X:X:ALIGN`. */
  const workflowPath = (scope: string): string => {
    const names: string[] = [];
    for (let current = scope, steps = 0; current !== "" && steps <= groups.size; current = callerOf.get(current) ?? "", steps += 1) {
      names.unshift((scopes.get(current) as GroupScope).workflow);
    }
    return names.join(":");
  };
  const scopedChannels = new Map<string, ScopedChannels>();
  /** The channels as code in a workflow reads them. */
  const channelsIn = (scope: string): ScopedChannels => {
    let channels = scopedChannels.get(scope);
    if (!channels) {
      channels = new ScopedChannels(channelNameMap, (raw) => nameIn(scope, raw));
      scopedChannels.set(scope, channels);
    }
    return channels;
  };

  // Data leaving a branch: the steps after it read one channel per input that
  // the arms set (`ch_aligned = channel.empty()`, then `ch_aligned =
  // ALIGN_STAR.out` in its arm). A connection that holds only in an arm (a
  // channel from outside it passes on) is set there too. Nested: the outer
  // branch's arm sets its channel from the inner branch's.
  interface BranchVariable {
    name: string;
    /** Per arm: the channels it is set from. */
    arms: Map<string, string[]>;
    /** The same, as the branch's workflow names them. */
    named: Map<string, string[]>;
  }
  const branchVariables = new Map<string, Map<string, BranchVariable>>();
  const variableNames = new Set<string>();
  /** Each connection that leaves branches: the channel its target reads. */
  const edgeChannel = new Map<string, string>();
  /** And the channels it goes through on the way: the step's own, then each branch's, innermost first. */
  const edgeHops = new Map<string, string[]>();
  const variableFor = (branchId: string, input: string, port: string, named: unknown): BranchVariable => {
    const byInput = branchVariables.get(branchId) ?? new Map<string, BranchVariable>();
    branchVariables.set(branchId, byInput);
    const known = byInput.get(input);
    if (known) return known;
    // The script's own name for it (`ch_bam`), else one after the input it feeds.
    const wanted = typeof named === "string" && /^[A-Za-z_]\w*$/.test(named) ? named : `ch_${lowerSnake(port) || "branch"}`;
    // The name an arm's own channel has, set again by the other arms (`ch_x = channel.empty()`,
    // `if (…) { ch_x = … }`): as the script wrote it, when only steps in the branch, in its workflow, make it.
    const makers = [...channelNameMap].filter(([, name]) => name === wanted).map(([key]) => key.slice(0, key.lastIndexOf(".")));
    const reusable =
      typeof named === "string" &&
      makers.length > 0 &&
      !variableNames.has(wanted) &&
      makers.every((id) => (chainOf.get(id) ?? []).some((membership) => membership.id === branchId) && workflowOf(id) === workflowOf(branchId));
    const variable: BranchVariable = { name: reusable ? wanted : uniqueName(wanted, takenChannels), arms: new Map(), named: new Map() };
    variableNames.add(variable.name);
    makerOf.set(variable.name, { node: branchId, key: typeof named === "string" ? named : variable.name });
    byInput.set(input, variable);
    ownerOf.set(variable.name, workflowOf(branchId));
    if (!origin.has(variable.name)) origin.set(variable.name, { step: "", port: lowerSnake(variable.name.replace(/^ch_/, "")) || "out", named: true });
    return variable;
  };
  // In the order of the code (the steps', then the inputs'), so the names are the same each time.
  const orderIndex = new Map(order.map((node, index) => [node.id, index]));
  const sortedEdges = [...sortIncomingEdges(edges)].sort(
    (left, right) =>
      (orderIndex.get(left.source) ?? 0) - (orderIndex.get(right.source) ?? 0) ||
      (orderIndex.get(left.target) ?? 0) - (orderIndex.get(right.target) ?? 0) ||
      String(left.targetHandle).localeCompare(String(right.targetHandle)) ||
      String(left.sourceHandle).localeCompare(String(right.sourceHandle)),
  );
  for (const edge of sortedEdges) {
    // The branches the data leaves (innermost first): the source's, or the arm it holds in, that the target isn't in.
    const own = chainOf.get(edge.source) ?? [];
    // Held in an arm: out of the source's own branches first (those the arm isn't in), then out of the arm's.
    const held = edgeWhenChain(edge, nodes);
    const from = innermostFirst([...own.filter((membership) => !held.some((outer) => outer.id === membership.id)), ...held], nodes);
    const into = new Set((chainOf.get(edge.target) ?? []).map((membership) => membership.id));
    const left = from.filter((membership) => !into.has(membership.id));
    if (left.length === 0) continue;
    const input = `${edge.target}.${edge.targetHandle ?? ""}`;
    // The outermost (the one the target reads) has the script's name for it; those inside, the input's.
    const via = (edge.data as { via?: unknown } | undefined)?.via;
    for (const [index, membership] of [...left.entries()].reverse()) {
      variableFor(membership.id, input, String(edge.targetHandle ?? ""), index === left.length - 1 ? via : undefined);
    }
    let inside = resolveChannelNameForEdge(edge, channelNameMap);
    const hops = inside ? [inside] : [];
    for (const membership of left) {
      const variable = variableFor(membership.id, input, String(edge.targetHandle ?? ""), undefined);
      if (inside) variable.arms.set(membership.arm, [...new Set([...(variable.arms.get(membership.arm) ?? []), inside])]);
      inside = variable.name;
      hops.push(inside);
    }
    if (inside) edgeChannel.set(edge.id, inside);
    edgeHops.set(edge.id, hops);
  }
  // Inputs that read the same channels from each arm read one channel of the branch, not one each
  // (a copy per input would only make the workflow longer). Inner branches first: an outer arm sets
  // its channel from theirs.
  const sameAs = new Map<string, string>();
  const aliasOf = (raw: string): string => {
    let current = raw;
    for (let steps = 0; sameAs.has(current) && steps < 1000; steps += 1) current = sameAs.get(current) as string;
    return current;
  };
  const branchDepth = (id: string) => (chainOf.get(id) ?? []).length;
  // Until nothing changes: an arm can read a channel of a branch it is in, made one later.
  for (let merged = true, rounds = 0; merged && rounds < 100; rounds += 1) {
    merged = false;
    for (const id of [...branchVariables.keys()].sort((left, right) => branchDepth(right) - branchDepth(left))) {
      const byInput = branchVariables.get(id) as Map<string, BranchVariable>;
      const bySignature = new Map<string, BranchVariable>();
      for (const [input, variable] of [...byInput]) {
        for (const [arm, raws] of variable.arms) variable.arms.set(arm, [...new Set(raws.map(aliasOf))]);
        const signature = JSON.stringify([...variable.arms].sort(([left], [right]) => left.localeCompare(right)));
        const first = bySignature.get(signature);
        if (!first) {
          bySignature.set(signature, variable);
          continue;
        }
        sameAs.set(variable.name, first.name);
        byInput.delete(input);
        merged = true;
      }
    }
  }
  for (const [edgeId, name] of edgeChannel) edgeChannel.set(edgeId, aliasOf(name));
  for (const [edgeId, hops] of edgeHops) edgeHops.set(edgeId, hops.map(aliasOf));
  /** A connection's channel: a branch's, when the data leaves one; else as named. */
  const resolveEdge = (edge: Edge, channels: Map<string, string>): string | null => {
    const variable = edgeChannel.get(edge.id);
    if (variable) return channels instanceof ScopedChannels ? channels.name(variable) : variable;
    return resolveChannelNameForEdge(edge, channels);
  };
  // Each group's emits, then its takes, in the order of its connections.
  const membersOf = new Map([...groups].map(([group, members]) => [group, new Set(members.map((member) => member.id))]));
  for (const [group, ids] of membersOf) {
    const steps = new Map<string, Set<string>>();
    for (const edge of edges) {
      if (!ids.has(edge.source) || ids.has(edge.target) || !resolveChannelNameForEdge(edge, channelNameMap)) continue;
      const from = originOf(processNames.get(edge.source), String(edge.sourceHandle ?? ""));
      steps.set(from.port, (steps.get(from.port) ?? new Set()).add(from.step || "out"));
    }
    portSteps.set(group, steps);
  }
  for (const [group, ids] of membersOf) {
    for (const edge of edges) {
      if (!ids.has(edge.source) || ids.has(edge.target)) continue;
      // What leaves the group: the channel of the outermost branch in it the data goes through, else the step's own.
      const raw = [...[...(edgeHops.get(edge.id) ?? [])].reverse(), edgeChannel.get(edge.id), resolveChannelNameForEdge(edge, channelNameMap)].find(
        (candidate): candidate is string => Boolean(candidate) && within(ownerOf.get(candidate as string) ?? "", group),
      );
      if (raw) emitOf(group, raw, originOf(processNames.get(edge.source), String(edge.sourceHandle ?? "")));
    }
  }
  for (const [group, ids] of membersOf) {
    for (const edge of sortIncomingEdges(edges.filter((candidate) => ids.has(candidate.target) && !ids.has(candidate.source)))) {
      const raw = edgeChannel.get(edge.id) ?? resolveChannelNameForEdge(edge, channelNameMap);
      if (!raw || within(ownerOf.get(raw) ?? "", group)) continue;
      takeOf(group, raw, originOf(processNames.get(edge.source), String(edge.sourceHandle ?? "")));
    }
  }

  /** Each branch's arms' statements (a nested branch: a mark where its block goes). */
  const branchStatements = new Map<string, Map<string, string[]>>();
  for (const [id, branch] of branches) branchStatements.set(id, new Map(branch.arms.map((arm) => [arm, []])));
  const branchMark = (id: string) => `@@NWAVE_BRANCH:${id}@@\n`;
  const groupMark = (group: string) => `@@NWAVE_GROUP:${group}@@\n`;

  const processScripts: string[] = [];
  const noteComments: string[] = [];
  const includeStatements: string[] = [];
  const nextflowConfigBlocks: string[] = [];
  /** Each step's statements, in order; Display Output steps go last. */
  const stepStatements: string[] = [];
  /** Where statements in a container go: its group's workflow, its arm, or the workflow. */
  const listOf = (container: Container | null | undefined): string[] => {
    if (!container) return stepStatements;
    if (container.kind === "group") return scopes.get(container.name)?.statements ?? stepStatements;
    return branchStatements.get(container.branch)?.get(container.arm) ?? stepStatements;
  };
  let opened = 0;
  /** Each group a node is in is called where its first node is written. */
  const openGroupsOf = (id: string) => {
    const chain = nesting.chains.get(id) ?? [];
    chain.forEach((container, index) => {
      const scope = container.kind === "group" ? scopes.get(container.name) : undefined;
      if (!scope || scope.opened) return;
      opened += 1;
      scope.opened = true;
      scope.calledAs = opened;
      listOf(chain[index - 1]).push(groupMark(scope.group));
    });
  };
  const outputStatements: string[] = [];
  let outputDisplayCounter = 1;

  /** Steps whose call the script assigned to a variable (put back after naturalize). */
  const assignedCalls = new Map<string, string>();
    /** Code kept as written, by where it goes. */
  const placed = new Map<CodePlacement, string[]>();

  /**
   * A process or workflow imported from a script, written even when the
   * canvas can't call it (code calls it: `ch | FOO`, inside an `if`).
   */
  const keepImportedDefinition = (node: Node<NodeData>, processName: string) => {
    const stored = node.data.customNodeDefinition as { id?: string; source?: string; processName?: string; kind?: string } | undefined;
    if (!stored?.source || !String(stored.id ?? "").startsWith("local-")) return;
    const keyword = stored.kind === "workflow" ? "workflow" : "process";
    processScripts.push(
      stored.processName && stored.processName !== processName
        ? stored.source.replace(new RegExp(`\\b${keyword}\\s+${stored.processName}\\b`), `${keyword} ${processName}`)
        : stored.source,
    );
  };

  for (const node of order) {
    // A branch: its block goes here (in its own arm, when it nests).
    if (node.type === "branch" && branches.has(node.id)) {
      openGroupsOf(node.id);
      listOf(nesting.chains.get(node.id)?.at(-1)).push(branchMark(node.id));
      continue;
    }
    if (!STEP_TYPES.has(String(node.type))) continue;
    // A group is called where its first step would be (its steps come one after another).
    openGroupsOf(node.id);
    const workflow = workflowOf(node.id);
    const channels = channelsIn(workflow);
    const placement = node.type === "channelOperator" ? placementOf(node.data) : null;
    if (placement) {
      layoutNames.set(node.id, uniqueName(CODE_PLACEMENTS[placement].key, takenChannels));
      const code = String(node.data.channelOperatorCode ?? "").replace(/\s+$/, "");
      if (code.trim()) placed.set(placement, [...(placed.get(placement) ?? []), code]);
      continue;
    }
    const processName = processNames.get(node.id) ?? "STEP";
    const incomingEdges = sortIncomingEdges(edges.filter((edge) => edge.target === node.id));
    // Steps that read no channel (`channel.fromPath(…)`, `sayHello()`) run on their own.
    const standalone =
      (node.data.inputs ?? []).length === 0 &&
      (node.type === "channelOperator" || (getNodeDefinitionForNode(node)?.inputs ?? []).length === 0);
    if (incomingEdges.length === 0 && (!standalone || node.data.definitionOnly === true)) {
      keepImportedDefinition(node, processName);
      continue;
    }

    // Every connection into the (first) input, mixed: a one-connection
    // input has a single one, unless the workflow check flags it.
    const firstInput =
      getNodeDefinitionForNode(node)?.inputs?.[0]?.name ?? node.data.inputs?.[0]?.name;
    const firstInputEdges = firstInput ? edgesIntoPort(node, incomingEdges, firstInput) : [];
    const upstreamEdges = firstInputEdges.length > 0 ? firstInputEdges : incomingEdges.slice(0, 1);
    const upstreamNames = upstreamEdges
      .map((edge) => resolveEdge(edge, channels))
      .filter((name): name is string => Boolean(name));
    if (upstreamNames.length === 0 && !standalone) {
      keepImportedDefinition(node, processName);
      continue;
    }
    const upstreamChannelName = buildMixedChannelExpression(upstreamNames);
    const upstreamIsFiles = incomingEdges.every((edge) =>
      FILE_OUTPUT_TYPES.has(String(nodes.find((candidate) => candidate.id === edge.source)?.type)),
    );

    // Output display nodes don't have outputs, so skip this check for them
    let outputChannelName = null;
    // Display Output, channel code like `.view()` and some processes have no outputs.
    if (node.type !== "outputDisplay" && (node.data.outputs ?? []).length > 0) {
      outputChannelName = channels.get(`${node.id}.${node.data.outputs?.[0]?.name}`);
      if (!outputChannelName) {
      keepImportedDefinition(node, processName);
      continue;
    }
    }

    const nodeDefinition = getNodeDefinitionForNode(node);
    const generationResult = nodeDefinition?.generateNextflow?.({
      node,
      processName,
      incomingEdges,
      upstreamChannelName,
      upstreamIsFiles,
      outputChannelName,
      channelNameMap: channels,
      outputDisplayCounter,
      outputNamingPattern,
      workflowName,
      date: dateStr,
      resolveChannelNameForEdge: resolveEdge,
      buildMixedChannelExpression,
      sanitizeVarName,
      channelNameFor: (base: string) => uniqueName(lowerSnake(base) || "ch", takenChannels),
      uniqueChannelName: (name: string) => uniqueName(name, takenChannels),
      shapeOf: (edge: Edge) => itemShape(edge, nodes),
    });

    if (!generationResult) {
      keepImportedDefinition(node, processName);
      continue;
    }

    if (generationResult.processScript.trim()) processScripts.push(generationResult.processScript);
    includeStatements.push(...(generationResult.includeStatements ?? []));
    // In a group, a subworkflow's processes are GROUP:SUB:PROC (OUTER:GROUP:SUB:PROC): its selectors say so.
    const configBlocks = generationResult.nextflowConfigBlocks ?? [];
    const selectorPath = workflowPath(workflow);
    nextflowConfigBlocks.push(...(selectorPath ? configBlocks.map((block) => withGroupSelectors(block, selectorPath)) : configBlocks));

    const statements = [
      ...(generationResult.channelDefinitions ?? []),
      ...generationResult.processInvocations,
    ]
      .filter((statement) => statement.trim() !== "")
      .map((statement) => statement.replace(/\n*$/, "\n"));
    // A channel operator's code is one block, after a blank line, under its
    // label when that says more than its channel's name; so it reads (and
    // imports) as one step.
    if (node.type === "channelOperator" && statements.length > 0) {
      const label = String(node.data.label || "").replace(/\n/g, " ").trim();
      const firstOutput = channels.get(`${node.id}.${node.data.outputs?.[0]?.name}`);
      // Not when it only repeats the node's name (`ch_channels_1`).
      // Nor when the code gives it (`filter`): importing names it so again.
      const fromCode = summarizeChannelCode(String(node.data.channelOperatorCode ?? ""))?.label;
      if (label && label !== firstOutput && label !== layoutNames.get(node.id) && label !== fromCode) statements.unshift(`    // ${label}\n`);
      statements.unshift("\n");
    }
    // `samples_ch = RNASEQ(…)`: the variable the script gave the call's result.
    const assigned = String(node.data.scriptAssigned ?? "");
    if (node.type !== "channelOperator" && /^[A-Za-z_]\w*$/.test(assigned)) assignedCalls.set(processName, assigned);
    // Comments written above a step's call.
    const comments = Array.isArray(node.data.scriptComments) ? (node.data.scriptComments as unknown[]).map(String) : [];
    if (node.type !== "channelOperator" && comments.length > 0 && statements.length > 0) {
      statements.splice(statements.length - 1, 0, `\n${indent(comments.join("\n"))}\n`);
    }
    const container = nesting.chains.get(node.id)?.at(-1);
    (!container && node.type === "outputDisplay" ? outputStatements : listOf(container)).push(statements.join(""));
    outputDisplayCounter += generationResult.outputDisplayCounterIncrement ?? 0;
  }

  // Final Script Assembly
  let finalScript = `// ${workflowName.replace(/\n/g, " ")}\n${GENERATED_HEADER}\n\n`;
  const placedCode = (placement: CodePlacement) => (placed.get(placement) ?? []).join("\n\n");
  // A script with a `params { }` block can't also set `params.x = …`: N-WAVE's go into the block.
  const scriptCode = placedCode("script");
  const merged = mergeIntoParamsBlock(scriptCode, paramsScript);
  if (merged) {
    placed.set("script", [merged]);
    paramsScript = "";
  }
  if (paramsScript) finalScript += `${paramsScript}\n`;
  if (nextflowConfigBlocks.length > 0 || paramConfigLines.length > 0) {
    let config = "";
    if (paramConfigLines.length > 0) {
      config += `params {\n${paramConfigLines.map((line) => `  ${line}`).join("\n")}\n}\n`;
    }
    if (nextflowConfigBlocks.length > 0) {
      config += "process {\n";
      config += Array.from(new Set(nextflowConfigBlocks))
        .map((block) =>
          block
            .split("\n")
            .map((line) => `  ${line}`)
            .join("\n")
        )
        .join("\n\n");
      config += "\n}";
    }
    // Settings for nextflow.config (runs and "Export project" move them
    // there). `*/` in a value would end the comment; the extractors undo this.
    finalScript += `/* N-WAVE_NEXTFLOW_CONFIG\n${config.replace(/\*\//g, "*\\/")}\n*/\n\n`;
  }
  const uniqueIncludeStatements = Array.from(new Set(includeStatements));
  if (uniqueIncludeStatements.length > 0) {
    finalScript += `${uniqueIncludeStatements.join("\n")}\n\n`;
  }
  if (placedCode("script")) finalScript += `${placedCode("script")}\n\n`;

  // Notes: comments before the workflow, so they come back on import.
  let noteCount = 0;
  for (const node of nodes) {
    if (node.type !== "note") continue;
    noteCount += 1;
    layoutNames.set(node.id, `note_${noteCount}`);
    const text = String(node.data.noteText ?? "").replace(/\*\//g, "* /").trimEnd();
    noteComments.push(`/* Note: ${String(node.data.label || "Note").replace(/\n/g, " ").replace(/\*\//g, "* /")}\n${text}\n*/`);
  }

  const withAssignedCalls = (text: string) =>
    [...assignedCalls].reduce(
      (body, [processName, variable]) => body.replace(new RegExp(`^( *)${processName}\\(`, "m"), `$1${variable} = ${processName}(`),
      text,
    );

  // Code that reads a step's outputs by name (`CAT_FASTQ.out.versions`, an output its node doesn't
  // have) where the step is called in a group inside: the group emits it, the code reads the emit.
  const stepWorkflows = new Map<string, string>();
  for (const node of nodes) {
    const name = processNames.get(node.id);
    if (name && node.type !== "channelOperator" && /^[A-Z_][A-Z0-9_]*$/.test(name)) stepWorkflows.set(name, workflowOf(node.id));
  }
  // nf-core steps that run the catalog's version instead of the project's copy, which gives its
  // versions to the `versions` topic and has no `versions` output.
  const topicVersions = new Set<string>();
  for (const node of nodes) {
    const name = processNames.get(node.id);
    const outputs = (node.data.outputs ?? []).map((output) => output.name);
    if (name && node.data.nfcoreCopy === "catalog" && outputs.length > 0 && !outputs.includes("versions")) topicVersions.add(name);
  }
  // The workflows that set each variable: one set only in a group inside is read through its emits.
  const variableWorkflows = new Map<string, Set<string>>();
  const noteSetters = (workflow: string, texts: string[]) => {
    for (const text of texts) {
      for (const name of assignedIn(text)) variableWorkflows.set(name, (variableWorkflows.get(name) ?? new Set()).add(workflow));
    }
  };
  for (const scope of scopes.values()) noteSetters(scope.group, scope.statements);
  noteSetters("", stepStatements);
  for (const [id, arms] of branchStatements) noteSetters(workflowOf(id), [...arms.values()].flat());
  const readVariablesOf = (statements: string[], workflow: string) => {
    statements.forEach((statement, index) => {
      const masked = maskSource(statement, { keepInterpolations: true });
      const own = assignedIn(statement);
      let text = statement;
      const found = [...masked.matchAll(/(?<![\w.$])([A-Za-z_]\w*)(?![\w$])(?!\s*[(:])/g)];
      for (const match of found.reverse()) {
        const setters = variableWorkflows.get(match[1]);
        if (setters?.size !== 1 || own.has(match[1])) continue;
        const owner = [...setters][0];
        if (owner === workflow || !within(owner, workflow)) continue;
        ownerOf.set(match[1], owner);
        if (!origin.has(match[1])) origin.set(match[1], { step: "", port: lowerSnake(match[1].replace(/^ch_/, "")) || "out", named: true });
        const at = match.index ?? 0;
        text = text.slice(0, at) + nameIn(workflow, match[1]) + text.slice(at + match[0].length);
      }
      statements[index] = text;
    });
  };
  const readOutputsOf = (statements: string[], workflow: string) => {
    if (stepWorkflows.size === 0) return;
    statements.forEach((statement, index) => {
      if (!statement.includes(".out")) return;
      const masked = maskSource(statement, { keepInterpolations: true });
      let text = statement;
      const found = [...masked.matchAll(/(?<![\w.$])([A-Z_][A-Z0-9_]*)\s*\.\s*out\s*\.\s*([A-Za-z_]\w*)/g)];
      for (const match of found.reverse()) {
        // The code reads its versions the older way (`STEP.out.versions`): they are in the topic, none here.
        if (match[2] === "versions" && topicVersions.has(match[1])) {
          const at = match.index ?? 0;
          text = `${text.slice(0, at)}channel.empty()${text.slice(at + match[0].length)}`;
          continue;
        }
        const owner = stepWorkflows.get(match[1]);
        if (owner === undefined || owner === workflow || !within(owner, workflow)) continue;
        const raw = `${match[1]}.out.${match[2]}`;
        ownerOf.set(raw, owner);
        if (!origin.has(raw)) origin.set(raw, { ...originOf(match[1], match[2]), named: false });
        const at = match.index ?? 0;
        text = text.slice(0, at) + nameIn(workflow, raw) + text.slice(at + match[0].length);
      }
      statements[index] = text;
    });
  };
  for (const scope of scopes.values()) readOutputsOf(scope.statements, scope.group);
  readOutputsOf(stepStatements, "");
  for (const [id, arms] of branchStatements) for (const statements of arms.values()) readOutputsOf(statements, workflowOf(id));
  // The entry workflow's sections after main: (`publish: multiqc = x`), where x is set in a group inside.
  for (const section of ["publish", "onComplete", "onError"] as const) {
    const texts = placed.get(section);
    if (texts) {
      readOutputsOf(texts, "");
      readVariablesOf(texts, "");
    }
  }

  // Branches' channels as their workflow names them, then each group's emits and the channels its
  // call passes, until no group needs one more (a take can need an emit of another group, and back).
  for (const [id, byInput] of branchVariables) {
    const workflow = workflowOf(id);
    for (const variable of byInput.values()) {
      for (const [arm, raws] of variable.arms) variable.named.set(arm, raws.map((raw) => nameIn(workflow, raw)));
    }
  }
  for (let grew = true; grew; ) {
    grew = false;
    for (const scope of scopes.values()) {
      for (const emit of scope.emits) {
        if (emit.value !== undefined) continue;
        emit.value = nameIn(scope.group, emit.raw);
        grew = true;
      }
      for (const take of scope.takes) {
        if (take.argument !== undefined) continue;
        take.argument = nameIn(callerOf.get(scope.group) ?? "", take.raw);
        grew = true;
      }
    }
  }
  // Variables each workflow's code sets ("" the entry workflow's), its branches' too.
  const assignedBy = new Map<string, Set<string>>();
  const addAssigned = (workflow: string, texts: string[]) => {
    const names = assignedBy.get(workflow) ?? new Set<string>();
    for (const text of texts) for (const name of assignedIn(text)) names.add(name);
    assignedBy.set(workflow, names);
  };
  for (const scope of scopes.values()) addAssigned(scope.group, scope.statements);
  addAssigned("", stepStatements);
  for (const [id, arms] of branchStatements) addAssigned(workflowOf(id), [...arms.values()].flat());
  /** Whether a workflow that calls the group (or one calling that) sets the variable. */
  const setByCaller = (group: string, name: string): boolean => {
    for (let current = callerOf.get(group), steps = 0; current !== undefined && steps <= groups.size; current = current === "" ? undefined : callerOf.get(current), steps += 1) {
      if (assignedBy.get(current)?.has(name)) return true;
    }
    return false;
  };
  // Each group: its workflow, and its call where its mark is.
  const groupTexts = new Map<string, string>();
  const renderGroup = (group: string): string => {
    const known = groupTexts.get(group);
    if (known !== undefined) return known;
    groupTexts.set(group, "");
    const scope = scopes.get(group);
    if (!scope) return "";
    const statements = scope.statements.map(withNested);
    if (statements.join("").trim() === "") return "";
    // Each emit as a call naturalize leaves alone and rewrites the channel in (`STEP.out.reads`).
    const emitLines = scope.emits.map((emit) => `    nwaveEmit('${emit.name}', ${emit.value ?? emit.raw})\n`);
    const values = new Map<string, string>();
    let body = withAssignedCalls(naturalize([...statements, ...emitLines].join(""), processNameSet))
      .split("\n")
      .filter((line) => {
        const emit = line.match(/^\s*nwaveEmit\('(\w+)', (.*)\)\s*$/);
        if (emit) values.set(emit[1], emit[2]);
        return !emit;
      })
      .join("\n")
      .replace(/^\n+/, "")
      .replace(/\n+$/, "");
    // A take the workflow reads only by its channels' names (`mapping.status`, a multiMap's): one take
    // each, as Nextflow spreads a call's several channels over the takes.
    const takes: GroupScope["takes"] = [];
    for (const take of scope.takes) {
      const masked = maskSource(body);
      const uses = [...masked.matchAll(new RegExp(`(?<![\\w.$])${escapeRegExp(take.name)}(?![\\w$])(?:\\s*\\.\\s*([A-Za-z_]\\w*)(?![\\w$])(?!\\s*[({]))?`, "g"))];
      const inEmits = [...values.values()].some((value) => new RegExp(`(?<![\\w.$])${escapeRegExp(take.name)}(?![\\w$])`).test(value));
      if (uses.length === 0 || inEmits || uses.some((use) => !use[1])) {
        takes.push(take);
        continue;
      }
      const byField = new Map<string, string>();
      for (const field of new Set(uses.map((use) => use[1]))) {
        const name = uniqueName(`${take.name}_${lowerSnake(field) || "channel"}`, scope.takeNames);
        byField.set(field, name);
        takes.push({ name, raw: `${take.raw}.${field}`, argument: `${take.argument ?? take.raw}.${field}` });
      }
      for (const use of uses.reverse()) {
        const at = use.index ?? 0;
        body = body.slice(0, at) + (byField.get(use[1]) as string) + body.slice(at + use[0].length);
      }
    }
    scope.takes = takes;
    // A variable its code reads that only a workflow calling it sets (`if (gtdb)`, a value the import
    // read in place of a take): a take of the same name, which the call passes.
    const assignedHere = assignedIn(body);
    const reads = maskSource([body, ...values.values()].join("\n"), { keepInterpolations: true });
    const parameters = closureParameterNames(body);
    for (const match of reads.matchAll(/(?<![\w.$])([A-Za-z_]\w*)(?![\w$])(?!\s*\()/g)) {
      const name = match[1];
      const before = reads.slice(0, match.index ?? 0).trimEnd().slice(-1);
      // A map's key (`[id: x]`, `f(by: 0)`), not a read.
      if (/^\s*:(?!:)/.test(reads.slice((match.index ?? 0) + name.length)) && "[,(".includes(before || "[")) continue;
      if (assignedHere.has(name) || parameters.has(name) || scope.takeNames.has(name) || !setByCaller(scope.group, name)) continue;
      if (scope.takes.some((take) => take.name === name)) continue;
      scope.takeNames.add(name);
      scope.takes.push({ name, raw: `@variable:${name}`, argument: name });
    }
    const emitted = scope.emits.map((emit) => [emit.name, values.get(emit.name) ?? emit.value ?? emit.raw] as const);
    // A variable it emits is no `def` local (`def panels = …`): Nextflow reads the emits from the workflow's variables.
    for (const [, value] of emitted) {
      if (/^[A-Za-z_]\w*$/.test(value.trim())) body = body.replace(new RegExp(`^([ \\t]*)def\\s+(${value.trim()}\\s*=(?!=))`, "gm"), "$1$2");
    }
    let block = `workflow ${scope.workflow} {\n`;
    if (scope.takes.length > 0) block += `    take:\n${scope.takes.map((take) => `    ${take.name}`).join("\n")}\n\n`;
    block += `    main:\n${body}\n`;
    if (emitted.length > 0) block += `\n    emit:\n${emitted.map(([name, value]) => `    ${name} = ${value}`).join("\n")}\n`;
    const text = `${block}}`;
    groupTexts.set(group, text);
    return text;
  };
  // Each branch: its channels, then `if (…) { … } else if (…) { … } else { … }`
  // where its mark is (nested branches inside their arm's block).
  const renderBranch = (id: string): string => {
    const branch = branches.get(id);
    if (!branch) return "";
    const variables = [...(branchVariables.get(id)?.values() ?? [])];
    const body = (arm: string) => {
      const assignments = variables
        .filter((variable) => (variable.named.get(arm) ?? []).length > 0)
        // Set in the arm by its own name: nothing more to write.
        .filter((variable) => (variable.named.get(arm) ?? []).join() !== variable.name)
        .map((variable) => `    ${variable.name} = ${buildMixedChannelExpression(variable.named.get(arm) ?? [])}\n`);
      const statements = (branchStatements.get(id)?.get(arm) ?? []).map(withNested);
      const text = withAssignedCalls(naturalize([...statements, ...assignments].join(""), processNameSet))
        .replace(/^\n+/, "")
        .replace(/\n+$/, "");
      return text.trim() ? indent(text) : "";
    };
    let text = "\n";
    for (const variable of variables) text += `    ${variable.name} = channel.empty()\n`;
    const elseBody = body("else");
    // A variable a condition reads by the name another node's output now has (`gtdb`, set again by
    // code the export names `ch_gtdb`): by that name, as the branch's workflow reads it.
    const sources = (branch.node.data as { conditionSources?: Record<string, { nodeId: string; port: string }> }).conditionSources ?? {};
    const renamed = new Map<string, string>();
    for (const [name, source] of Object.entries(sources)) {
      const raw = channelNameMap.get(`${source.nodeId}.${source.port}`);
      if (raw && raw !== name && nodes.some((node) => node.id === source.nodeId)) renamed.set(name, nameIn(workflowOf(id), raw));
    }
    const conditionText = (condition: string) => {
      if (renamed.size === 0) return condition;
      let text = condition;
      const found = [...maskSource(condition).matchAll(/(?<![\w.$])([A-Za-z_]\w*)(?![\w$])(?!\s*\()/g)];
      for (const match of found.reverse()) {
        const name = renamed.get(match[1]);
        if (name) text = text.slice(0, match.index) + name + text.slice((match.index ?? 0) + match[0].length);
      }
      return text;
    };
    branch.conditions.forEach((rawCondition, index) => {
      const condition = conditionText(rawCondition);
      const arm = branch.arms[index];
      text += `${index === 0 ? "    " : " "}${armLabel(arm)} (${condition || "true"}) {\n${body(arm)}${body(arm) ? "\n" : ""}    }`;
    });
    if (branch.conditions.length === 0) text += `    if (true) {\n    }`;
    if (elseBody) text += ` else {\n${elseBody}\n    }`;
    return `${text}\n`;
  };
  /** A statement with the blocks of the branches and the calls of the groups marked in it. */
  function withNested(statement: string): string {
    const branch = statement.match(/^@@NWAVE_BRANCH:(.+)@@\n$/);
    if (branch) return renderBranch(branch[1]);
    const group = statement.match(/^@@NWAVE_GROUP:(.+)@@\n$/);
    if (!group) return statement;
    const scope = scopes.get(group[1]);
    if (!scope || !renderGroup(scope.group)) return "";
    return `    ${scope.workflow}(${scope.takes.map((take) => take.argument ?? take.raw).join(", ")})\n`;
  }
  for (let index = 0; index < stepStatements.length; index += 1) stepStatements[index] = withNested(stepStatements[index]);
  const groupWorkflows = [...scopes.values()]
    .filter((scope) => scope.opened)
    .sort((left, right) => left.calledAs - right.calledAs)
    .map((scope) => groupTexts.get(scope.group) ?? "")
    .filter(Boolean);

  const workflowBody = withAssignedCalls(
    naturalize(
      [inputScript.trimEnd() ? `${indent(inputScript.trimEnd())}\n\n` : "", ...stepStatements, ...outputStatements].join(""),
      processNameSet,
    ),
  );

  // Steps can bring the same definitions (a shared helper workflow or function): each once.
  // Functions of the same name from different files: one script can hold one.
  // Functions first, as an imported script's own functions are.
  const functionNames = new Set<string>();
  const functionName = (definition: string) =>
    stripLeadingComments(definition).match(/^def\s+(?:[\w<>,[\]]+\s+)?([A-Za-z_]\w*)\s*\(/)?.[1];
  const definitions = Array.from(new Set(processScripts.flatMap(definitionsOf))).filter((definition) => {
    const name = functionName(definition);
    if (!name) return true;
    if (functionNames.has(name)) return false;
    functionNames.add(name);
    return true;
  });
  const functions = definitions.filter((definition) => functionName(definition));
  if (functions.length > 0) finalScript += `${functions.map(tidyBlock).join("\n\n")}\n\n`;

  // Helper functions the generated code calls (top-level, strict syntax). After the steps' functions:
  // an import keeps those where the script has them, and these are written again, after them.
  const helperFunctions = helperFunctionsFor([workflowBody, ...groupWorkflows, ...processScripts].join("\n"));
  if (helperFunctions.length > 0) {
    finalScript += `${helperFunctions.join("\n\n")}\n\n`;
  }

  const steps = definitions.filter((definition) => !functionName(definition));
  if (steps.length > 0) finalScript += `${steps.map(tidyBlock).join("\n\n")}\n\n`;

  if (groupWorkflows.length > 0) finalScript += `${groupWorkflows.join("\n\n")}\n\n`;

  if (noteComments.length > 0) finalScript += `${noteComments.join("\n\n")}\n\n`;

  // Sections after main: (publish:, onComplete:, onError:) need main: written.
  const sections = (["publish", "onComplete", "onError"] as const).filter((placement) => placedCode(placement));
  const main = workflowBody.replace(/^\n+/, "").replace(/\n+$/, "");
  finalScript += `workflow {\n${sections.length > 0 ? `    main:\n${main}` : main}\n`;
  for (const section of sections) finalScript += `\n    ${section}:\n${indent(placedCode(section))}\n`;
  finalScript += "}\n";
  if (placedCode("end")) finalScript += `\n${placedCode("end")}\n`;

  finalScript = withoutDuplicateDefinitions(finalScript);

  if (options.layout !== false && nodes.length > 0) {
    // In the order of the code (inputs, steps), notes last: the same after an import.
    const placed = [...order.filter((node) => node.type !== "note"), ...nodes.filter((node) => node.type === "note")];
    // Grouped steps carry their group (`@ALIGN`), so an import groups them again.
    // and its color (`@ALIGN#2`, #318), so it imports in the same color.
    // In a group in a group, the outer ones first (`@RNASEQ:ALIGN#2`); a branch in a group says so too.
    const groupMarks = new Map<string, string>();
    const colorMarks = new Map<string, number>();
    const innermost = new Map<string, Node<NodeData>[]>();
    for (const node of nodes) {
      const path = nesting.paths.get(node.id) ?? [];
      const last = path.at(-1);
      if (!last || !groups.has(last)) continue;
      groupMarks.set(node.id, path.map((group) => groupWorkflowNames.get(group) ?? group).join(":"));
      if (!isBranchNode(node)) innermost.set(last, [...(innermost.get(last) ?? []), node]);
    }
    const colors = groupColorsOf(innermost);
    for (const [group, members] of innermost) for (const member of members) colorMarks.set(member.id, colors.get(group) ?? 0);
    finalScript += `\n${formatLayoutComment(placed, layoutNames, groupMarks, colorMarks)}\n`;
  }

  return { script: finalScript.replace(/\n{3,}/g, "\n\n"), names: layoutNames };
};

interface GroupScope {
  group: string;
  /** The workflow's name in the code. */
  workflow: string;
  /** Its takes: each channel from outside it, and the channel its call passes. */
  takes: Array<{ name: string; raw: string; argument?: string }>;
  /** Its emits: each channel it gives out, and that channel as its own code names it. */
  emits: Array<{ name: string; raw: string; value?: string }>;
  takeNames: Set<string>;
  emitNames: Set<string>;
  statements: string[];
  /** Whether its call is written (at its first node). */
  opened: boolean;
  /** The order its call comes in. */
  calledAs: number;
}

/** The step and output a channel comes from, as names of takes and emits use them. */
interface ChannelOrigin {
  step: string;
  port: string;
  /** A variable the code names (channel code, an input, a branch's channel), not a step's output. */
  named?: boolean;
}

const originOf = (processName: string | undefined, handle: string): ChannelOrigin => {
  const port = lowerSnake(handle);
  return { step: lowerSnake(processName ?? ""), port: !port || port === "out" || port === "output" ? "" : port };
};

/** The channels as the code of one workflow reads them: by name there, settled when first read. */
class ScopedChannels extends Map<string, string> {
  constructor(
    private readonly base: Map<string, string>,
    private readonly resolve: (raw: string) => string,
  ) {
    super();
  }
  override get(key: string): string | undefined {
    const raw = this.base.get(key);
    return raw === undefined ? undefined : this.resolve(raw);
  }
  override has(key: string): boolean {
    return this.base.has(key);
  }
  override keys(): MapIterator<string> {
    return this.base.keys();
  }
  override get size(): number {
    return this.base.size;
  }
  override *entries(): MapIterator<[string, string]> {
    for (const key of this.base.keys()) yield [key, this.get(key) as string];
  }
  override *values(): MapIterator<string> {
    for (const key of this.base.keys()) yield this.get(key) as string;
  }
  override [Symbol.iterator](): MapIterator<[string, string]> {
    return this.entries();
  }
  /** A channel by its name where it is set, as this workflow reads it. */
  name(raw: string): string {
    return this.resolve(raw);
  }
}

/**
 * The steps in dependency order with each group's and each branch's nodes one after another: the
 * order of the workflow with each as one step, then the same inside each, as they nest.
 */
const nestedOrder = (
  nodes: Node<NodeData>[],
  edges: Edge[],
  names: Map<string, string>,
  nesting: Nesting,
  branches: ReturnType<typeof branchesOf<Node<NodeData>>>,
): Node<NodeData>[] => {
  // A branch's arms are one scope here: the branch.
  const keyOf = (container: Container | undefined): string =>
    !container ? "" : container.kind === "group" ? `group:${container.name}` : `branch:${container.branch}`;
  const scopeOfNode = new Map<string, string>();
  const parentOf = new Map<string, string>();
  const inside = new Map<string, Node<NodeData>[]>();
  for (const node of nodes) {
    const chain = nesting.chains.get(node.id) ?? [];
    scopeOfNode.set(node.id, keyOf(chain.at(-1)));
    chain.forEach((container, index) => {
      const key = keyOf(container);
      if (!parentOf.has(key)) parentOf.set(key, keyOf(chain[index - 1]));
      const list = inside.get(key) ?? [];
      if (list.at(-1) !== node) list.push(node);
      inside.set(key, list);
    });
  }
  for (const [id, branch] of branches) {
    const key = `branch:${id}`;
    parentOf.set(key, scopeOfNode.get(id) ?? "");
    inside.set(key, [branch.node, ...(inside.get(key) ?? [])]);
  }
  // Whether a node is in an arm below the scope (in the workflow and in groups, those order their branch only where they can).
  const inArmBelow = (id: string, scope: string): boolean => {
    const chain = nesting.chains.get(id) ?? [];
    const from = scope === "" ? 0 : chain.findIndex((container) => keyOf(container) === scope) + 1;
    return chain.slice(from).some((container) => container.kind === "arm");
  };
  // A connection that holds in one arm only is read inside that arm: its source comes before the branch.
  const whenEdges = edges.flatMap((edge): Edge[] => {
    const when = (edge.data as { when?: { id?: unknown } } | undefined)?.when;
    if (typeof when?.id !== "string" || !branches.has(when.id)) return [];
    const held = when.id;
    // Kept through later if blocks: those come after the one it holds in.
    const after = edgeWhenAfter(edge, nodes).filter((membership) => branches.has(membership.id));
    return [{ ...edge, id: `${edge.id}:when`, target: when.id }, ...after.map((membership, index) => ({ ...edge, id: `${edge.id}:after${index}`, source: index === 0 ? held : after[index - 1].id, target: membership.id }))];
  });
  const ordered = [...edges, ...whenEdges];
  const orderScope = (scope: string): Node<NodeData>[] => {
    const clusters = new Map<string, Node<NodeData>[]>();
    for (const [key, parent] of parentOf) if (parent === scope && key !== scope && inside.has(key)) clusters.set(key, inside.get(key) ?? []);
    const direct = nodes.filter((node) => scopeOfNode.get(node.id) === scope && !branches.has(node.id));
    const clusterOf = new Map<string, string>();
    for (const [key, members] of clusters) for (const member of members) clusterOf.set(member.id, key);
    const ids = new Set([...direct.map((node) => node.id), ...clusterOf.keys()]);
    const solid = (id: string) => scope.startsWith("branch:") || !inArmBelow(id, scope);
    const seen = new Set<string>();
    const contracted: Edge[] = [];
    const contract = (edge: Edge) => {
      const source = clusterOf.get(edge.source) ?? edge.source;
      const target = clusterOf.get(edge.target) ?? edge.target;
      return source === target || seen.has(`${source}|${target}`) ? null : { ...edge, id: `${source}|${target}`, source, target };
    };
    for (const edge of ordered) {
      if (!ids.has(edge.source) || !ids.has(edge.target) || !solid(edge.source) || !solid(edge.target)) continue;
      const kept = contract(edge);
      if (!kept) continue;
      seen.add(kept.id);
      contracted.push(kept);
    }
    const cycle = findCycle(contracted);
    // A connection to or from a step inside a branch orders the branch too, where it can (it
    // doesn't loop back: an imported pipeline's channels are sometimes joined across branches).
    if (!cycle) {
      for (const edge of ordered) {
        if (!ids.has(edge.source) || !ids.has(edge.target)) continue;
        const kept = contract(edge);
        if (!kept || findCycle([...contracted, kept])) continue;
        seen.add(kept.id);
        contracted.push(kept);
      }
    }
    const codeOf = (node: Node<NodeData>) => String((node.data as { channelOperatorCode?: unknown }).channelOperatorCode ?? "");
    const addOrder = (source: string, target: string) => {
      const kept = contract({ id: "", source, target } as Edge);
      if (!kept || findCycle([...contracted, kept])) return;
      seen.add(kept.id);
      contracted.push(kept);
    };
    // A variable declared without a value (`def ch_gff`), set further on (in an if block): the declaration first.
    if (!cycle) {
      for (const node of direct) {
        const declared = [...codeOf(node).matchAll(/^[ \t]*def[ \t]+(?:(?:local|output)\.)?([A-Za-z_]\w*)[ \t]*;?[ \t]*$/gm)].map((match) => match[1]);
        if (declared.length === 0) continue;
        const sets = new RegExp(`(?:^|[^\\w.$]|(?:local|output)\\.)(?:${declared.join("|")})\\s*=(?!=)`, "m");
        for (const other of [...direct, ...[...clusters.values()].flat()]) {
          if (other.id !== node.id && sets.test(codeOf(other))) addOrder(node.id, clusterOf.get(other.id) ?? other.id);
        }
      }
    }
    // A variable a step's setting or a branch's condition reads (`UTILS(…, command)`, `if ('star' in
    // tools)`): the code that sets it comes first.
    if (!cycle) {
      const settingsOf = (node: Node<NodeData>) => {
        const data = node.data as { nfcoreValues?: unknown; customNodeValues?: unknown; conditions?: unknown };
        if (isBranchNode(node)) return JSON.stringify(data.conditions ?? []);
        return data.nfcoreValues || data.customNodeValues ? JSON.stringify([data.nfcoreValues ?? null, data.customNodeValues ?? null]) : "";
      };
      const readers = [...direct, ...[...clusters.values()].flat()].map((node) => [node, settingsOf(node)] as const).filter(([, text]) => text);
      for (const node of readers.length > 0 ? direct : []) {
        const set = [...codeOf(node).matchAll(/^[ \t]*(?:def[ \t]+)?(?:(?:local|output)\.)?([A-Za-z_]\w*)[ \t]*=(?!=)/gm)].map((match) => match[1]);
        if (set.length === 0) continue;
        const reads = new RegExp(`(?<![\\w.$'])(?:${set.join("|")})(?![\\w$'])`);
        for (const [other, text] of readers) if (other.id !== node.id && reads.test(text)) addOrder(node.id, clusterOf.get(other.id) ?? other.id);
      }
    }
    // Code that reads a step's or a group's outputs by name (`def out = GROUP.out`, an output the
    // step's node doesn't have: `STEP.out.versions`) comes after its call.
    if (!cycle) {
      const called = [
        ...[...clusters.keys()].filter((key) => key.startsWith("group:")).map((key) => [key, key.slice("group:".length)] as const),
        ...direct.filter((node) => node.type !== "channelOperator" && names.get(node.id)).map((node) => [node.id, names.get(node.id) as string] as const),
        // A step in a group or branch here: after the group's call (or the branch) it is in.
        ...[...clusters.values()]
          .flat()
          .filter((node) => node.type !== "channelOperator" && names.get(node.id) && clusterOf.has(node.id))
          .map((node) => [clusterOf.get(node.id) as string, names.get(node.id) as string] as const),
      ];
      for (const node of called.length > 0 ? direct : []) {
        const code = codeOf(node);
        if (!code.includes(".out")) continue;
        for (const [id, name] of called) {
          if (id !== node.id && new RegExp(`(?<![\\w.$])${escapeRegExp(name)}\\s*\\.\\s*out\\b`).test(code)) addOrder(id, node.id);
        }
      }
    }
    if (cycle) {
      const looped = cycle.find((id) => clusters.has(id)) ?? "";
      if (!looped.startsWith("group:")) {
        throw new Error(
          "Data leaves a branch (if/else) and comes back into it through a step outside, so its Nextflow script can't be written. Put that step into the branch's arm, or take steps out of it.",
        );
      }
      throw new Error(
        `Data leaves the group “${looped.slice("group:".length)}” and comes back into it through a step outside, so its Nextflow script can't be written. Add that step to the group, or take steps out of it.`
      );
    }
    const stand = [...clusters].map(([key, members]) => ({
      id: key,
      type: "cluster",
      position: {
        x: Math.min(...members.map((member) => member.position?.x ?? 0)),
        y: Math.min(...members.map((member) => member.position?.y ?? 0)),
      },
      data: {} as NodeData,
    }));
    const standNames = new Map(names);
    for (const key of clusters.keys()) standNames.set(key, key.replace(/^\w+:/, ""));
    return stepOrder([...direct, ...stand], contracted, standNames).flatMap((node) => {
      if (node.type !== "cluster" || !clusters.has(node.id)) return [node];
      if (node.id.startsWith("group:")) return orderScope(node.id);
      const branch = branches.get(node.id.slice("branch:".length));
      return branch ? [branch.node, ...orderScope(node.id)] : [];
    });
  };
  const result = orderScope("");
  const placed = new Set(result.map((node) => node.id));
  return result.concat(nodes.filter((node) => !placed.has(node.id)));
};

/**
 * A process or workflow the script both includes and defines (a step's copied code brings the
 * definition of a module another step includes from the same project): once, as included; one
 * defined twice: once. Nextflow refuses a name defined twice.
 */
const withoutDuplicateDefinitions = (script: string): string => {
  const items = topLevelItems(script);
  const included = new Set(items.filter((item) => item.kind === "include").flatMap((item) => readIncludeItem(item.text).map((entry) => entry.alias)));
  const seen = new Set<string>();
  const drop = items.filter((item) => {
    if ((item.kind !== "process" && item.kind !== "workflow") || !item.name) return false;
    if (included.has(item.name) || seen.has(item.name)) return true;
    seen.add(item.name);
    return false;
  });
  let result = script;
  for (const item of drop.sort((left, right) => right.start - left.start)) {
    // With the comments right before it.
    const from = item.comments.length > 0 ? script.lastIndexOf(item.comments[0], item.start) : item.start;
    result = result.slice(0, from >= 0 ? from : item.start) + result.slice(item.end).replace(/^\n{1,2}/, "");
  }
  return result;
};

const stripLeadingComments = (text: string): string =>
  text.replace(/^(?:\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/))*\s*/, "");

/** A step's code split into its top-level definitions (with their comments). */
const definitionsOf = (code: string): string[] => {
  const items = topLevelItems(code);
  if (items.length <= 1) return [code];
  return items.map((item) => [...item.comments, item.text].join("\n"));
};

/**
 * Code with a `params { }` block, with the `params.x = …` lines added to it
 * (those it doesn't declare already); null when there is no block.
 */
const mergeIntoParamsBlock = (code: string, paramLines: string): string | null => {
  const masked = maskSource(code);
  const start = masked.search(/^params\s*\{/m);
  if (start === -1) return null;
  const open = masked.indexOf("{", start);
  const close = closingBracket(masked, open);
  if (close === -1) return null;
  const body = code.slice(open + 1, close);
  const indentation = body.match(/\n([ \t]+)\S/)?.[1] ?? "    ";
  const declared = new Set([...body.matchAll(/^\s*([A-Za-z_]\w*)\s*[:=]/gm)].map((match) => match[1]));
  const entries = paramLines
    .split("\n")
    .map((line) => line.match(/^params\.([A-Za-z_]\w*) = (.*)$/))
    .filter((match): match is RegExpMatchArray => match !== null && !declared.has(match[1]))
    .map((match) => `${indentation}${match[1]} = ${match[2]}`);
  if (entries.length === 0) return code;
  return `${code.slice(0, open + 1)}\n${entries.join("\n")}${body.startsWith("\n") ? "" : "\n"}${body}${code.slice(close)}`;
};

/** What the items coming over a connection look like. */
export const itemShape = (edge: Edge, nodes: Node<NodeData>[]): ItemShape => {
  const written = (edge.data as { asWritten?: unknown } | undefined)?.asWritten;
  if (written === true) return "asWritten";
  if (written === "first") return "asWrittenFirst";
  const source = nodes.find((node) => node.id === edge.source);
  if (!source) return "unknown";
  if (FILE_OUTPUT_TYPES.has(String(source.type)) || source.type === "parameters") return "file";
  if (source.type === "samplesheet") return "meta";
  // nf-core outputs, as the module declares them (older saved nodes lack it).
  const port = [
    ...(getNodeDefinitionForNode(source)?.outputs ?? []),
    ...(source.data.outputs ?? []),
  ].find((output) => output.name === edge.sourceHandle);
  return port?.metaTuple ? "meta" : "unknown";
};

/** Every line indented by four spaces. */
const indent = (text: string): string =>
  text
    .split("\n")
    .map((line) => (line ? `    ${line}` : line))
    .join("\n");

/** A process block with its closing brace back at the start of the line. */
const tidyBlock = (block: string): string => block.trim().replace(/\n[ \t]+\}$/, "\n}");

/**
 * The nodes in the order their code is written: every node after the ones it
 * reads from; among nodes that are ready, left to right, then top to bottom.
 */
export const stepOrder = (
  nodes: Node<NodeData>[],
  edges: Edge[],
  names: Map<string, string> = processNamesFor(nodes),
): Node<NodeData>[] => {
  const ids = new Set(nodes.map((node) => node.id));
  const indegree = new Map(nodes.map((node) => [node.id, 0]));
  for (const edge of edges) {
    if (ids.has(edge.source) && ids.has(edge.target) && edge.source !== edge.target) {
      indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    }
  }
  const position = (node: Node) => node.position ?? { x: 0, y: 0 };
  // Ties (same place) by name, which an import keeps, unlike ids.
  const name = (node: Node) => names.get(node.id) ?? node.id;
  const before = (left: Node, right: Node) =>
    position(left).x - position(right).x ||
    position(left).y - position(right).y ||
    (name(left) < name(right) ? -1 : name(left) > name(right) ? 1 : 0);
  const ready = nodes.filter((node) => indegree.get(node.id) === 0);
  const ordered: Node<NodeData>[] = [];
  while (ready.length > 0) {
    ready.sort(before);
    const node = ready.shift() as Node<NodeData>;
    ordered.push(node);
    for (const edge of edges) {
      if (edge.source !== node.id || !ids.has(edge.target) || edge.target === node.id) continue;
      const remaining = (indegree.get(edge.target) ?? 0) - 1;
      indegree.set(edge.target, remaining);
      if (remaining === 0) ready.push(nodes.find((candidate) => candidate.id === edge.target) as Node<NodeData>);
    }
  }
  // Nodes in a loop (the check above refuses those) keep their place.
  for (const node of nodes) if (!ordered.includes(node)) ordered.push(node);
  return ordered;
};

const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/;

/**
 * Write the workflow body the way a person would: `STEP(...)` instead of
 * `x = STEP(...)`, and `STEP.out.reads` instead of a variable that only
 * renames it.
 */
export const naturalize = (body: string, processNames: Set<string>): string => {
  const aliases = new Map<string, string>();
  const kept: string[] = [];
  const lines = body.split("\n");
  // A variable set more than once (`if … { x = A.out } else { x = y }`) is
  // not a new name for one output: it stays.
  const assignments = new Map<string, number>();
  for (const line of lines) {
    const name = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/)?.[1];
    if (name) assignments.set(name, (assignments.get(name) ?? 0) + 1);
  }
  const setOnce = (name: string) => (assignments.get(name) ?? 0) <= 1;
  // Only statements of the workflow itself, not lines inside a block or closure.
  let depth = 0;
  for (const line of lines) {
    const topLevel = depth === 0;
    depth = Math.max(0, depth + braceDepthChange(line));
    if (!topLevel) {
      kept.push(line);
      continue;
    }
    // `x = STEP(args)` → `STEP(args)`, x is STEP.out
    const call = line.match(/^(\s*)([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([A-Za-z_][A-Za-z0-9_]*)\((.*)\)\s*$/);
    if (call && processNames.has(call[3]) && balanced(call[4]) && setOnce(call[2])) {
      aliases.set(call[2], `${call[3]}.out`);
      kept.push(`${call[1]}${call[3]}(${call[4]})`);
      continue;
    }
    // `(a, b) = STEP(args)` → `STEP(args)`, a is STEP.out[0]
    const tuple = line.match(/^(\s*)\(([^)]*)\)\s*=\s*([A-Za-z_][A-Za-z0-9_]*)\((.*)\)\s*$/);
    if (tuple && processNames.has(tuple[3]) && balanced(tuple[4])) {
      tuple[2]
        .split(",")
        .map((name) => name.trim())
        .forEach((name, index) => {
          if (IDENTIFIER.test(name)) aliases.set(name, `${tuple[3]}.out[${index}]`);
        });
      kept.push(`${tuple[1]}${tuple[3]}(${tuple[4]})`);
      continue;
    }
    // `x = STEP.out.reads` → (dropped), x is STEP.out.reads
    const output = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([A-Za-z_][A-Za-z0-9_]*\.out(?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])?)\s*$/);
    if (output && processNames.has(output[2].split(".")[0]) && setOnce(output[1])) {
      aliases.set(output[1], output[2]);
      continue;
    }
    kept.push(line);
  }
  // `channel.of(...)`: Nextflow deprecates the upper-case `Channel`.
  const modern = kept.map((line) =>
    replaceOutsideStrings(line, /(?<![.\w])Channel\.(?=[a-zA-Z]+\()/g, () => "channel."),
  );
  kept.splice(0, kept.length, ...modern);
  if (aliases.size === 0) return kept.join("\n");
  const pattern = new RegExp(`(?<![.\\w])(${[...aliases.keys()].map(escapeRegExp).join("|")})(?!\\w)`, "g");
  return kept.map((line) => replaceOutsideStrings(line, pattern, (name) => aliases.get(name) ?? name)).join("\n");
};

/** How many blocks a line opens (`{`) minus closes, outside strings and comments. */
const braceDepthChange = (line: string): number => {
  const code = line
    .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "")
    .replace(/\/\/.*$/, "");
  return (code.match(/\{/g)?.length ?? 0) - (code.match(/\}/g)?.length ?? 0);
};

const balanced = (text: string): boolean => {
  let depth = 0;
  for (const char of text) {
    if (char === "(" || char === "[" || char === "{") depth += 1;
    if (char === ")" || char === "]" || char === "}") depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
};

/** Variables code sets (`x = …`, `def x = …`, `def x`, `.set { x }`). */
const assignedIn = (code: string): Set<string> => {
  const masked = maskSource(code);
  return new Set([
    ...[...masked.matchAll(/^[ \t]*(?:def[ \t]+([A-Za-z_]\w*)[ \t]*$|(?:def[ \t]+)?([A-Za-z_]\w*)[ \t]*=(?!=))/gm)].map((match) => match[1] ?? match[2]),
    ...[...masked.matchAll(/\.\s*(?:set|tap)\s*\{\s*([A-Za-z_]\w*)\s*\}/g)].map((match) => match[1]),
  ]);
};

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replace matches of `pattern` in a line, but not inside '…' or "…" strings. */
const replaceOutsideStrings = (
  line: string,
  pattern: RegExp,
  replace: (match: string) => string,
): string =>
  line
    .split(/('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(pattern, replace)))
    .join("");

function resolveChannelNameForEdge(
  edge: Edge,
  channelNameMap: Map<string, string>
): string | null {
  const upstreamChannelName = channelNameMap.get(`${edge.source}.${edge.sourceHandle}`);
  if (upstreamChannelName) return upstreamChannelName;

  if (edge.sourceHandle?.includes("_")) {
    const outputName = edge.sourceHandle.split("_").pop();
    const alternative = channelNameMap.get(`${edge.source}.${outputName}`);
    if (alternative) return alternative;
  }
  for (const key of channelNameMap.keys()) {
    if (key.startsWith(`${edge.source}.`)) return channelNameMap.get(key) ?? null;
  }
  return null;
}

/**
 * The process (or nf-core alias) name a node runs as. With the workflow's
 * nodes it is the name the script uses (named after the label, unique);
 * without, the name scripts from before 1.6 used.
 */
export function getProcessNameForNode(node: Node, nodes?: Node[]): string {
  if (nodes) {
    const name = processNamesFor(nodes).get(node.id);
    if (name) return name;
  }
  return legacyProcessNameForNode(node);
}

/** Process name scripts from before 1.6 used, e.g. "filter_node_123". */
export function legacyProcessNameForNode(node: Node): string {
  let type = node.data.processType || node.data.operatorType || node.type;
  if (!type || typeof type !== "string" || type === "undefined") {
    type = "process";
  }
  // A Nextflow identifier: node pack ids may hold dots or start with a digit.
  const name = `${type}_${node.id.replace(/[\s-]+/g, "_")}`.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[A-Za-z_]/.test(name) ? name : `p_${name}`;
}

export { buildMixedChannelExpression };

export function sanitizeVarName(name: string): string {
  if (typeof name !== "string") return "";
  let sanitized = name.replace(/[-\s]+/g, "_");
  if (/^[0-9]/.test(sanitized)) {
    sanitized = `v_${sanitized}`;
  }
  return sanitized;
}
