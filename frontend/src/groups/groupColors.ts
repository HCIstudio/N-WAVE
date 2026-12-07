/**
 * The groups' colors, one after another: groups side by side differ. Not the
 * green and amber of a branch's if and else (branches/armStyles.ts).
 */
export const GROUP_COLORS = ["#3b82f6", "#8b5cf6", "#ec4899", "#84cc16", "#06b6d4", "#d946ef", "#eab308", "#f43f5e"];

export const groupColor = (index: number): string => GROUP_COLORS[index % GROUP_COLORS.length];
