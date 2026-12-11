import { useContext, useMemo, useCallback } from "react";
import { WorkflowContext } from "../../context/WorkflowContext";
import { useEdges, useNodes, type Node } from "@xyflow/react";
import type { NodeData } from "../../components/nodes/BaseNode";
import { getIncomingFiles } from "../../utils/workflowConnections";

export const useOperatorPanel = (
  node: Node<NodeData>,
  onSave: (nodeId: string, data: Partial<NodeData>) => void
) => {
  // The workflow's own connections where there is one: the canvas hands React Flow none while the
  // metro map is shown (Canvas.tsx).
  const storeEdges = useEdges();
  const edges = useContext(WorkflowContext)?.edges ?? storeEdges;
  const nodes = useNodes<Node<NodeData>>();

  const incomingFiles = useMemo(() => {
    return getIncomingFiles(node.id, edges, nodes);
  }, [edges, nodes, node.id]);

  const handleDataChange = useCallback(
    <K extends keyof NodeData>(field: K, value: NodeData[K]) => {
      onSave(node.id, { [field]: value });
    },
    [node.id, onSave]
  );

  return {
    incomingFiles,
    handleDataChange,
  };
};
