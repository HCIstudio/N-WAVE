// Groups of steps (#221): steps that belong together, written as one named
// Nextflow workflow (a subworkflow) that the workflow calls. Each step keeps
// its own node and settings; the group is only `data.group`, its name, on
// each of its steps. A group in another group (a subworkflow that calls one)
// also says the groups around it, outermost first, in `data.groupParents`.
//
// A group's steps read what comes from outside through its takes, and the
// steps outside read its outputs as `GROUP.out.<emit>`
// (generateNextflowScript.ts). Its name is the workflow's name in the code.

import { branchChain, branchOf, edgeWhen, isBranchNode } from "../branches/branches";
import type { Edge, Node } from "@xyflow/react";
import { placementOf } from "../generators/core/placement";
import { upperSnake } from "../generators/core/naming";
import { findCycle } from "../registry/workflowCycles";
import { groupColorsOf, nextGroupColor } from "./groupColors";
import { type Container, nestingOf, ownGroupPath } from "./nesting";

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

/** The groups each group is in, outermost first, as its steps say (the first one that names it). */
export const groupParentsOf = (nodes: AnyNode[]): Map<string, string[]> => {
  const parents = new Map<string, string[]>();
  for (const node of nodes) {
    const path = ownGroupPath(node);
    if (!groupOf(node) && !(isBranchNode(node) && path.length > 0)) continue;
    path.forEach((group, index) => {
      if (!parents.has(group)) parents.set(group, path.slice(0, index));
    });
  }
  return parents;
};

/** The groups a node is drawn in, outermost first: a step's own; a Branch node's, or that of its steps (branchGroupsOf). */
const drawnPath = (node: AnyNode, branches: Map<string, string>, parents: Map<string, string[]>): string[] => {
  if (groupOf(node)) return ownGroupPath(node);
  if (!isBranchNode(node)) return [];
  const own = ownGroupPath(node);
  if (own.length > 0) return own;
  const group = branches.get(node.id);
  return group && parents.has(group) ? [...(parents.get(group) ?? []), group] : [];
};

/**
 * Each group's steps and the Branch nodes drawn in it, by its name, outer groups
 * first: a group's are those of the groups in it too.
 */
export const drawnGroupsOf = <T extends AnyNode>(nodes: T[]): Map<string, T[]> => {
  const parents = groupParentsOf(nodes);
  const branches = branchGroupsOf(nodes);
  const groups = new Map<string, T[]>();
  for (const node of nodes) {
    for (const group of drawnPath(node, branches, parents)) groups.set(group, [...(groups.get(group) ?? []), node]);
  }
  return groups;
};

/** The innermost group each node is drawn in (drawnGroupsOf), by its ID. */
export const drawnGroupOf = (nodes: AnyNode[]): Map<string, string> => {
  const parents = groupParentsOf(nodes);
  const branches = branchGroupsOf(nodes);
  const found = new Map<string, string>();
  for (const node of nodes) {
    const group = drawnPath(node, branches, parents).at(-1);
    if (group) found.set(node.id, group);
  }
  return found;
};

/** Each group's color (groupColors.ts), outer groups too: by the steps that are in it and in no group inside it. */
export const drawnGroupColorsOf = (nodes: AnyNode[]): Map<string, number> => {
  const own = new Map<string, AnyNode[]>();
  for (const group of drawnGroupsOf(nodes).keys()) own.set(group, []);
  for (const node of nodes) {
    const group = groupOf(node);
    if (group) own.get(group)?.push(node);
  }
  return groupColorsOf(own);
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

/**
 * The edges with each group's nodes as one node (`group:<name>`), its own edges dropped: the
 * outermost groups, as the workflow calls them (loopingSteps looks inside). A step of a branch's
 * arm that can't be in its group (nesting.ts) is not in it.
 */
export const contractedEdges = (nodes: AnyNode[], edges: Edge[]): Edge[] => {
  const groupById = new Map<string, string>();
  const nesting = nestingOf(nodes);
  for (const node of nodes) {
    const group = (nesting.paths.get(node.id) ?? [])[0];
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
 * is set only after it is called. Other groups and branches where the group
 * is called count as one block each (a group in a group: those in the outer
 * group's workflow). Steps of a branch's arm that can't be in their group
 * (groups.ts nesting) count as the branch's.
 */
export const loopingSteps = (nodes: AnyNode[], edges: Array<Pick<Edge, "source" | "target" | "data">>, name: string): string[] => {
  const nesting = nestingOf(nodes);
  const members = new Set(nodes.filter((node) => (nesting.paths.get(node.id) ?? []).includes(name)).map((node) => node.id));
  if (members.size === 0) return [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const keyOf = (container: Container) => (container.kind === "group" ? `group:${container.name}` : `branch:${container.branch}`);
  // Where the group is called: the workflow, another group's workflow, or a branch's arm.
  const parent = nesting.parents.get(name) ?? null;
  const scope = parent ? keyOf(parent) : "";
  /** The block a node is in where the group is called (a Branch node's own arms count as it). */
  const blockOf = (id: string, own = false): string => {
    const node = byId.get(id);
    if (!node) return id;
    const chain = [...(nesting.chains.get(id) ?? []).map(keyOf), ...(own && isBranchNode(node) ? [`branch:${id}`] : [])];
    const at = scope === "" ? -1 : chain.indexOf(scope);
    if (scope !== "" && at === -1) return id;
    return chain[at + 1] ?? id;
  };
  const next = new Map<string, Set<string>>();
  for (const edge of edges) {
    // Data that holds in an arm only comes out of that arm's branch.
    const when = members.has(edge.source) ? null : edgeWhen(edge, nodes);
    const source = members.has(edge.source) ? edge.source : when ? blockOf(when.id, true) : blockOf(edge.source, true);
    const target = members.has(edge.target) ? edge.target : blockOf(edge.target, true);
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

/** A node's data in these groups (outermost first); none: out of every group. */
export const withGroupPath = (data: Record<string, unknown>, path: string[]): Record<string, unknown> => {
  const { group: _group, groupParents: _parents, groupFolded: _folded, groupColor: _color, ...rest } = data;
  if (path.length === 0) return rest;
  return {
    ...rest,
    group: path.at(-1),
    ...(path.length > 1 ? { groupParents: path.slice(0, -1) } : {}),
    ...(data.group === path.at(-1) && data.groupColor !== undefined ? { groupColor: data.groupColor } : {}),
    ...(data.group === path.at(-1) && data.groupFolded !== undefined ? { groupFolded: data.groupFolded } : {}),
  };
};

/** Why a group can't have this name, or null when it can. */
export const groupNameProblem = (name: string, taken: Set<string> = new Set()): string | null => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return "The name needs a letter first, then letters, digits or _.";
  if (taken.has(name)) return `“${name}” is already the name of a step or another group.`;
  return null;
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
  const named = groupNameProblem(name, taken);
  if (named) return named;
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
  const grouped = withGroup(nodes, ids, name);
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
  // In the groups all of them are in (a group in a group), or where the group is already.
  const chosen = nodes.filter((node) => ids.includes(node.id));
  const existing = groupParentsOf(nodes.filter((node) => !ids.includes(node.id))).get(name);
  const shared = chosen.map(ownGroupPath).reduce<string[] | null>((common, path) => (common === null ? path : common.filter((group, index) => path[index] === group)), null) ?? [];
  const path = [...(existing ?? shared.filter((group) => group !== name)), name];
  return nodes.map((node) =>
    ids.includes(node.id) ? ({ ...node, data: { ...withGroupPath(node.data as Record<string, unknown>, path), groupColor } } as T) : node,
  );
};

/** The nodes without the group `name`: its steps in the group around it, or on their own; the groups in it stay. */
export const withoutGroup = <T extends AnyNode>(nodes: T[], name: string): T[] =>
  nodes.map((node) => {
    const path = ownGroupPath(node);
    if (!path.includes(name)) return node;
    return { ...node, data: withGroupPath(node.data as Record<string, unknown>, path.filter((group) => group !== name)) } as T;
  });

/**
 * The nodes with the group `from` called `to`, also where it is around another group, and the names
 * its emits have as written (`emitNames`, by group) kept under the new name.
 */
export const renamedGroup = <T extends AnyNode>(nodes: T[], from: string, to: string): T[] =>
  nodes.map((node) => {
    const data = node.data as { group?: unknown; groupParents?: unknown; emitNames?: unknown };
    const parents = Array.isArray(data.groupParents) ? (data.groupParents as string[]) : [];
    const emitNames = data.emitNames && typeof data.emitNames === "object" ? (data.emitNames as Record<string, unknown>) : null;
    const namesEmits = emitNames !== null && from in emitNames;
    if (data.group !== from && !parents.includes(from) && !namesEmits) return node;
    return {
      ...node,
      data: {
        ...node.data,
        ...(data.group === from ? { group: to } : {}),
        ...(parents.includes(from) ? { groupParents: parents.map((group) => (group === from ? to : group)) } : {}),
        ...(namesEmits ? { emitNames: Object.fromEntries(Object.entries(emitNames).map(([group, names]) => [group === from ? to : group, names])) } : {}),
      },
    } as T;
  });
