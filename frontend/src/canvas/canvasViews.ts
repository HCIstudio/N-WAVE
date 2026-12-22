// The canvas's views, and what the editor draws besides the workflow's nodes:
//   - the Editor; the Specification graph and the Process dependency graph,
//     read-only views of the code (analysis/graphViews.ts, BioFlow-Insight);
//   - "connections made in code": code in a node (channel operator code, an
//     imported block, a custom workflow) that calls a step or reads a
//     node's channel the canvas doesn't connect to it, drawn dashed;
//   - a frame around each group of steps (#221).

import type { Edge, Node } from "@xyflow/react";
import { armStyle } from "../branches/armStyles";
import { armLabel, branchChain, branchConditions, branchesOf, edgeWhen, edgeWhenAfter, isBranchNode, paramsRead } from "../branches/branches";
import { getNodeParameters } from "../registry/params";
import type { LineOwners } from "../analysis/scriptLines";
import { drawnGroupColorsOf, drawnGroupOf, drawnGroupsOf, groupParentsOf, groupTitle } from "../groups/groups";
import { maskSource, topLevelItems } from "../workflows/import/nextflowSource";

export type CanvasView = "editor" | "specification" | "dependencies";

export interface CodeConnection {
  /** Where data comes from, and the node it reaches through code. */
  from: string;
  to: string;
  /** The node whose code makes the connection. */
  in: string;
  /** How: the node's code calls the step, or reads its output or channel. */
  kind: "calls" | "reads";
}

/** Nodes that aren't steps of their own: their names in code are no connection. */
const NOT_CONNECTED_BY_NAME = new Set(["parameters", "note"]);

/**
 * The connections the generated code makes that the canvas doesn't show.
 * `names` is each node's name in the script, `owners` which node wrote
 * each line (src/analysis/scriptLines.ts).
 */
export const codeConnections = (
  nodes: Node[],
  edges: Edge[],
  script: string,
  names: Map<string, string>,
  owners: LineOwners,
): CodeConnection[] => {
  const types = new Map(nodes.map((node) => [node.id, String(node.type)]));
  const byName = new Map<string, string>();
  for (const [nodeId, name] of names) {
    if (
      !NOT_CONNECTED_BY_NAME.has(types.get(nodeId) ?? "") &&
      !byName.has(name)
    )
      byName.set(name, nodeId);
  }
  const connected = new Set(
    edges.flatMap((edge) => [
      `${edge.source}|${edge.target}`,
      `${edge.target}|${edge.source}`,
    ]),
  );
  // A branch's code names its own steps (it chooses them): shown by its lines to them.
  for (const node of nodes) {
    const branch = (node.data as { branch?: { id?: unknown } } | undefined)?.branch;
    if (typeof branch?.id === "string") connected.add(`${branch.id}|${node.id}`).add(`${node.id}|${branch.id}`);
  }
  // A channel an arm passes on is read in the branch's code: shown by the connection that holds in that arm.
  for (const edge of edges) {
    const when = (edge.data as { when?: { id?: unknown } } | undefined)?.when;
    if (typeof when?.id === "string") connected.add(`${when.id}|${edge.source}`).add(`${edge.source}|${when.id}`);
  }
  // Channel code the script writes into the step it feeds: what it reads, that step reads.
  const hasCode = new Set(nodes.filter((node) => String((node.data as { channelOperatorCode?: unknown } | undefined)?.channelOperatorCode ?? "").trim()).map((node) => node.id));
  for (const into of edges) {
    if (!hasCode.has(into.target)) continue;
    for (const out of edges) {
      if (out.source === into.target) connected.add(`${into.source}|${out.target}`).add(`${out.target}|${into.source}`);
    }
  }
  // A step's setting written as code (`pre_help_text`) reads that channel: shown in its settings.
  for (const node of nodes) {
    const data = node.data as { nfcoreExpressions?: string[]; nfcoreValues?: Record<string, unknown> };
    for (const setting of data.nfcoreExpressions ?? []) {
      for (const [name] of String(data.nfcoreValues?.[setting] ?? "").matchAll(/(?<![.\w$])[A-Za-z_]\w*/g)) {
        const other = byName.get(name);
        if (other) connected.add(`${node.id}|${other}`).add(`${other}|${node.id}`);
      }
    }
  }
  const found = new Map<string, CodeConnection>();
  // Masked (no strings or comments), with the script's own line breaks:
  // masking blanks those inside multi-line strings.
  const masked = maskSource(script);
  const lines = Array.from(masked, (char, index) =>
    script[index] === "\n" ? "\n" : char,
  )
    .join("")
    .split("\n");
  // A process's own code (its inputs, its script) names nothing of the canvas;
  // nor does a subworkflow's that is one step (its takes and steps are its own),
  // a function's (it can't see the workflow's channels) or an include.
  const stepNames = new Set(names.values());
  const inProcess = new Set<number>();
  const groupWorkflows = new Set<string>();
  for (const item of topLevelItems(script)) {
    if (item.kind === "workflow" && item.name && !stepNames.has(item.name)) groupWorkflows.add(item.name);
    const own = item.kind === "process" || item.kind === "function" || item.kind === "include" || (item.kind === "workflow" && item.name && stepNames.has(item.name));
    if (!own) continue;
    const first = script.slice(0, item.start).split("\n").length;
    const last = script.slice(0, item.end).split("\n").length;
    for (let line = first; line <= last; line += 1) inProcess.add(line);
  }
  const written = script.split("\n");
  const labelOf = new Map(nodes.map((node) => [node.id, String((node.data as { label?: unknown } | undefined)?.label ?? "")]));
  const codeOf = new Map(nodes.map((node) => [node.id, String((node.data as { channelOperatorCode?: unknown }).channelOperatorCode ?? "")]));
  // A closure's parameters (`{ meta, file -> …}`) are its own, whatever node has the name.
  const params = new Map<string, Set<string>>();
  for (const [line, lineOwner] of owners) {
    for (const closure of (lines[line - 1] ?? "").matchAll(/\{\s*([A-Za-z_][\w\s,]*?)\s*->/g)) {
      const own = params.get(lineOwner) ?? new Set<string>();
      for (const name of closure[1].split(",")) own.add(name.trim());
      params.set(lineOwner, own);
    }
  }
  for (const [line, lineOwner] of owners) {
    if (inProcess.has(line)) continue;
    const text = lines[line - 1] ?? "";
    // A group's workflow called: its connections are the canvas's lines into the group.
    const called = text.match(/^\s*([A-Za-z_]\w*)\s*\(/);
    if (called && groupWorkflows.has(called[1])) continue;
    // `x = …`: x's node's code; `x = a.concat(b)`, x no node's and the line not in the
    // owner's code, is what N-WAVE writes to join channels after an if/else: nobody's code.
    const assigned = text.match(/^\s*([A-Za-z_]\w*)\s*=(?!=)/)?.[1];
    const assignedTo = assigned ? byName.get(assigned) : undefined;
    const join = /^\s*[A-Za-z_]\w*\s*=\s*[A-Za-z_][\w.]*(\s*\.\s*(concat|mix)\(\s*[A-Za-z_][\w.]*\s*\))*\s*$/.test(text);
    if (join && assigned && !assignedTo && !(codeOf.get(lineOwner) ?? "").includes((written[line - 1] ?? "").trim())) continue;
    const owner = assignedTo ?? lineOwner;
    for (const match of text.matchAll(/(?<![.\w$])([A-Za-z_]\w*)(\s*\()?/g)) {
      const other = byName.get(match[1]);
      if (!other || other === owner || connected.has(`${owner}|${other}`))
        continue;
      const after = text.slice((match.index ?? 0) + match[0].length);
      // A named argument (`sort: true`), a closure's parameter, a function called by a channel code's name.
      if (!match[2] && /^\s*:(?!:)/.test(after) && /(^\s*|[(,[]\s*)$/.test(text.slice(0, match.index))) continue;
      if (params.get(lineOwner)?.has(match[1])) continue;
      if (match[2] && hasCode.has(other)) continue;
      // `x = x_2` where both are the one channel (set in an if/else's arms): N-WAVE's join.
      if (join && labelOf.get(other) === labelOf.get(owner)) continue;
      // `x = …` sets the variable another node also sets: it reads nothing of it.
      if (!match[2] && /^\s*=(?!=)/.test(text.slice((match.index ?? 0) + match[0].length))) continue;
      // `B(…)` in A's code: A's code feeds B. `B.out`, B's channel: B feeds A.
      const calls = Boolean(match[2]);
      const connection: CodeConnection = calls
        ? { from: owner, to: other, in: owner, kind: "calls" }
        : { from: other, to: owner, in: owner, kind: "reads" };
      const key = `${connection.from}|${connection.to}`;
      if (!found.has(key)) found.set(key, connection);
    }
  }
  return [...found.values()];
};

/** The edge a code connection is drawn as: dashed, not editable. */
export const codeConnectionEdge = (connection: CodeConnection): Edge => ({
  id: `code:${connection.from}->${connection.to}`,
  source: connection.from,
  target: connection.to,
  type: "derived",
  deletable: false,
  selectable: false,
  focusable: false,
  data: { kind: "code", label: "Connected in code" },
});

/**
 * Whether a node is one the canvas draws around the workflow's steps (a
 * group's frame, a branch arm's lane), not one of the workflow's nodes.
 */
export const isDrawnNode = (id: string): boolean =>
  id.startsWith("frame:") || id.startsWith("lane:") || id.startsWith("fold:");

/**
 * Gives back each drawn node or edge as the object it was last time when
 * nothing about it changed. They are drawn anew on every change of the
 * workflow; a new object would make React Flow measure and redraw it again.
 */
export const keepUnchanged = () => {
  let kept = new Map<string, { key: string; item: unknown }>();
  return <T extends { id: string }>(items: T[]): T[] => {
    const next = new Map<string, { key: string; item: unknown }>();
    const result = items.map((item) => {
      const key = JSON.stringify(item);
      const before = kept.get(item.id);
      const entry = before?.key === key ? before : { key, item };
      next.set(item.id, entry);
      return entry.item as T;
    });
    kept = next;
    return result;
  };
};

/** What a group's frame shows. */
export interface GroupNodeData extends Record<string, unknown> {
  group: string;
  title: string;
  steps: string[];
  /** Its steps' node IDs: the frame counts what the workflow check found on them. */
  members: string[];
  /** Which of the group colors it has: groups side by side look different. */
  color: number;
}

const DEFAULT_SIZE = { width: 180, height: 90 };
const sizeOf = (node: Node) => ({
  width: node.measured?.width ?? node.width ?? DEFAULT_SIZE.width,
  height: node.measured?.height ?? node.height ?? DEFAULT_SIZE.height,
});
const stepLabels = (members: Node[]) => members.map((member) => String((member.data as { label?: unknown }).label || member.type));

/**
 * A frame behind each group's steps, with its name; only of the groups in `shown`, when given.
 * A group in another group has its frame inside the other's.
 */
export const groupFrames = (
  nodes: Node[],
  shown?: (group: string) => boolean,
  /** Steps not drawn (hidden channel code): the frame is around the others. */
  skip?: Set<string>,
): Node<GroupNodeData>[] => {
  // Around its Branch nodes too.
  const groups = drawnGroupsOf(nodes);
  const innermost = drawnGroupOf(nodes);
  const parents = groupParentsOf(nodes);
  const colors = drawnGroupColorsOf(nodes);
  const padding = 20;
  const header = 30;
  type Box = { left: number; top: number; right: number; bottom: number };
  const boxes = new Map<string, Box | null>();
  // Its own nodes', and its inner groups' frames, with room around them.
  const boxOf = (group: string): Box | null => {
    if (boxes.has(group)) return boxes.get(group) ?? null;
    boxes.set(group, null);
    const all = groups.get(group) ?? [];
    const own = all.filter((member) => innermost.get(member.id) === group && !skip?.has(member.id));
    const inner = [...groups.keys()].filter((other) => parents.get(other)?.at(-1) === group).map(boxOf).filter((box): box is Box => box !== null);
    const parts: Box[] = [
      ...own.map((member) => ({ left: member.position.x, top: member.position.y, right: member.position.x + sizeOf(member).width, bottom: member.position.y + sizeOf(member).height })),
      ...inner,
    ];
    if (parts.length === 0) return null;
    const box = {
      left: Math.min(...parts.map((part) => part.left)) - padding,
      top: Math.min(...parts.map((part) => part.top)) - padding - header,
      right: Math.max(...parts.map((part) => part.right)) + padding,
      bottom: Math.max(...parts.map((part) => part.bottom)) + padding,
    };
    boxes.set(group, box);
    return box;
  };
  return [...groups].flatMap(([group, all]) => {
    if (shown && !shown(group)) return [];
    const box = boxOf(group);
    if (!box) return [];
    const members = skip?.size ? all.filter((member) => !skip.has(member.id)) : all;
    const { left, top, right, bottom } = box;
    const frame: Node<GroupNodeData> = {
      id: `frame:${group}`,
      type: "groupFrame",
      position: { x: left, y: top },
      style: { width: right - left, height: bottom - top },
      width: right - left,
      height: bottom - top,
      // Behind the frames of the groups in it.
      zIndex: -1 - Math.max(0, ...[...parents.values()].filter((path) => path.includes(group)).map((path) => path.length - path.indexOf(group))),
      selectable: false,
      draggable: false,
      connectable: false,
      deletable: false,
      focusable: false,
      data: { group, title: groupTitle(group), steps: stepLabels(members.filter((member) => !isBranchNode(member))), members: members.map((member) => member.id), color: colors.get(group) ?? 0 },
    };
    return [frame];
  });
};

/** What a branch's lane shows: one arm of the branch, around its steps. */
export interface BranchLaneData extends Record<string, unknown> {
  arm: string;
  /** "if params.aligner == 'star'", "else if …", "else". */
  title: string;
  steps: string[];
}

/** An arm's title, with the condition it tests (the else: none of them holds). */
const armTitle = (conditions: string[], arm: string): string => {
  if (arm === "else") return conditions.length === 1 ? `else (not ${conditions[0]})` : "else (none of the above)";
  const index = arm === "if" ? 0 : Number(arm.slice("else-if-".length));
  return `${armLabel(arm)} ${conditions[index] ?? ""}`;
};

/**
 * A lane around each arm of each branch, around the arm's own nodes (a
 * nested branch's lanes are inside). Not part of the workflow.
 */
export const branchLanes = (nodes: Node[]): Node<BranchLaneData>[] => {
  const typed = nodes as Array<Node & { data: Record<string, unknown> }>;
  // Each node's branches, once.
  const chains = new Map(typed.map((node) => [node.id, branchChain(node, typed)]));
  return [...branchesOf(typed)].flatMap(([id, branch]) =>
    branch.arms.flatMap((arm) => {
      // The arm's nodes, those of its nested branches included.
      const members = typed.filter((node) => chains.get(node.id)?.some((link) => link.id === id && link.arm === arm));
      if (members.length === 0) return [];
      // Tight: two arms one row apart don't overlap.
      const side = 14;
      const header = 20;
      const below = 6;
      const left = Math.min(...members.map((member) => member.position.x)) - side;
      const top = Math.min(...members.map((member) => member.position.y)) - header;
      const right = Math.max(...members.map((member) => member.position.x + sizeOf(member).width)) + side;
      const bottom = Math.max(...members.map((member) => member.position.y + sizeOf(member).height)) + below;
      return [
        {
          id: `lane:${id}:${arm}`,
          type: "branchLane",
          position: { x: left, y: top },
          style: { width: right - left, height: bottom - top },
          width: right - left,
          height: bottom - top,
          zIndex: -1,
          selectable: false,
          draggable: false,
          connectable: false,
          deletable: false,
          focusable: false,
          data: { arm, title: armTitle(branch.conditions, arm), steps: stepLabels(members) },
        },
      ];
    }),
  );
};

/**
 * The lines a branch draws, not the user: from each arm to its own nodes, and
 * from the Parameters node it reads to the branch. Dashed, not editable.
 */
export const branchEdges = (nodes: Node[]): Edge[] => {
  const typed = nodes as Array<Node & { data: Record<string, unknown> }>;
  const edges: Edge[] = [];
  for (const [id, branch] of branchesOf(typed)) {
    for (const arm of branch.arms) {
      for (const member of branch.members.get(arm) ?? []) {
        edges.push({
          id: `branch:${id}:${member.id}`,
          source: id,
          sourceHandle: arm,
          target: member.id,
          targetHandle: "branch",
          type: "derived",
          deletable: false,
          selectable: false,
          focusable: false,
          data: { kind: "branch", arm, label: `Runs in the arm ${armTitle(branch.conditions, arm)}` },
        });
      }
    }
    const read = new Set(branch.conditions.flatMap(paramsRead));
    for (const node of typed) {
      if (node.type !== "parameters") continue;
      const names = getNodeParameters(node.data).map((parameter) => parameter.name).filter((name) => read.has(name));
      if (names.length === 0) continue;
      edges.push({
        id: `branch-params:${node.id}:${id}`,
        source: node.id,
        sourceHandle: "branch-params",
        target: id,
        targetHandle: "params",
        type: "derived",
        deletable: false,
        selectable: false,
        focusable: false,
        data: { kind: "branch-params", label: `${names.join(", ")} chooses the arm` },
      });
    }
  }
  return edges;
};

/**
 * A connection that holds in one arm only (a channel from outside the arm
 * that it passes on): drawn dashed, in the arm's color, saying when.
 */
export const conditionalEdge = (edge: Edge, nodes: Node[]): Edge => {
  const typed = nodes as Array<Node & { data: Record<string, unknown> }>;
  const when = edgeWhen(edge, typed);
  if (!when) return edge;
  const titleOf = (membership: { id: string; arm: string }) => {
    const branch = typed.find((node) => node.id === membership.id);
    return branch ? armTitle(branchConditions(branch), membership.arm) : membership.arm;
  };
  // Kept through later if blocks: in their arms too.
  const all = [when, ...edgeWhenAfter(edge, typed)];
  return {
    ...edge,
    style: { ...(edge.style ?? {}), stroke: armStyle(when.arm).line, strokeDasharray: "6 3" },
    data: { ...(edge.data ?? {}), whenLabel: all.length === 1 ? `Only in the arm ${titleOf(when)}` : `Only in the arms ${all.map(titleOf).join(" and ")}` },
  };
};

/**
 * Above this many steps, a workflow is large: its channel code is hidden until
 * shown (#315), so its tools and how they connect stand out.
 */
export const LARGE_WORKFLOW_STEPS = 60;

/**
 * Channel code nothing connects to, with why: code that makes no channel
 * (a check, logging, a handler) runs on its own; a channel nothing reads (in
 * an imported pipeline, often a start value set again before it is read).
 */
export const unconnectedCode = (nodes: Node[], edges: Edge[]): Map<string, string> => {
  const connected = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  // A step's setting written as code (`pre_help_text`) reads a channel by its name.
  const readers = new Map<string, string>();
  for (const node of nodes) {
    const data = node.data as { label?: unknown; nfcoreExpressions?: string[]; nfcoreValues?: Record<string, unknown> };
    for (const setting of data.nfcoreExpressions ?? []) {
      for (const [name] of String(data.nfcoreValues?.[setting] ?? "").matchAll(/(?<![.\w$])[A-Za-z_]\w*/g)) {
        if (!readers.has(name)) readers.set(name, String(data.label ?? node.id));
      }
    }
  }
  const reasons = new Map<string, string>();
  for (const node of nodes) {
    if (node.type !== "channelOperator" || connected.has(node.id)) continue;
    const data = node.data as { inputs?: unknown[]; outputs?: { name: string }[] };
    if ((data.inputs?.length ?? 0) > 0) continue;
    const reader = (data.outputs ?? []).map((output) => readers.get(output.name)).find(Boolean);
    reasons.set(
      node.id,
      reader ? `Read in the settings of ${reader}` : (data.outputs?.length ?? 0) === 0 ? "Makes no channel: runs on its own" : "Nothing reads this channel",
    );
  }
  return reasons;
};

/** The node with why nothing connects to it (unconnectedCode), shown under its name. */
export const withReason = (node: Node, reason: string | undefined): Node =>
  reason === undefined || (node.data as { unconnected?: string }).unconnected === reason
    ? node
    : { ...node, data: { ...node.data, unconnected: reason } };

/** Channel code: what hiding it (#315) leaves out of the canvas. */
export const isChannelCode = (node: Pick<Node, "type">): boolean => node.type === "channelOperator";

/** What a connection through hidden channel code stands for. */
export interface ThroughData extends Record<string, unknown> {
  kind: "through";
  label: string;
  /** The channel code it goes through: ids and labels, in order. */
  via: Array<{ id: string; label: string }>;
  /** Of this many lines into the same step (BUNDLED or more), and where they meet: drawn as one bundle, this one `lane` (px) above or below its middle. */
  bundle?: { count: number; y: number; lane: number };
}

/** A line across more of the canvas than this (px) is distant: drawn faint (index.css), but on a selected step's path or hovered. */
export const DISTANT = 2400;
export const DISTANT_CLASS = "distant";

/**
 * Marks the lines between steps far apart: a long workflow, laid out in one
 * line, has lines from early steps (a genome prepared) to late ones that run
 * across everything between. Faint, the steps' own lines read first. The
 * same edges where nothing changes.
 */
export const markDistant = <E extends Edge>(edges: E[], nodes: Node[]): E[] => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  let changed = false;
  const marked = edges.map((edge) => {
    const from = byId.get(edge.source);
    const to = byId.get(edge.target);
    const classes = (edge.className ?? "").split(" ").filter(Boolean);
    const far = Boolean(from && to && !edge.hidden) && Math.abs((to as Node).position.x - ((from as Node).position.x + ((from as Node).measured?.width ?? 200))) > DISTANT;
    if (far === classes.includes(DISTANT_CLASS)) return edge;
    changed = true;
    return { ...edge, className: (far ? [...classes, DISTANT_CLASS] : classes.filter((name) => name !== DISTANT_CLASS)).join(" ") || undefined };
  });
  return changed ? marked : edges;
};

/** Lines into one step from this many are drawn as one bundle: a fan of them crosses the canvas. */
export const BUNDLED = 6;
/** A bundle's lines (index.css): faint, so they read as one, but on a selected step's path or hovered. */
export const BUNDLED_CLASS = "bundled";
/** How far apart a bundle's lines run (px), and how wide it is at most. */
const LANE = 6;
const LANES_WIDE = 240;

/**
 * Channel code hidden (#315): its nodes, and one dashed connection from each
 * step to each step its data reaches through them (and through connections
 * made in code), listing the channel code it goes through. The code doesn't
 * change: only what the canvas draws.
 */
export const throughChannelCode = (
  nodes: Node[],
  edges: Edge[],
  connections: CodeConnection[] = [],
): { hidden: Set<string>; edges: Edge<ThroughData>[] } => {
  const hidden = new Set(nodes.filter(isChannelCode).map((node) => node.id));
  if (hidden.size === 0) return { hidden, edges: [] };
  const labels = new Map(nodes.map((node) => [node.id, String((node.data as { label?: unknown }).label || node.type)]));
  type Link = {
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
    kind: "edge" | CodeConnection["kind"];
  };
  const links: Link[] = [
    ...edges.map((edge) => ({
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
      kind: "edge" as const,
    })),
    ...connections.map((connection) => ({ source: connection.from, target: connection.to, kind: connection.kind })),
  ];
  const next = new Map<string, Link[]>();
  for (const link of links) next.set(link.source, [...(next.get(link.source) ?? []), link]);
  // Through code, data goes from what it reads to its outputs, and from its
  // inputs to the steps it calls; that it reads one step and calls another
  // doesn't say the first one's data reaches the second.
  const passes = (entered: Link["kind"], leaving: Link["kind"]) => !(entered === "reads" && leaving === "calls");

  const derived = new Map<string, Edge<ThroughData>>();
  for (const start of nodes) {
    if (hidden.has(start.id)) continue;
    for (const first of next.get(start.id) ?? []) {
      if (!hidden.has(first.target)) continue;
      // Through hidden nodes only, to the first visible ones; how it got there, to list it.
      const before = new Map<string, string | null>([[`${first.target}|${first.kind}`, null]]);
      const queue: Array<{ id: string; entered: Link["kind"] }> = [{ id: first.target, entered: first.kind }];
      while (queue.length > 0) {
        const { id: current, entered } = queue.shift() as { id: string; entered: Link["kind"] };
        const here = `${current}|${entered}`;
        for (const link of next.get(current) ?? []) {
          if (!passes(entered, link.kind)) continue;
          if (hidden.has(link.target)) {
            const key = `${link.target}|${link.kind}`;
            if (before.has(key)) continue;
            before.set(key, here);
            queue.push({ id: link.target, entered: link.kind });
          } else if (link.target !== start.id) {
            const id = `through:${start.id}|${first.sourceHandle ?? ""}->${link.target}|${link.targetHandle ?? ""}`;
            if (derived.has(id)) continue;
            const via: string[] = [];
            for (let at: string | null = here; at; at = before.get(at) ?? null) via.unshift(at.split("|")[0]);
            derived.set(id, {
              id,
              source: start.id,
              target: link.target,
              sourceHandle: first.sourceHandle ?? null,
              targetHandle: link.targetHandle ?? null,
              type: "derived",
              deletable: false,
              selectable: false,
              focusable: false,
              data: {
                kind: "through",
                label: "Through channel code",
                via: [...new Set(via)].map((node) => ({ id: node, label: labels.get(node) ?? node })),
              },
            });
          }
        }
      }
    }
  }
  const into = new Map<string, Set<string>>();
  for (const edge of derived.values()) into.set(edge.target, (into.get(edge.target) ?? new Set()).add(edge.source));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const middleOf = (id: string) => {
    const node = byId.get(id);
    return node ? node.position.y + (node.measured?.height ?? node.height ?? 90) / 2 : 0;
  };
  const lines = new Map<string, Array<Edge<ThroughData>>>();
  for (const edge of derived.values()) {
    const count = into.get(edge.target)?.size ?? 0;
    if (count < BUNDLED || !edge.data || !byId.has(edge.target)) continue;
    lines.set(edge.target, [...(lines.get(edge.target) ?? []), edge]);
  }
  for (const [target, bundle] of lines) {
    // Side by side, level with the step's middle, ordered by where they come from: none crosses another.
    bundle.sort((left, right) => middleOf(left.source) - middleOf(right.source) || left.id.localeCompare(right.id));
    const step = Math.min(LANE, LANES_WIDE / Math.max(1, bundle.length - 1));
    for (const [index, edge] of bundle.entries()) {
      (edge.data as ThroughData).bundle = { count: into.get(target)?.size ?? 0, y: middleOf(target), lane: (index - (bundle.length - 1) / 2) * step };
      edge.className = BUNDLED_CLASS;
    }
  }
  return { hidden, edges: [...derived.values()] };
};
