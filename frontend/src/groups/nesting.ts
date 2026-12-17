// Groups in groups, and groups and branches (if/else) in each other: a pipeline's subworkflows as
// it nests them (`NFCORE_RNASEQ` calls `RNASEQ`, which calls `ALIGN_STAR` inside an `if`). A step's
// group is `data.group`; the groups that group is in, outermost first, are `data.groupParents`. A
// Branch node says the same of the groups its `if` block is written in.
//
// Each node then sits in a chain of containers, outermost first: groups and branch arms. The code
// writes each group as a workflow called where its chain says (in an arm, in another group), and
// each branch where its own chain says. Where the canvas's groups and branches can't nest that way
// (a step in an arm the rest of its group isn't in), the step is written outside that group,
// as the code did before groups could hold branches.

import type { Node } from "@xyflow/react";
import { branchChain, isBranchNode } from "../branches/branches";
import { placementOf } from "../generators/core/placement";

type AnyNode = Pick<Node, "id" | "type" | "data">;

export type Container = { kind: "group"; name: string } | { kind: "arm"; branch: string; arm: string };

export const containerKey = (container: Container): string =>
  container.kind === "group" ? `group:${container.name}` : `arm:${container.branch}:${container.arm}`;

export interface Nesting {
  /** Each node's containers, outermost first; a Branch node's are those around its block. */
  chains: Map<string, Container[]>;
  /** Each node's groups, outermost first (empty: in none). */
  paths: Map<string, string[]>;
  /** Each group's container (null: the workflow). */
  parents: Map<string, Container | null>;
  /** The groups, in the order the nodes first name them. */
  groups: string[];
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const STEP_TYPES = new Set(["operator", "filter", "process", "channelOperator"]);

/** Whether a node can be in a group: a step the workflow calls, or a branch. */
const canBeGrouped = (node: AnyNode): boolean =>
  isBranchNode(node) ||
  (STEP_TYPES.has(String(node.type)) && !(node.type === "channelOperator" && placementOf(node.data as Record<string, unknown>)));

/** The groups a node says it is in, outermost first, as its data has them. */
export const ownGroupPath = (node: AnyNode): string[] => {
  if (!canBeGrouped(node)) return [];
  const data = node.data as { group?: unknown; groupParents?: unknown };
  if (typeof data.group !== "string" || !NAME.test(data.group)) return [];
  const parents = Array.isArray(data.groupParents) ? data.groupParents.filter((name): name is string => typeof name === "string" && NAME.test(name)) : [];
  const path: string[] = [];
  for (const name of [...parents, data.group]) {
    if (path.includes(name)) break;
    path.push(name);
  }
  return path;
};

const startsWith = (path: string[], prefix: string[]): boolean => prefix.every((name, index) => path[index] === name);

const commonPrefix = (paths: string[][]): string[] => {
  if (paths.length === 0) return [];
  const prefix: string[] = [];
  for (let index = 0; paths.every((path) => index < path.length && path[index] === paths[0][index]); index += 1) prefix.push(paths[0][index]);
  return prefix;
};

/** How the nodes' groups and branches nest (read anew each time: an import changes nodes in place). */
export const nestingOf = (nodes: AnyNode[]): Nesting => {

  // Each group's parents as the first node in it gives them, so every node in it agrees.
  const parentsOf = new Map<string, string[]>();
  const groups: string[] = [];
  for (const node of nodes) {
    const path = ownGroupPath(node);
    path.forEach((name, index) => {
      if (parentsOf.has(name)) return;
      parentsOf.set(name, path.slice(0, index));
      groups.push(name);
    });
  }
  const canonical = (name: string, seen: Set<string> = new Set()): string[] => {
    if (seen.has(name)) return [];
    seen.add(name);
    const parents = parentsOf.get(name) ?? [];
    const parent = parents.at(-1);
    return [...(parent ? canonical(parent, seen) : []), name];
  };
  const paths = new Map<string, string[]>();
  for (const node of nodes) {
    const innermost = ownGroupPath(node).at(-1);
    paths.set(node.id, innermost ? canonical(innermost) : []);
  }

  // The branches each node is in, outermost first.
  const arms = new Map<string, Array<{ branch: string; arm: string }>>();
  for (const node of nodes) arms.set(node.id, branchChain(node, nodes).map((link) => ({ branch: link.id, arm: link.arm })).reverse());
  const contents = new Map<string, AnyNode[]>();
  for (const node of nodes) for (const link of arms.get(node.id) ?? []) contents.set(link.branch, [...(contents.get(link.branch) ?? []), node]);

  // Shorten paths until groups and branches nest: a branch in a group holds only that group's
  // nodes; a group's nodes are all in the same arms outside it.
  for (let changed = true, rounds = 0; changed && rounds < 64; rounds += 1) {
    changed = false;
    for (const node of nodes) {
      if (!isBranchNode(node)) continue;
      const own = paths.get(node.id) ?? [];
      const inside = contents.get(node.id) ?? [];
      const fitting = commonPrefix([own, ...inside.map((member) => paths.get(member.id) ?? []).map((path) => (startsWith(path, own) ? own : path))]);
      if (fitting.length < own.length) {
        paths.set(node.id, fitting);
        changed = true;
      }
    }
    for (const group of groups) {
      const members = nodes.filter((node) => (paths.get(node.id) ?? []).includes(group));
      if (members.length === 0) continue;
      const outside = (node: AnyNode) =>
        (arms.get(node.id) ?? []).filter((link) => !(paths.get(link.branch) ?? []).includes(group)).map((link) => `${link.branch}:${link.arm}`);
      const context = commonPrefix(members.map(outside));
      for (const member of members) {
        if (outside(member).length === context.length) continue;
        const path = paths.get(member.id) ?? [];
        paths.set(member.id, path.slice(0, path.indexOf(group)));
        changed = true;
      }
    }
  }

  // Groups and arms merged: a group comes first where the branch is in it.
  const chains = new Map<string, Container[]>();
  for (const node of nodes) {
    const path = paths.get(node.id) ?? [];
    const links = arms.get(node.id) ?? [];
    const chain: Container[] = [];
    let group = 0;
    let arm = 0;
    while (group < path.length || arm < links.length) {
      const inGroup = group < path.length && (arm >= links.length || (paths.get(links[arm].branch) ?? []).includes(path[group]));
      if (inGroup) chain.push({ kind: "group", name: path[group++] });
      else {
        chain.push({ kind: "arm", ...links[arm] });
        arm += 1;
      }
    }
    chains.set(node.id, chain);
  }
  const parents = new Map<string, Container | null>();
  for (const node of nodes) {
    const chain = chains.get(node.id) ?? [];
    chain.forEach((container, index) => {
      if (container.kind === "group" && !parents.has(container.name)) parents.set(container.name, chain[index - 1] ?? null);
    });
  }
  return { chains, paths, parents, groups: groups.filter((group) => parents.has(group)) };
};

/** The groups a node is written in, outermost first. */
export const groupPathOf = (node: AnyNode, nodes: AnyNode[]): string[] => nestingOf(nodes).paths.get(node.id) ?? [];
