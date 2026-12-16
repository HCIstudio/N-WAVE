import type { JsonObject, WorkflowDescriptor, WorkflowEdge, WorkflowNode } from "./types";

// The workflow list is for the home page's cards: each card draws a small
// preview and counts the nodes. An imported pipeline's nodes carry their code,
// ports and settings (megabytes for a large one), which a card doesn't need,
// so the list gives each node and connection only what the preview reads.

/** A node's fields the preview reads: where it is, its size and its kind. */
const NODE_FIELDS = ["id", "type", "position", "measured", "width", "height"] as const;
/** The node data the preview reads: its kind (nodeKindOf) and its branch arm (branchOf). */
const NODE_DATA_FIELDS = ["processType", "operatorType", "branch", "conditions", "condition"] as const;
/** A connection as the preview draws it: a line between two nodes, once however many ports connect them. */
const EDGE_FIELDS = ["source", "target"] as const;

const pick = (object: JsonObject, fields: readonly string[]): JsonObject => {
  const picked: JsonObject = {};
  for (const field of fields) if (object[field] !== undefined) picked[field] = object[field];
  return picked;
};

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const listNode = (node: WorkflowNode): WorkflowNode => {
  const entry = pick(node, NODE_FIELDS);
  if (isObject(node.data)) entry.data = pick(node.data, NODE_DATA_FIELDS);
  return entry;
};

/** A workflow as the list gives it: without its code, and its nodes and edges as a card draws them. */
export const toWorkflowListEntry = ({
  rawSource: _rawSource,
  importWarnings: _importWarnings,
  executionSettings: _executionSettings,
  ...workflow
}: WorkflowDescriptor): Omit<WorkflowDescriptor, "executionSettings"> => ({
  ...workflow,
  nodes: workflow.nodes.map(listNode),
  edges: [
    ...new Map(
      workflow.edges.map((edge: WorkflowEdge) => [`${String(edge.source)}>${String(edge.target)}`, pick(edge, EDGE_FIELDS)])
    ).values(),
  ],
});

/** The stored fields a list entry is made from, for the database to send only those. */
export const WORKFLOW_LIST_PROJECTION: Record<string, 1> = Object.fromEntries(
  [
    "name",
    "description",
    "originType",
    "sourceFormat",
    "sourceKey",
    "isReadOnly",
    "isBuiltin",
    "revision",
    "createdAt",
    "updatedAt",
    ...NODE_FIELDS.map((field) => `nodes.${field}`),
    ...NODE_DATA_FIELDS.map((field) => `nodes.data.${field}`),
    ...EDGE_FIELDS.map((field) => `edges.${field}`),
  ].map((path) => [path, 1])
);
