import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type FC,
  type PropsWithChildren,
} from "react";
import {
  addEdge,
  applyNodeChanges,
  type Edge,
  type Node,
  type OnNodesChange,
  type OnEdgesChange,
  type OnConnect,
  type OnConnectEnd,
  type OnConnectStart,
  type Connection,
  type FinalConnectionState,
  type IsValidConnection,
  type NodeChange,
  type XYPosition,
  useEdgesState,
  useReactFlow,
} from "@xyflow/react";
import type { NodeData } from "../components/nodes/BaseNode";
import { isNodeDataPatchNoop } from "../utils/nodeData";
import { isDrawnNode } from "../canvas/canvasViews";
import { FOLD_PREFIX, foldMoveTargets } from "../groups/folding";
import type { ToastType } from "../components/common";
import { validateConnectionWithNodeDefinitions } from "../registry";
import { connectionLimitMessage } from "../registry/portArity";
import { cycleThroughConnection, describeCycle } from "../registry/workflowCycles";
import { logActivity } from "../activity/activityLog";
import { armProblem } from "../branches/branches";

/** Why a connection can't be made (shown, and recorded in verbose mode), or null when it can. */
export const connectionProblem = (
  connection: Connection,
  nodes: Node<NodeData>[],
  edges: Edge[],
): string | null => {
  const sourceNode = connection.source ? nodes.find((node) => node.id === connection.source) : undefined;
  const targetNode = connection.target ? nodes.find((node) => node.id === connection.target) : undefined;
  // From a branch's exit: the node goes into that arm (no data flows).
  if (sourceNode?.type === "branch") {
    if (!targetNode) return "Draw the line to a step.";
    if (connection.targetHandle !== "branch") return "A branch's line goes to the top of a step, not to its data ports.";
    return armProblem(sourceNode.id, targetNode, nodes);
  }
  if (connection.targetHandle === "branch") return "Only a branch's exit puts a step in an arm: draw from the Branch node.";
  const validation = validateConnectionWithNodeDefinitions({ connection, sourceNode, targetNode, nodes, edges });
  if (!validation.valid) return validation.message || "Invalid connection.";
  // Channels flow one way: a connection back into its own path is a loop.
  const loop = cycleThroughConnection(connection, edges);
  if (loop) {
    return `This connection would make a loop (${describeCycle(loop, nodes)}). A step's output can't come back to its own input; use a new node instead.`;
  }
  // Most inputs take one connection; a second would be left out of the run.
  return connectionLimitMessage(connection, targetNode, edges, nodes);
};

/** What verbose mode records when a connection was dropped on an input that refused it. */
export const rejectedConnection = (
  state: Pick<FinalConnectionState, "isValid" | "fromHandle" | "toHandle">,
  nodes: Node<NodeData>[],
  edges: Edge[],
): Record<string, unknown> | null => {
  if (state.isValid !== false || !state.fromHandle || !state.toHandle) return null;
  // A drag can start from an input as well as from an output.
  const [source, target] =
    state.fromHandle.type === "source" ? [state.fromHandle, state.toHandle] : [state.toHandle, state.fromHandle];
  const connection: Connection = {
    source: source.nodeId,
    sourceHandle: source.id ?? null,
    target: target.nodeId,
    targetHandle: target.id ?? null,
  };
  return {
    ...connection,
    reason: connectionProblem(connection, nodes, edges) ?? "Not a valid connection.",
  };
};

interface ToastState {
  message: string;
  type: ToastType;
  key: number;
}

interface IWorkflowContext {
  nodes: Node<NodeData>[];
  edges: Edge[];
  toast: ToastState | null;
  closeToast: () => void;
  isDirty: boolean;
  setIsDirty: React.Dispatch<React.SetStateAction<boolean>>;
  setNodes: React.Dispatch<React.SetStateAction<Node<NodeData>[]>>;
  setEdges: React.Dispatch<React.SetStateAction<Edge[]>>;
  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  onConnectStart: OnConnectStart;
  onConnectEnd: OnConnectEnd;
  isValidConnection: IsValidConnection;
  updateNodeData: (nodeId: string, data: Partial<NodeData>) => void;
  showToast: (message: string, type: ToastType) => void;
}

export const WorkflowContext = createContext<IWorkflowContext | undefined>(
  undefined
);

/** Whether a change is the user's: selecting a node, or React Flow measuring it as it shows, isn't worth saving. */
const isEdit = (change: NodeChange): boolean =>
  change.type === "dimensions" ? change.resizing !== undefined : change.type !== "select";

/**
 * Access the workflow context. Throws if used outside a WorkflowProvider, which
 * lets consumers use the value without null checks or non-null assertions.
 */
export const useWorkflowContext = (): IWorkflowContext => {
  const context = useContext(WorkflowContext);
  if (!context) {
    throw new Error(
      "useWorkflowContext must be used within a WorkflowProvider"
    );
  }
  return context;
};

export const WorkflowProvider: FC<PropsWithChildren> = ({ children }) => {
  const [nodes, setNodes] = useState<Node<NodeData>[]>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { getNodes, getEdges } = useReactFlow();

  const onNodesChange: OnNodesChange = useCallback(
    (changes) => {
      // Frames and lanes are drawn from the nodes, not kept: their sizes
      // (measured as they show) change nothing, and would only redraw them.
      const own = changes.filter((change) => change.type === "add" || !isDrawnNode(change.id));
      // A folded group's node moves its steps (it sits at their top left).
      const folds = changes.filter(
        (change): change is NodeChange & { type: "position"; id: string } =>
          change.type === "position" && change.id.startsWith(FOLD_PREFIX) && Boolean(change.position),
      );
      if (own.length === 0 && folds.length === 0) return;
      setNodes((nds) => {
        const moved = folds.flatMap((change) =>
          foldMoveTargets(nds, change.id.slice(FOLD_PREFIX.length), change.position as XYPosition).map(
            ({ id, position }): NodeChange => ({ type: "position", id, position, dragging: change.dragging }),
          ),
        );
        return applyNodeChanges([...own, ...moved], nds);
      });
      if (folds.length > 0 || own.some(isEdit)) setIsDirty(true);
    },
    []
  );

  // The newest message replaces the one showing (a refused connection right
  // after another notice still says why); the same message again is ignored,
  // since React Flow checks a connection repeatedly while it is dragged.
  const showToast = useCallback((message: string, type: ToastType) => {
    setToast((current) =>
      current?.message === message && current.type === type
        ? current
        : { message, type, key: Date.now() }
    );
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 10000);
  }, []);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const isValidConnection: IsValidConnection = useCallback(
    (edgeOrConnection: Edge | Connection) => {
      // React Flow also checks existing edges (when one is reconnected).
      const connection: Connection = {
        source: edgeOrConnection.source,
        target: edgeOrConnection.target,
        sourceHandle: edgeOrConnection.sourceHandle ?? null,
        targetHandle: edgeOrConnection.targetHandle ?? null,
      };
      const currentNodes = getNodes();
      const currentEdges = getEdges();
      // A branch's line passing its own exits, or other steps' data ports (greyed out while it is
      // drawn): not a connection anyone means, so no message. A line from a data port to a step's
      // arm point is the same the other way round.
      const from = currentNodes.find((node) => node.id === connection.source);
      if (from?.type === "branch" && (connection.target === connection.source || connection.targetHandle !== "branch")) return false;
      if (from?.type !== "branch" && connection.targetHandle === "branch") return false;
      const problem = connectionProblem(connection, currentNodes, currentEdges);
      if (problem) {
        showToast(problem, "error");
        return false;
      }
      return true;
    },
    [getNodes, getEdges, showToast]
  );

  const onConnect: OnConnect = useCallback(
    (params) => {
      // A line from a branch's exit puts the node in that arm.
      const source = getNodes().find((node) => node.id === params.source);
      if (source?.type === "branch" && params.target && params.sourceHandle) {
        const branch = { id: source.id, arm: params.sourceHandle };
        setNodes((current) => current.map((node) => (node.id === params.target ? { ...node, data: { ...node.data, branch } } : node)));
        setIsDirty(true);
        logActivity("branch.armChanged", { branch: source.id, arm: params.sourceHandle, node: params.target });
        return;
      }
      const targetIncomingCount = params.target
        ? getEdges().filter((edge) => edge.target === params.target).length
        : 0;
      const newEdge: Edge = {
        ...params,
        // Handles keep two edges between the same nodes apart.
        id: [
          "e",
          params.source || "N/A",
          params.sourceHandle,
          params.target || "N/A",
          params.targetHandle,
        ]
          .filter(Boolean)
          .join("-"),
        type: "default",
        data: {
          order: targetIncomingCount,
        },
      };
      setEdges((els) => addEdge(newEdge, els));
      setIsDirty(true);
    },
    [getEdges, getNodes, setEdges]
  );

  const updateNodeData = useCallback(
    (nodeId: string, data: Partial<NodeData>) => {
      setNodes((currentNodes) => {
        // Returning the same array makes React skip the update, which breaks
        // the write-back loops of nodes that save derived data on every render.
        const targetNode = currentNodes.find((node) => node.id === nodeId);
        if (!targetNode || isNodeDataPatchNoop(targetNode.data, data)) {
          return currentNodes;
        }
        // Mark dirty only for real changes (repeating this is harmless if the
        // updater runs twice in StrictMode).
        setIsDirty(true);

        const updatedNodes = currentNodes.map((node) => {
          if (node.id === nodeId) {
            return { ...node, data: { ...node.data, ...data } };
          }
          return node;
        });

        // Propagate data to connected nodes
        const currentEdges = getEdges();
        const updatedNode = updatedNodes.find((n) => n.id === nodeId);

        if (updatedNode) {
          // Find all edges coming from this node
          const outgoingEdges = currentEdges.filter(
            (edge) => edge.source === nodeId
          );

          // Special handling for zip/html outputs
          if (updatedNode.data.zipOutput || updatedNode.data.htmlOutput) {
            for (const edge of outgoingEdges) {
              const targetNode = updatedNodes.find((n) => n.id === edge.target);
              if (targetNode?.type === "outputDisplay") {
                // Determine which output we're connected to
                let outputData = null;
                if (edge.sourceHandle === "zip" && updatedNode.data.zipOutput) {
                  outputData = {
                    files: [
                      {
                        name: updatedNode.data.zipOutput.fileName,
                        content: updatedNode.data.zipOutput.content,
                        size: updatedNode.data.zipOutput.content.length,
                        fileType: "zip",
                      },
                    ],
                  };
                } else if (
                  edge.sourceHandle === "html" &&
                  updatedNode.data.htmlOutput
                ) {
                  outputData = {
                    files: [
                      {
                        name: updatedNode.data.htmlOutput.fileName,
                        content: updatedNode.data.htmlOutput.content,
                        size: updatedNode.data.htmlOutput.content.length,
                        fileType: "html",
                      },
                    ],
                  };
                }

                if (outputData) {
                  // Update the target node in the array
                  const targetIndex = updatedNodes.findIndex(
                    (n) => n.id === edge.target
                  );
                  if (targetIndex !== -1) {
                    updatedNodes[targetIndex] = {
                      ...updatedNodes[targetIndex],
                      data: {
                        ...updatedNodes[targetIndex].data,
                        ...outputData,
                      },
                    };
                  }
                }
              }
            }
          }

          // Force downstream nodes to refresh when file inputs change
          if (updatedNode.type === "fileInput" && data.files) {
            // Add a timestamp to force re-renders of downstream nodes
            const timestamp = Date.now();

            // Find all downstream nodes (recursively)
            const findDownstreamNodes = (
              sourceId: string,
              visited = new Set<string>()
            ): string[] => {
              if (visited.has(sourceId)) return [];
              visited.add(sourceId);

              const directTargets = currentEdges
                .filter((edge) => edge.source === sourceId)
                .map((edge) => edge.target);

              const allDownstream = [...directTargets];
              for (const target of directTargets) {
                allDownstream.push(...findDownstreamNodes(target, visited));
              }

              return allDownstream;
            };

            const downstreamNodeIds = findDownstreamNodes(nodeId);

            // Update all downstream nodes with a refresh timestamp
            for (const downstreamId of downstreamNodeIds) {
              const nodeIndex = updatedNodes.findIndex(
                (n) => n.id === downstreamId
              );
              if (nodeIndex !== -1) {
                updatedNodes[nodeIndex] = {
                  ...updatedNodes[nodeIndex],
                  data: {
                    ...updatedNodes[nodeIndex].data,
                    _refreshTimestamp: timestamp,
                  },
                };
              }
            }
          }
        }

        return updatedNodes;
      });
    },
    [getEdges]
  );

  const onConnectStart: OnConnectStart = () => {
    // This logic can be simplified or removed if not causing issues,
    // as isValidConnection now handles the primary validation.
  };

  // Verbose mode: a connection dropped on an input that refuses it.
  const onConnectEnd: OnConnectEnd = (_event, connectionState) => {
    const rejected = rejectedConnection(connectionState, getNodes(), getEdges());
    if (rejected) logActivity("connection.rejected", rejected);
  };

  const closeToast = () => {
    clearTimeout(toastTimer.current);
    setToast(null);
  };

  const value: IWorkflowContext = {
    nodes,
    edges,
    toast,
    closeToast,
    isDirty,
    setIsDirty,
    setNodes,
    setEdges,
    onNodesChange,
    onEdgesChange,
    onConnect,
    onConnectStart,
    onConnectEnd,
    isValidConnection,
    updateNodeData,
    showToast,
  };

  return (
    <WorkflowContext.Provider value={value}>
      {children}
    </WorkflowContext.Provider>
  );
};
