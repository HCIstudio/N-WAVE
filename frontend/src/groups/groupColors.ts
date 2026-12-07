// Group colors (#318): each group's color is saved on its steps
// (`data.groupColor`, a place in GROUP_COLORS), so it stays the same across
// reloads, edits and export → import, and its author can choose it. A new
// group gets the first color no other group has.

import type { Node } from "@xyflow/react";

type AnyNode = Pick<Node, "id" | "type" | "data">;

/**
 * The groups' colors: groups side by side differ. Not the green and amber of
 * a branch's if and else (branches/armStyles.ts).
 */
export const GROUP_COLORS = ["#3b82f6", "#8b5cf6", "#ec4899", "#84cc16", "#06b6d4", "#d946ef", "#eab308", "#f43f5e"];

/** Their names, for the color picker. */
export const GROUP_COLOR_NAMES = ["Blue", "Violet", "Pink", "Lime", "Cyan", "Fuchsia", "Yellow", "Rose"];

export const groupColor = (index: number): string => GROUP_COLORS[((index % GROUP_COLORS.length) + GROUP_COLORS.length) % GROUP_COLORS.length];

/** A color saved on a step: a place in GROUP_COLORS, or null. */
export const savedColorOf = (node: AnyNode): number | null => {
  const color = (node.data as { groupColor?: unknown }).groupColor;
  return typeof color === "number" && Number.isInteger(color) && color >= 0 && color < GROUP_COLORS.length ? color : null;
};

/** The first color none of `used` has (after all are used, they repeat). */
export const nextGroupColor = (used: Iterable<number>, count = 0): number => {
  const taken = new Set(used);
  const free = GROUP_COLORS.findIndex((_, index) => !taken.has(index));
  return free >= 0 ? free : count % GROUP_COLORS.length;
};

/**
 * Each group's color, by its name: the one saved on its steps, or, for a
 * group without one (made before colors were saved), the next free one in
 * the order of the groups.
 */
export const groupColorsOf = (groups: Map<string, AnyNode[]>): Map<string, number> => {
  const colors = new Map<string, number>();
  for (const [group, members] of groups) {
    const saved = members.map(savedColorOf).find((color) => color !== null);
    if (saved !== undefined && saved !== null) colors.set(group, saved);
  }
  let count = colors.size;
  for (const group of groups.keys()) {
    if (colors.has(group)) continue;
    colors.set(group, nextGroupColor(colors.values(), count));
    count += 1;
  }
  return colors;
};

/** The nodes with the group `name`'s steps in this color. */
export const withGroupColor = <T extends AnyNode>(nodes: T[], name: string, color: number): T[] =>
  nodes.map((node) =>
    (node.data as { group?: unknown }).group === name && savedColorOf(node) !== color
      ? ({ ...node, data: { ...node.data, groupColor: color } } as T)
      : node,
  );
