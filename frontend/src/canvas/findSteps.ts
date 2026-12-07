// Finding a step on the canvas (#316): what matches what you type, by the
// node's label, its process name in the code, or its group's name.

import type { Node } from "@xyflow/react";
import { processNamesFor } from "../generators/core/naming";
import { groupOf, groupsOf, groupTitle } from "../groups/groups";
import { NODE_KINDS, nodeKindOf } from "../workflows/nodeKinds";
import { isDrawnNode } from "./canvasViews";

export type FoundStep =
  | {
      kind: "step";
      id: string;
      label: string;
      /** What it is, its group, and its process name when that reads differently. */
      detail: string;
      group: string | null;
    }
  | { kind: "group"; group: string; label: string; detail: string };

/** At most this many: the list is for choosing, not for reading through. */
export const MAX_FOUND = 30;

const fold = (text: string) => text.toLowerCase().replace(/[\s_-]+/g, " ").trim();

/** How well `text` matches: 0 from its start, 1 from a word's start, 2 anywhere, null not at all. */
const rank = (text: string, query: string): number | null => {
  const at = fold(text).indexOf(query);
  if (at < 0) return null;
  if (at === 0) return 0;
  return /[\s(./:]/.test(fold(text)[at - 1] ?? "") ? 1 : 2;
};

const labelOf = (node: Node): string => String((node.data as { label?: unknown }).label || node.type || node.id);

export const findSteps = (nodes: Node[], query: string, { groups = true }: { groups?: boolean } = {}): FoundStep[] => {
  const wanted = fold(query);
  if (!wanted) return [];
  const steps = nodes.filter((node) => !isDrawnNode(node.id) && node.type !== "note");
  const names = processNamesFor(steps);
  const found: Array<{ score: number; item: FoundStep }> = [];
  for (const node of steps) {
    const label = labelOf(node);
    const kind = nodeKindOf(node);
    // A process in the code: steps only (channel code is a channel's name).
    const name = kind === "nfcore" || kind === "custom" || kind === "text" ? names.get(node.id) : undefined;
    const byLabel = rank(label, wanted);
    const byName = name && fold(name) !== fold(label) ? rank(name, wanted) : null;
    if (byLabel === null && byName === null) continue;
    const group = groupOf(node);
    // Where it is: two steps may share a name.
    const what = [kind ? NODE_KINDS[kind].short : "Node", groups && group ? `in ${groupTitle(group)}` : ""]
      .filter(Boolean)
      .join(" ");
    found.push({
      // Steps before channel code that matches as well.
      score: Math.min(byLabel ?? 9, (byName ?? 9) + 0.5) + (kind === "operator" ? 0.1 : 0),
      item: {
        kind: "step",
        id: node.id,
        label,
        detail: name && fold(name) !== fold(label) ? `${what} · ${name}` : what,
        group,
      },
    });
  }
  for (const [group, members] of groups ? groupsOf(steps) : []) {
    const score = Math.min(rank(groupTitle(group), wanted) ?? 9, rank(group, wanted) ?? 9);
    if (score === 9) continue;
    found.push({
      score: score + 0.25,
      item: { kind: "group", group, label: groupTitle(group), detail: `Group · ${members.length} ${members.length === 1 ? "step" : "steps"}` },
    });
  }
  return found
    .sort((left, right) => left.score - right.score || left.item.label.localeCompare(right.item.label))
    .slice(0, MAX_FOUND)
    .map(({ item }) => item);
};
