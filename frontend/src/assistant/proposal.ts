import type { Edge, Node } from "@xyflow/react";
import type { AssistantResponse } from "../api/assistant";
import type { NodeData } from "../components/nodes/BaseNode";
import { connectionProblem } from "../registry/connectionProblem";
import { getNodeDefinitionForNode, nodeDefinitions, type NodeDefinition } from "../registry/nodeDefinitions";
import { findFreePosition } from "../utils/nodePlacement";
import { validAssistantSetting } from "./context";

type Proposal = NonNullable<AssistantResponse["proposal"]>;

export const definitionForAssistantId = (id: string): NodeDefinition | undefined =>
  nodeDefinitions.find((definition) => definition.id === id || definition.defaults?.nwaveNfCoreModuleId === id);

const checkedPatch = (settings: Record<string, string | number | boolean | null> | undefined, definition: NodeDefinition): Record<string, string | number | boolean | null> => {
  const patch = settings ?? {};
  for (const [key, value] of Object.entries(patch)) {
    if (!validAssistantSetting(key, value, definition)) throw new Error(`The proposed ${key} setting is not supported for ${definition.label}.`);
  }
  return patch;
};

const checkResourceOverride = (data: NodeData, settings: Record<string, string | number | boolean | null> | undefined) => {
  if (settings && ["cpus", "memory", "timeLimit"].some((key) => key in settings) && !data.overrideResources) {
    throw new Error("Resource settings require overrideResources to be enabled in the same proposal or on the node.");
  }
};

const handleOf = (node: Node<NodeData>, requested: string | null | undefined, side: "inputs" | "outputs"): string => {
  const available = node.data[side] ?? [];
  const handle = requested ?? (available.length === 1 ? available[0]?.name : undefined);
  if (!handle || !available.some((port) => port.name === handle)) {
    throw new Error(`${node.data.label ?? node.id} has no ${side === "inputs" ? "input" : "output"} port named ${requested ?? "(unspecified)"}.`);
  }
  return handle;
};

/** Rebuild and validate the entire canvas edit before either state setter runs. */
export const prepareAssistantProposal = (
  proposal: Proposal, currentNodes: Node<NodeData>[], currentEdges: Edge[],
): { nodes: Node<NodeData>[]; edges: Edge[] } => {
  const nodes = [...currentNodes];
  let edges = [...currentEdges];
  const refs = new Map<string, string>();
  const ids = new Set(nodes.map((node) => node.id));
  const anchor = { x: Math.max(0, ...nodes.map((node) => node.position.x)) + 320,
    y: Math.min(0, ...nodes.map((node) => node.position.y)) };

  for (const operation of proposal.operations) {
    if (operation.type !== "addNode") continue;
    if (refs.has(operation.ref) || ids.has(operation.ref)) throw new Error("The proposal reuses a new node reference.");
    const definition = definitionForAssistantId(operation.definitionId);
    if (!definition || definition.hiddenFromPalette) throw new Error(`Node ${operation.definitionId} is not available in the library.`);
    const id = `assistant-${crypto.randomUUID()}`;
    const data: NodeData = { icon: definition.icon, ...definition.defaults,
      label: operation.label || definition.label, ...checkedPatch(operation.settings, definition) };
    checkResourceOverride(data, operation.settings);
    if (definition.id === "fileInput") data.outputs = [{ name: "ch_files_out", isConnectable: true }];
    const position = findFreePosition(anchor, nodes);
    nodes.push({ id, type: definition.type, position, data });
    ids.add(id);
    refs.set(operation.ref, id);
  }

  for (const operation of proposal.operations) {
    if (operation.type !== "updateNode") continue;
    const index = nodes.findIndex((node) => node.id === operation.nodeId);
    if (index < 0) throw new Error(`Node ${operation.nodeId} is no longer on the canvas.`);
    const node = nodes[index];
    const definition = node ? getNodeDefinitionForNode(node) : undefined;
    if (!node || !definition) throw new Error("The target node is not editable by the assistant.");
    const data = { ...node.data, ...(operation.label !== undefined ? { label: operation.label } : {}),
      ...checkedPatch(operation.settings, definition) };
    checkResourceOverride(data, operation.settings);
    nodes[index] = { ...node, data };
  }

  const removed = new Set(proposal.operations.filter((op) => op.type === "removeEdge").map((op) => op.edgeId));
  for (const id of removed) if (!edges.some((edge) => edge.id === id)) throw new Error(`Connection ${id} is no longer on the canvas.`);
  edges = edges.filter((edge) => !removed.has(edge.id));
  for (const operation of proposal.operations) {
    if (operation.type !== "addEdge") continue;
    const sourceId = refs.get(operation.source) ?? operation.source;
    const targetId = refs.get(operation.target) ?? operation.target;
    const source = nodes.find((node) => node.id === sourceId);
    const target = nodes.find((node) => node.id === targetId);
    if (!source || !target) throw new Error("A proposed connection refers to a missing node.");
    const sourceHandle = handleOf(source, operation.sourceHandle, "outputs");
    const targetHandle = handleOf(target, operation.targetHandle, "inputs");
    if (edges.some((edge) => edge.source === sourceId && edge.target === targetId &&
      edge.sourceHandle === sourceHandle && edge.targetHandle === targetHandle)) {
      throw new Error("The proposed connection already exists.");
    }
    const connection = { source: sourceId, sourceHandle, target: targetId, targetHandle };
    const problem = connectionProblem(connection, nodes, edges);
    if (problem) throw new Error(problem);
    edges.push({ id: `assistant-${crypto.randomUUID()}`, ...connection, type: "default",
      data: { order: edges.filter((edge) => edge.target === targetId).length } });
  }
  return { nodes, edges };
};
