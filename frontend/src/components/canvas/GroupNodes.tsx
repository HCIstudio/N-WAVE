// How a group of steps (#221) looks in the editor: a frame behind its steps,
// in a color of its own, whose name zooms to it and whose pencil opens the
// group's editor. It isn't a step of its own. Zoomed far out (a large
// workflow seen whole), the name stays readable (index.css, .group-frame-title).

import { type NodeProps, useReactFlow } from "@xyflow/react";
import { Layers, Pencil } from "lucide-react";
import type React from "react";
import { createContext, useContext } from "react";
import type { GroupNodeData } from "../../canvas/canvasViews";

export interface GroupActions {
  rename: (group: string) => void;
  ungroup: (group: string) => void;
  /** Whether the workflow can be changed (not while it runs). */
  editable: boolean;
}

export const GroupActionsContext = createContext<GroupActions>({
  rename: () => {},
  ungroup: () => {},
  editable: false,
});

/**
 * The groups' colors, one after another: groups side by side differ. Not the
 * green and amber of a branch's if and else (branches/armStyles.ts).
 */
export const GROUP_COLORS = ["#3b82f6", "#8b5cf6", "#ec4899", "#84cc16", "#06b6d4", "#d946ef", "#eab308", "#f43f5e"];

export const groupColor = (index: number): string => GROUP_COLORS[index % GROUP_COLORS.length];

const stepCount = (steps: string[]) => `${steps.length} ${steps.length === 1 ? "step" : "steps"}`;

/** The frame around a group's steps; only its header takes clicks. */
export const GroupFrameNode: React.FC<NodeProps> = ({ data, positionAbsoluteX, positionAbsoluteY, width, height }) => {
  const { group, title, steps, color } = data as GroupNodeData;
  const actions = useContext(GroupActionsContext);
  const { fitBounds } = useReactFlow();
  const hue = groupColor(color ?? 0);
  return (
    <section
      aria-label={`Group “${title}”`}
      data-group={group}
      className="pointer-events-none h-full w-full rounded-lg border-2"
      style={{ borderColor: `${hue}b3`, backgroundColor: `${hue}0f` }}
    >
      <header
        title={`Subworkflow ${group} in the code`}
        className="group-frame-title pointer-events-auto flex w-max items-center gap-1 whitespace-nowrap rounded-md px-1 py-0.5 text-xs"
      >
        <button
          type="button"
          onClick={() =>
            void fitBounds(
              { x: positionAbsoluteX, y: positionAbsoluteY, width: width ?? 0, height: height ?? 0 },
              { padding: 0.05, duration: 400 },
            )
          }
          aria-label={`Zoom to group “${title}”`}
          title="Zoom to this group"
          className="nodrag flex items-center gap-1.5 rounded-sm px-1 font-semibold hover:bg-white/10"
          style={{ color: hue }}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {title}
        </button>
        <span className="text-text-light">{stepCount(steps)}</span>
        {actions.editable && (
          <button
            type="button"
            onClick={() => actions.rename(group)}
            aria-label={`Edit group “${title}”`}
            title="Rename or ungroup"
            className="group-frame-edit nodrag rounded-sm p-0.5 text-text-light hover:bg-white/10 hover:text-text"
          >
            <Pencil className="h-3 w-3" aria-hidden />
          </button>
        )}
      </header>
    </section>
  );
};
