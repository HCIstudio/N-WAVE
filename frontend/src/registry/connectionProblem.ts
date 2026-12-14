import type { Connection, Edge, Node } from "@xyflow/react";
import type { NodeData } from "../components/nodes/BaseNode";
import { validateConnectionWithNodeDefinitions } from "./nodeDefinitions";
import { connectionLimitMessage } from "./portArity";
import { cycleThroughConnection, describeCycle } from "./workflowCycles";

/** Why a connection cannot be made, shared by canvas gestures and assistant proposals. */
export const connectionProblem = (
  connection: Connection,
  nodes: Node<NodeData>[],
  edges: Edge[],
): string | null => {
  const sourceNode = connection.source ? nodes.find((node) => node.id === connection.source) : undefined;
  const targetNode = connection.target ? nodes.find((node) => node.id === connection.target) : undefined;
  const validation = validateConnectionWithNodeDefinitions({ connection, sourceNode, targetNode, nodes, edges });
  if (!validation.valid) return validation.message || "Invalid connection.";
  const loop = cycleThroughConnection(connection, edges);
  if (loop) {
    return `This connection would make a loop (${describeCycle(loop, nodes)}). A step's output can't come back to its own input; use a new node instead.`;
  }
  return connectionLimitMessage(connection, targetNode, edges);
};
