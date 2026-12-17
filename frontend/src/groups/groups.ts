// Groups of steps (#221): steps that belong together, written as one named
// Nextflow workflow (a subworkflow) that the workflow calls. Each step keeps
// its own node and settings; the group is only `data.group`, its name, on
// each of its steps.
//
// A group's steps read what comes from outside through its takes, and the
// steps outside read its outputs as `GROUP.out.<emit>`
// (generateNextflowScript.ts). Its name is the workflow's name in the code.

import { type BranchMembership, branchChain, branchOf, edgeWhen, isBranchNode } from "../branches/branches";
import type { Edge, Node } from "@xyflow/react";
import { placementOf } from "../generators/core/placement";
import { upperSnake } from "../generators/core/naming";
import { findCycle } from "../registry/workflowCycles";
import { groupColorsOf, nextGroupColor } from "./groupColors";

type AnyNode = Pick<Node, "id" | "type" | "data" | "position">;

const STEP_TYPES = new Set(["operator", "filter", "process", "channelOperator"]);

/** Steps that can be in a group: those the workflow calls (not inputs, outputs, notes or placed code). */
export const isGroupable = (node: AnyNode): boolean =>
  STEP_TYPES.has(String(node.type)) &&
  !(node.type === "channelOperator" && placementOf(node.data as Record<string, unknown>));

/** A node's group, if it is a step in one. */
export const groupOf = (node: AnyNode): string | null => {
  const group = (node.data as { group?: unknown }).group;
  return typeof group === "string" && group && isGroupable(node) ? group : null;
};

/** Each group's steps, by its name. */
export const groupsOf = <T extends AnyNode>(nodes: T[]): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const node of nodes) {
    const group = groupOf(node);
    if (group) groups.set(group, [...(groups.get(group) ?? []), node]);
  }
  return groups;
};

/**
 * The group each Branch node is drawn in: the one all the steps of its arms
 * (its nested branches' too) are in, when they are only some of its steps. Only
 * for the canvas (frames, folding, moving): the code writes a branch with its
 * steps either way.
 */
export const branchGroupsOf = (nodes: AnyNode[]): Map<string, string> => {
  if (!nodes.some(isBranchNode)) return new Map();
  const found = new Map<string, string | null>();
  const steps = new Map<string, number>();
  const sizes = new Map<string, number>();
  for (const node of nodes) {
    if (!isGroupable(node)) continue;
    const group = groupOf(node);
    if (group) sizes.set(group, (sizes.get(group) ?? 0) + 1);
    for (const link of branchChain(node, nodes)) {
      const before = found.get(link.id);
      // A step outside any group, or in another one: the branch is in none.
      found.set(link.id, before === undefined ? group : before === group ? group : null);
      steps.set(link.id, (steps.get(link.id) ?? 0) + 1);
    }
  }
  // A branch around all of a group's steps chooses whether the group runs: outside it.
  return new Map(
    [...found].filter(
      (entry): entry is [string, string] => entry[1] !== null && (steps.get(entry[0]) ?? 0) < (sizes.get(entry[1]) ?? 0),
    ),
  );
};

/** Each group's steps and the Branch nodes drawn in it (branchGroupsOf), by its name. */
export const drawnGroupsOf = <T extends AnyNode>(nodes: T[]): Map<string, T[]> => {
  const groups = groupsOf(nodes);
  const branches = branchGroupsOf(nodes);
  if (branches.size === 0) return groups;
  for (const node of nodes) {
    const group = isBranchNode(node) ? branches.get(node.id) : undefined;
    if (group && groups.has(group)) groups.get(group)?.push(node);
  }
  return groups;
};

/** A group name as the code writes it: "Read QC" → "READ_QC". */
export const groupName = (text: string): string => {
  const name = upperSnake(text);
  return name ? (/^[0-9]/.test(name) ? `GROUP_${name}` : name) : "";
};

/** "READ_QC" → "Read QC": how a group reads on the canvas. */
export const groupTitle = (name: string): string =>
  name
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(" ");

/** The edges with each group's steps as one node (`group:<name>`), its own edges dropped. */
export const contractedEdges = (nodes: AnyNode[], edges: Edge[]): Edge[] => {
  const groupById = new Map<string, string>();
  for (const node of nodes) {
    // A step in an arm of a branch (if/else) is written in its arm, not in its group's subworkflow.
    const group = isBranchNode(node) || branchChain(node, nodes).length > 0 ? null : groupOf(node);
    if (group) groupById.set(node.id, `group:${group}`);
  }
  const seen = new Set<string>();
  const contracted: Edge[] = [];
  for (const edge of edges) {
    const source = groupById.get(edge.source) ?? edge.source;
    const target = groupById.get(edge.target) ?? edge.target;
    if (source === target) continue;
    const key = `${source}|${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    contracted.push({ ...edge, id: key, source, target });
  }
  return contracted;
};

/**
 * The steps of the group `name` that come after its data has left it and come
 * back: through a step outside, another group or a branch (if/else). The
 * script calls a group in one statement and writes a branch as one `if`
 * block, so these steps can't be in the group: it would read a channel that
 * is set only after it is called. Other groups and branches count as one
 * block each. Steps in a branch's arm are written there, not in their group
 * (generateNextflowScript.ts), so they count as the branch's.
 */
export const loopingSteps = (nodes: AnyNode[], edges: Array<Pick<Edge, "source" | "target" | "data">>, name: string): string[] => {
  const grouped = (node: AnyNode) => (branchChain(node, nodes).length === 0 && !isBranchNode(node) ? groupOf(node) : null);
  const members = new Set(nodes.filter((node) => grouped(node) === name).map((node) => node.id));
  if (members.size === 0) return [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  // The outermost branch of a chain (innermost first).
  const outermost = (chain: BranchMembership[]) => chain.at(-1);
  const blockOf = (id: string): string => {
    const node = byId.get(id);
    if (members.has(id) || !node) return id;
    const top = outermost([...(isBranchNode(node) ? [{ id: node.id, arm: "" }] : []), ...branchChain(node, nodes)]);
    if (top) return `branch:${top.id}`;
    const group = grouped(node);
    return group ? `group:${group}` : id;
  };
  const next = new Map<string, Set<string>>();
  for (const edge of edges) {
    // Data that holds in an arm only comes out of that arm's branch.
    const when = members.has(edge.source) ? null : edgeWhen(edge, nodes);
    const whenNode = when ? byId.get(when.id) : undefined;
    const held = when && whenNode ? outermost([when, ...branchChain(whenNode, nodes)]) : undefined;
    const source = held ? `branch:${held.id}` : blockOf(edge.source);
    const target = blockOf(edge.target);
    if (source === target) continue;
    next.set(source, (next.get(source) ?? new Set()).add(target));
  }
  // Everything after a block outside that the group's data reaches.
  const seen = new Set<string>();
  const queue = [...members].flatMap((id) => [...(next.get(id) ?? [])].filter((target) => !members.has(target)));
  while (queue.length > 0) {
    const current = queue.pop() as string;
    if (seen.has(current)) continue;
    seen.add(current);
    queue.push(...(next.get(current) ?? []));
  }
  return [...members].filter((id) => seen.has(id));
};

/**
 * Why these steps can't be grouped under this name, or null when they can:
 * they must be steps, and the data mustn't leave the group and come back
 * into it (that would be a loop between the group and a step outside).
 */
export const groupProblem = (
  nodes: AnyNode[],
  edges: Edge[],
  ids: string[],
  name: string,
  taken: Set<string> = new Set(),
): string | null => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return "The name needs a letter first, then letters, digits or _.";
  if (taken.has(name)) return `“${name}” is already the name of a step or another group.`;
  const chosen = nodes.filter((node) => ids.includes(node.id));
  if (chosen.length === 0) return "Select the steps to group.";
  const other = chosen.find((node) => !isGroupable(node));
  if (other) {
    return `“${String((other.data as { label?: unknown }).label || other.type)}” is not a step: inputs, outputs, notes and code placed outside the workflow stay outside groups.`;
  }
  // A branch's steps are written in their arm (if/else), not in a group.
  const branched = chosen.find((node) => branchOf(node, nodes) !== null);
  if (branched) {
    return `“${String((branched.data as { label?: unknown }).label || branched.type)}” is in an arm of a branch (if/else): its steps stay in their arm.`;
  }
  const grouped = nodes.map((node) => (ids.includes(node.id) ? { ...node, data: { ...node.data, group: name } } : node));
  if (findCycle(contractedEdges(grouped, edges)) || loopingSteps(grouped, edges, name).length > 0) {
    return "Data would leave the group and come back into it through a step or a branch (if/else) outside. Add that step to the group, or leave out the steps after it.";
  }
  return null;
};

/**
 * The nodes with these steps in the group `name`, in its color: the group's
 * own when it has steps already, else the first one no other group has.
 */
export const withGroup = <T extends AnyNode>(nodes: T[], ids: string[], name: string, color?: number): T[] => {
  // The other groups' colors, as they stay: those of steps that leave their group for this one don't count.
  const colors = groupColorsOf(groupsOf(nodes.filter((node) => !ids.includes(node.id) || groupOf(node) === name)));
  const groupColor = color ?? colors.get(name) ?? nextGroupColor(colors.values(), colors.size);
  return nodes.map((node) => (ids.includes(node.id) ? ({ ...node, data: { ...node.data, group: name, groupColor } } as T) : node));
};

/** The nodes without the group `name`: its steps back on their own. */
export const withoutGroup = <T extends AnyNode>(nodes: T[], name: string): T[] =>
  nodes.map((node) => {
    if ((node.data as { group?: unknown }).group !== name) return node;
    const { group: _group, groupFolded: _folded, groupColor: _color, ...data } = node.data as Record<string, unknown>;
    return { ...node, data } as T;
  });

/** The nodes with the group `from` called `to`. */
export const renamedGroup = <T extends AnyNode>(nodes: T[], from: string, to: string): T[] =>
  nodes.map((node) =>
    (node.data as { group?: unknown }).group === from ? ({ ...node, data: { ...node.data, group: to } } as T) : node,
  );
