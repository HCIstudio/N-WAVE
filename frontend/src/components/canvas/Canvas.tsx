import ConnectionLine from "./ConnectionLine";
import React, { type FC, type RefObject, useLayoutEffect, useEffect, useRef } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  ConnectionMode,
  useNodesInitialized,
  useOnViewportChange,
  useStore,
} from "@xyflow/react";
import type {
  Edge,
  Node,
  OnNodesChange,
  OnEdgesChange,
  OnConnect,
  OnConnectEnd,
  OnConnectStart,
  IsValidConnection,
  OnNodeDrag,
} from "@xyflow/react";

import CustomControls, { type HistoryControls } from "./CustomControls";
import CanvasMinimap from "./CanvasMinimap";
import { useFeature } from "../../settings/useFeatures";
import CustomEdge from "./CustomEdge";
import DerivedEdge from "./DerivedEdge";
import BaseNode from "../nodes/BaseNode";
import NoteNode from "../nodes/note/NoteNode";
import FileInputNode from "../nodes/input/FileInputNode";
import OutputDisplayNode from "../nodes/output/OutputDisplayNode";
import OperatorNode from "../nodes/OperatorNode";
import ProcessNode from "../nodes/process/ProcessNode";
import { GroupFoldNode, GroupFrameNode } from "./GroupNodes";
import BranchNode from "../nodes/BranchNode";
import { BranchLaneNode } from "./BranchLane";

const nodeTypes = {
  default: BaseNode,
  fileInput: FileInputNode,
  samplesheet: BaseNode,
  parameters: BaseNode,
  channelOperator: BaseNode,
  pipeline: BaseNode,
  note: NoteNode,
  outputDisplay: OutputDisplayNode,
  filter: OperatorNode,
  operator: OperatorNode,
  process: ProcessNode,
  // Groups of steps (#221): a frame around their steps.
  groupFrame: GroupFrameNode,
  // A folded group (#313): one node, opened with Step in.
  groupFold: GroupFoldNode,
  // Branches (if/else): the branch, and a lane around each arm's steps.
  branch: BranchNode,
  branchLane: BranchLaneNode,
};

const edgeTypes = {
  default: CustomEdge,
  custom: CustomEdge,
  // Drawn by N-WAVE, not by the user: connections made in code.
  derived: DerivedEdge,
};

interface CanvasProps {
  nodes: Node[];
  edges: Edge[];
  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  isValidConnection: IsValidConnection;
  onNodeDoubleClick: (event: React.MouseEvent, node: Node) => void;
  /** Enter on the node that has the focus: opens it, as a double-click does. */
  onNodeOpen?: (node: Node) => void;
  onNodeDragStart: OnNodeDrag;
  onNodeDrag: OnNodeDrag;
  onNodeDragStop: OnNodeDrag;
  onConnectStart: OnConnectStart;
  onConnectEnd: OnConnectEnd;
  /** Undo and redo buttons in the control bar. */
  history?: HistoryControls;
  /** Opens the keyboard shortcuts overview. */
  onShowShortcuts?: () => void;
  /** Zooms to the step that failed in the last run; none: nothing failed. */
  onZoomToFailed?: () => void;
}

/**
 * Fits the view once the canvas's first nodes all have their size. React
 * Flow's own `fitView` fits on its first measurement, which can come before
 * all nodes are measured (each node asks for one as it mounts).
 */
// Checked on what was measured: React Flow's plain check waits for the nodes to
// come back with their sizes, which a group's frame (drawn, not kept) never does.
const MEASURED = { includeHiddenNodes: true };
const useFitViewWhenMeasured = () => {
  const nodesInitialized = useNodesInitialized(MEASURED);
  const fitWhole = useFitWhole();
  const fitted = useRef(false);
  useEffect(() => {
    if (!nodesInitialized || fitted.current) return;
    fitted.current = true;
    void fitWhole();
  }, [nodesInitialized, fitWhole]);
  // A large workflow draws only the nodes in view (onlyRenderVisibleElements): where none is in the
  // first view, none is measured. Fitted by where they are, they come into view and are measured.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (fitted.current) return;
      fitted.current = true;
      void fitWhole();
    }, 600);
    return () => window.clearTimeout(timer);
  }, [fitWhole]);
};

import { useFitWhole } from "./useFitWhole";
import { FAR_ZOOM } from "./zoomLevel";
import MetroLayer from "./MetroLayer";
import CanvasPerformance from "./CanvasPerformance";
import { showsMap, useMetroMode } from "../../canvas/metroView";

export { FAR_ZOOM };

/** From this many nodes on, the canvas leaves out what is out of view, and draws its lines solid (index.css). */
export const LARGE_WORKFLOW = 150;

/** While the metro map is shown, React Flow gets no connections: the map draws them (MetroLayer). */
const NO_EDGES: Edge[] = [];

/**
 * Tells the canvas's styles how far it is zoomed: `data-zoom="far"` on
 * `target` (no React render of the nodes). Set only when it changes: any
 * change there restyles every node and connection.
 */
const ZoomLevel: FC<{ target: RefObject<HTMLDivElement | null>; map: boolean }> = ({ target, map }) => {
  // The metro map chosen for every zoom (metroView.ts): drawn as zoomed far out.
  const far = useStore((state) => map || state.transform[2] < FAR_ZOOM);
  useLayoutEffect(() => {
    const element = target.current;
    if (element) element.dataset.zoom = far ? "far" : "near";
  }, [target, far]);
  return null;
};

/**
 * Marks `target` with `data-moving` while the view pans or zooms, so the
 * styles can draw a cheaper canvas meanwhile (index.css): dashed lines are
 * slow to draw, and a large pipeline has hundreds of them.
 */
const Moving: FC<{ target: RefObject<HTMLDivElement | null> }> = ({ target }) => {
  useOnViewportChange({
    onStart: () => {
      if (target.current) target.current.dataset.moving = "";
    },
    onEnd: () => {
      if (target.current) delete target.current.dataset.moving;
    },
  });
  return null;
};

const Canvas: FC<CanvasProps> = ({
  nodes,
  edges,
  onNodesChange,
  onEdgesChange,
  onConnect,
  isValidConnection,
  onNodeDoubleClick,
  onNodeOpen,
  onNodeDragStart,
  onNodeDrag,
  onNodeDragStop,
  onConnectStart,
  onConnectEnd,
  history,
  onShowShortcuts,
  onZoomToFailed,
}) => {
  const reactFlowWrapper = React.useRef<HTMLDivElement>(null);
  useFitViewWhenMeasured();
  // Switched on or off for everyone in Global Settings → Features.
  const minimapOn = useFeature("minimap");
  // Zoomed far out, a metro map (MetroLayer); the styles leave out the steps' boxes and lines then.
  const metroOn = useFeature("metroMap");
  // The canvas's bar chooses: the map by zoom, at every zoom, or never (metroView.ts).
  const metroMode = useMetroMode();
  const mapShown = metroOn && metroMode !== "steps";
  // Shown now: React Flow would work out every hidden connection at each step of a pan or zoom.
  const mapNow = useStore((state) => mapShown && showsMap(state.transform[2], metroMode, FAR_ZOOM));
  const large = nodes.length > LARGE_WORKFLOW;
  // Global Settings → Features, off by default: frame rate and what is simplified, on the canvas.
  const performanceOn = useFeature("canvasPerformance");
  const hidden = performanceOn ? nodes.filter((node) => node.hidden).length : 0;

  return (
    <div
      className="canvas-zoom grow h-full"
      ref={reactFlowWrapper}
      data-metro={mapShown ? "" : undefined}
      data-large={large ? "" : undefined}
    >
      <ReactFlow
        nodes={nodes}
        edges={mapNow ? NO_EDGES : edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeDoubleClick={onNodeDoubleClick}
        onKeyDown={(event) => {
          // On the node itself (reached with Tab), not in a field inside it.
          const target = event.target as HTMLElement;
          if (event.key !== "Enter" || !onNodeOpen || !target.classList.contains("react-flow__node")) return;
          const node = nodes.find((candidate) => candidate.id === target.dataset.id);
          if (node) onNodeOpen(node);
        }}
        onNodeDragStart={onNodeDragStart}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        connectionMode={ConnectionMode.Loose}
        connectionLineComponent={ConnectionLine}
        deleteKeyCode={["Backspace", "Delete"]}
        className="bg-background"
        // Imported pipelines can have hundreds of steps: fit them all.
        minZoom={0.01}
        // A large pipeline zooms and pans faster with only what is in view in
        // the page. Not for small ones: a step added out of view should be there.
        onlyRenderVisibleElements={large}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={12} size={1} />
        <ZoomLevel target={reactFlowWrapper} map={mapShown && metroMode === "map"} />
        <Moving target={reactFlowWrapper} />
        {mapShown && <MetroLayer target={reactFlowWrapper} edges={edges} />}
        <CustomControls
          history={history}
          onShowShortcuts={onShowShortcuts}
          onZoomToFailed={onZoomToFailed}
        />
        {minimapOn && <CanvasMinimap />}
        {performanceOn && (
          <CanvasPerformance
            target={reactFlowWrapper}
            load={{ nodes: nodes.length, hidden, edges: edges.length, large, largeFrom: LARGE_WORKFLOW, map: mapNow, minimap: minimapOn }}
          />
        )}
      </ReactFlow>
    </div>
  );
};

export default Canvas;
