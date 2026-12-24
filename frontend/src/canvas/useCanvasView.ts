// The open workflow's view (the Editor, or a read-only graph of its code) and,
// in the editor, the connections its code makes that the canvas doesn't
// show (computed from its generated script) and a frame around each group.

import type { Edge, Node } from "@xyflow/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { logActivity } from "../activity/activityLog";
import { codeSignature } from "../analysis/analysis";
import { lineOwners } from "../analysis/scriptLines";
import type { NodeData } from "../components/nodes/BaseNode";
import { generateNextflowScriptWithNames } from "../generators/core/generateNextflowScript";
import type { WorkflowProblem } from "../pages/workflow/workflowCheck";
import {
  branchEdges,
  branchLanes,
  type CanvasView,
  type CodeConnection,
  codeConnectionEdge,
  conditionalEdge,
  codeConnections,
  groupFrames,
  keepUnchanged,
  markDistant,
  throughChannelCode,
  unconnectedCode,
  withReason,
} from "./canvasViews";
import { foldedGroups, foldedView } from "../groups/folding";
import { groupParentsOf } from "../groups/groups";

const NONE: CodeConnection[] = [];
const NO_IDS = new Set<string>();

const label = (nodes: Node<NodeData>[], id: string) => {
  const node = nodes.find((entry) => entry.id === id);
  return String(node?.data.label || node?.type || id);
};

/** A connection made in code, as a note in the workflow check: the code is right, the canvas only draws it otherwise. */
export const codeConnectionProblem = (
  connection: CodeConnection,
  nodes: Node<NodeData>[],
): WorkflowProblem => ({
  id: `code:${connection.from}->${connection.to}`,
  level: "note",
  nodeId: connection.in,
  message:
    connection.kind === "calls"
      ? `The code of “${label(nodes, connection.in)}” calls “${label(nodes, connection.to)}”, which the canvas doesn't connect to it (dashed line).`
      : `The code of “${label(nodes, connection.in)}” reads “${label(nodes, connection.from)}”, which the canvas doesn't connect to it (dashed line).`,
});

export const useCanvasView = (
  nodes: Node<NodeData>[],
  edges: Edge[],
  workflowName: string,
  {
    showCodeConnections = true,
    stepIn = null,
    groups = true,
    hideChannelCode = false,
  }: {
    /** Channel code hidden (#315): steps connected straight through it, dashed. */
    hideChannelCode?: boolean;
    showCodeConnections?: boolean;
    /** Groups drawn (frames, folded groups); off: only their steps (Global Settings → Features). */
    groups?: boolean;
    /** The group stepped into: only its steps show (#313). */
    stepIn?: string | null;
  } = {},
) => {
  const [view, setViewState] = useState<CanvasView>("editor");
  const signature = useMemo(() => codeSignature(nodes, edges), [nodes, edges]);

  // From the code, so only when the code changes (not on a drag).
  const latest = useRef({ nodes, edges });
  latest.current = { nodes, edges };
  // biome-ignore lint/correctness/useExhaustiveDependencies: recomputed when the code changes, read from the latest nodes.
  const connections = useMemo(() => {
    const current = latest.current;
    try {
      const { script, names } = generateNextflowScriptWithNames(
        current.nodes,
        current.edges,
        workflowName || "workflow",
        "results",
      );
      return codeConnections(
        current.nodes,
        current.edges,
        script,
        names,
        lineOwners(script, names, current.nodes),
      );
    } catch {
      // A loop: the workflow check says so; no code to read.
      return [];
    }
  }, [signature, workflowName]);
  const shown = showCodeConnections ? connections : NONE;

  // An edit (anything that changes the code) goes back to the editor, where it can be made.
  const lastSignature = useRef(signature);
  useEffect(() => {
    if (signature !== lastSignature.current && view !== "editor")
      setViewState("editor");
    lastSignature.current = signature;
  }, [signature, view]);

  const setView = (next: CanvasView) => {
    setViewState(next);
    logActivity("canvas.viewChanged", { view: next });
  };

  // The editor's nodes and edges (the graph views draw the analysis instead).
  // Branches (if/else): a lane around each arm, lines to its steps and from its parameters.
  // What is drawn anew stays the same object where it didn't change (React Flow keeps its measure).
  const [keepFrames] = useState(keepUnchanged);
  const [keepDrawn] = useState(keepUnchanged);
  const [keepConditional] = useState(keepUnchanged);
  const [keepFolded] = useState(keepUnchanged);
  const display = useMemo(() => {
    const drawn = keepDrawn([...shown.map(codeConnectionEdge), ...branchEdges(nodes)]);
    // Connections that hold in one arm only: dashed, in its color.
    const shownEdges = edges.some((edge) => (edge.data as { when?: unknown } | undefined)?.when)
      ? keepConditional(edges.map((edge) => conditionalEdge(edge, nodes)))
      : edges;
    const allEdges = drawn.length > 0 ? [...shownEdges, ...drawn] : shownEdges;
    // Channel code nothing connects to: says why (it makes no channel, or nothing reads it).
    const unconnected = unconnectedCode(nodes, allEdges);
    const own = unconnected.size > 0 ? nodes.map((node) => withReason(node, unconnected.get(node.id))) : nodes;
    // Channel code hidden: its nodes and their connections, steps connected through it instead.
    const through = hideChannelCode ? throughChannelCode(nodes, edges, shown) : null;
    const code = through?.hidden ?? NO_IDS;
    const base = code.size > 0 ? own.map((node) => (code.has(node.id) ? { ...node, hidden: true } : node)) : own;
    const baseEdges =
      code.size > 0 && through
        ? [
            ...allEdges.map((edge) => (code.has(edge.source) || code.has(edge.target) ? { ...edge, hidden: true } : edge)),
            ...through.edges,
          ]
        : allEdges;
    // Folded groups as one node; stepped into a group, only its steps.
    const folded = groups
      ? foldedView(base, baseEdges, stepIn)
      : { nodes: base, folds: [], hidden: NO_IDS, edges: baseEdges };
    const visible =
      folded.hidden.size + code.size > 0 ? nodes.filter((node) => !folded.hidden.has(node.id) && !code.has(node.id)) : nodes;
    const parents = groups ? groupParentsOf(nodes) : null;
    const open = stepIn !== null && (parents?.has(stepIn) ?? false);
    const foldedNow = open ? null : foldedGroups(nodes);
    // A group in a folded group is inside its folded node; stepped into a group, the groups in it are open too.
    const pathOf = (group: string) => [...(parents?.get(group) ?? []), group];
    const frames = keepFrames([
      ...(groups
        ? groupFrames(
            nodes,
            open
              ? (group) => pathOf(group).includes(stepIn as string)
              : foldedNow?.size
                ? (group) => !pathOf(group).some((name) => foldedNow.has(name))
                : undefined,
            code,
          )
        : []),
      ...branchLanes(visible),
      ...folded.folds,
    ]);
    // Lines between steps far apart: faint.
    const finalEdges = markDistant(folded.edges, folded.nodes);
    return {
      nodes: frames.length > 0 ? [...frames, ...folded.nodes] : folded.nodes,
      edges: finalEdges === allEdges ? allEdges : keepFolded(finalEdges),
    };
  }, [nodes, edges, shown, stepIn, groups, hideChannelCode, keepFrames, keepDrawn, keepConditional, keepFolded]);

  // The messages follow the connections (labels from the latest nodes).
  const problems = useMemo(
    () =>
      shown.map((connection) =>
        codeConnectionProblem(connection, latest.current.nodes),
      ),
    [shown],
  );

  return {
    view,
    setView,
    nodes: display.nodes,
    edges: display.edges,
    connections: shown,
    problems,
  };
};
