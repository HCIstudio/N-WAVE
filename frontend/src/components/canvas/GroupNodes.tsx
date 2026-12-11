// How a group of steps (#221) looks in the editor: a frame behind its steps,
// in a color of its own, whose name zooms to it and whose pencil opens the
// group's editor. It isn't a step of its own. Zoomed far out (a large
// workflow seen whole), the name stays readable (index.css, .group-frame-title).
// Folded (#313), the group is one node, a stack of cards like an nf-core
// subworkflow's, whose Step in shows its steps.

import { Handle, type NodeProps, Position, useReactFlow, useStore } from "@xyflow/react";
import clsx from "clsx";
import { AlertTriangle, ArrowDownToDot, FoldVertical, Layers, Pencil, UnfoldVertical, XCircle } from "lucide-react";
import type React from "react";
import { createContext, useContext } from "react";
import type { GroupNodeData } from "../../canvas/canvasViews";
import { farTitleZoom, shownTitlesOf, titlePlacementZoom } from "../../canvas/frameTitles";
import { useMetroMode, useMetroReference } from "../../canvas/metroView";
import { useFeature } from "../../settings/useFeatures";
import { NodeProblemsContext } from "../../execution/NodeProblemsContext";
import { RunTasksContext } from "../../execution/RunTasksContext";
import type { GroupFoldData } from "../../groups/folding";
import { groupColor } from "../../groups/groupColors";
import { FAR_ZOOM } from "./zoomLevel";

/**
 * Zoomed far out, a group's name is drawn larger than the canvas's scale so it
 * stays readable (index.css). Read here, by the few names, not by a style
 * variable on the canvas: one there makes the browser restyle every node and
 * connection on each step of a zoom. Rounded: a name redraws only when its size changes.

 */
/** Whether the canvas draws as zoomed far out: below FAR_ZOOM, or the metro map chosen for every zoom. */
const useFarAt = (): ((zoom: number) => boolean) => {
  // Both hooks always run: a short-circuit would change the hooks' order.
  const mode = useMetroMode();
  const metroOn = useFeature("metroMap");
  const pinned = mode === "map" && metroOn;
  return (zoom) => pinned || zoom < FAR_ZOOM;
};

const useFarTitleStyle = (width?: number): React.CSSProperties | undefined => {
  const reference = useMetroReference();
  const farAt = useFarAt();
  const scale = useStore((state) => (farAt(state.transform[2]) ? Math.round((1.3 / farTitleZoom(state.transform[2], reference)) * 100) / 100 : 0));
  // No wider than its frame, drawn larger: a name doesn't run under the next frame's.
  return scale > 0 ? { transform: `scale(${scale})`, maxWidth: width ? width / scale : undefined } : undefined;
};

/**
 * Zoomed far out, where the frame's name goes: how far along its frame's top,
 * or null when it would run over a larger group's or cover steps wherever it
 * went (index.css hides it then). On a metro map, as at the zoom the map is
 * laid out for, however it is zoomed: the stations' names were put around
 * these names, and a name left out there would cover one if it came back.
 */
const useTitleShift = (id: string): number | null => {
  const reference = useMetroReference();
  const farAt = useFarAt();
  return useStore((state) => {
    const zoom = state.transform[2];
    if (!farAt(zoom)) return 0;
    return shownTitlesOf(state.nodeLookup, titlePlacementZoom(zoom, reference)).get(id) ?? null;
  });
};

export interface GroupActions {
  rename: (group: string) => void;
  ungroup: (group: string) => void;
  /** Folds or unfolds a group: only what the canvas shows. */
  fold: (group: string, folded: boolean) => void;
  /** Shows only the group's steps, to see and edit them. */
  stepIn: (group: string) => void;
  /** Opens the workflow check at the group's findings. */
  showProblems: (group: string) => void;
  /** Whether the workflow can be changed (not while it runs). */
  editable: boolean;
}

export const GroupActionsContext = createContext<GroupActions>({
  rename: () => {},
  ungroup: () => {},
  fold: () => {},
  stepIn: () => {},
  showProblems: () => {},
  editable: false,
});

export { GROUP_COLORS, groupColor } from "../../groups/groupColors";

const stepCount = (steps: string[]) => `${steps.length} ${steps.length === 1 ? "step" : "steps"}`;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * What the workflow check found on a group's steps (#321): its errors and
 * warnings, a button that opens the check at the group's findings. Nothing
 * when it found nothing.
 */
const GroupProblems: React.FC<{ group: string; title: string; members: string[]; tone: "frame" | "fold" }> = ({
  group,
  title,
  members,
  tone,
}) => {
  const problems = useContext(NodeProblemsContext);
  const { showProblems } = useContext(GroupActionsContext);
  const found = members.flatMap((id) => problems[id] ?? []);
  if (found.length === 0) return null;
  const errors = found.filter((problem) => problem.level === "error").length;
  const warnings = found.length - errors;
  const summary = [errors > 0 && plural(errors, "error"), warnings > 0 && plural(warnings, "warning")].filter(Boolean).join(", ");
  return (
    <button
      type="button"
      onClick={() => showProblems(group)}
      aria-label={`${summary} in group “${title}”: show them`}
      title="Show them in the workflow check"
      className={clsx(
        "group-problems nodrag flex items-center gap-1.5 rounded-sm px-1 font-medium",
        tone === "frame" ? "hover:bg-white/10" : "hover:bg-gray-100",
      )}
    >
      {errors > 0 && (
        <span className="flex items-center gap-0.5 text-red-600">
          <XCircle className="h-3 w-3" aria-hidden />
          {errors}
        </span>
      )}
      {warnings > 0 && (
        <span className="flex items-center gap-0.5 text-yellow-600">
          <AlertTriangle className="h-3 w-3" aria-hidden />
          {warnings}
        </span>
      )}
    </button>
  );
};

/** The frame around a group's steps; only its header takes clicks. */
export const GroupFrameNode: React.FC<NodeProps> = ({ id, data, positionAbsoluteX, positionAbsoluteY, width, height }) => {
  const { group, title, steps, members, color } = data as GroupNodeData;
  const actions = useContext(GroupActionsContext);
  const farTitle = useFarTitleStyle(width);
  const shift = useTitleShift(id);
  const { fitBounds } = useReactFlow();
  const hue = groupColor(color ?? 0);
  return (
    <section
      aria-label={`Group “${title}”`}
      data-group={group}
      data-color={hue}
      className="pointer-events-none h-full w-full rounded-lg border-2"
      style={{ borderColor: `${hue}b3`, backgroundColor: `${hue}0f` }}
    >
      <header
        title={`Subworkflow ${group} in the code`}
        style={shift ? ({ ...farTitle, "--title-shift": `${shift}px` } as React.CSSProperties) : farTitle}
        data-crowded={shift === null ? "" : undefined}
        className="group-frame-title pointer-events-auto flex w-max max-w-full flex-wrap items-center gap-x-1 rounded-md px-1 py-0.5 text-xs"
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
          className="nodrag flex min-w-0 items-center gap-1.5 rounded-sm px-1 text-left font-semibold hover:bg-white/10"
          style={{ color: hue }}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="break-words">{title}</span>
        </button>
        <span className="whitespace-nowrap text-text-light">{stepCount(steps)}</span>
        <GroupProblems group={group} title={title} members={members ?? []} tone="frame" />
        <button
          type="button"
          onClick={() => actions.fold(group, true)}
          aria-label={`Fold group “${title}”`}
          title="Fold: show the group as one node"
          className="group-frame-fold nodrag rounded-sm p-0.5 text-text-light hover:bg-white/10 hover:text-text"
        >
          <FoldVertical className="h-3 w-3" aria-hidden />
        </button>
        {actions.editable && (
          <button
            type="button"
            onClick={() => actions.rename(group)}
            aria-label={`Edit group “${title}”`}
            title="Rename, recolor or ungroup"
            className="group-frame-edit nodrag rounded-sm p-0.5 text-text-light hover:bg-white/10 hover:text-text"
          >
            <Pencil className="h-3 w-3" aria-hidden />
          </button>
        )}
      </header>
    </section>
  );
};

/** What a folded group's steps did in the last run, summed up. */
const useFoldRun = (members: string[]) => {
  const { nodeRuns } = useContext(RunTasksContext);
  const counts = { running: 0, failed: 0, done: 0, ran: 0 };
  for (const id of members) {
    const run = nodeRuns[id];
    if (!run) continue;
    counts.ran += 1;
    if (run.status === "running") counts.running += 1;
    else if (run.status === "failed") counts.failed += 1;
    else counts.done += 1;
  }
  return counts;
};

/** A folded group: one node with the group's inputs and outputs, opened with Step in. */
export const GroupFoldNode: React.FC<NodeProps> = ({ data, selected }) => {
  const { group, title, steps, members, color, takes, emits } = data as GroupFoldData;
  const actions = useContext(GroupActionsContext);
  const farTitle = useFarTitleStyle();
  const hue = groupColor(color ?? 0);
  const run = useFoldRun(members);
  const status = run.failed
    ? `${run.failed} failed`
    : run.running
      ? `${run.running} running`
      : run.ran
        ? `${run.done}/${members.length} done`
        : "";
  const rows = Math.max(takes.length, emits.length, 1);
  return (
    <section
      aria-label={`Folded group “${title}”`}
      data-group={group}
      data-status={run.failed ? "failed" : run.running ? "running" : run.ran ? "done" : "none"}
      className="group-fold relative h-full w-full"
    >
      {/* Two cards behind it: the group holds several steps. */}
      {[2, 1].map((depth) => (
        <div
          key={depth}
          aria-hidden="true"
          className={clsx(
            "pointer-events-none absolute inset-0 -z-10 rounded-lg border-2 bg-white",
            depth === 1 ? "translate-x-1.5 translate-y-1.5" : "translate-x-3 translate-y-3 brightness-95",
          )}
          style={{ borderColor: hue }}
        />
      ))}
      <div
        className={clsx(
          "group-fold-body flex h-full w-full flex-col overflow-hidden rounded-lg border-2 bg-white text-gray-800",
          selected && "ring-2 ring-blue-500",
          run.failed > 0 && "bg-red-50",
        )}
        style={{ borderColor: hue }}
      >
        <header style={farTitle} className="group-fold-title flex w-max max-w-full items-center gap-1 rounded-md px-2 pt-1.5">
          <Layers className="h-3.5 w-3.5 shrink-0" style={{ color: hue }} aria-hidden />
          <span className="truncate text-xs font-semibold" title={`Subworkflow ${group} in the code`}>
            {title}
          </span>
          <GroupProblems group={group} title={title} members={members} tone="fold" />
          <button
            type="button"
            onClick={() => actions.fold(group, false)}
            aria-label={`Unfold group “${title}”`}
            title="Unfold: show its steps here"
            className="nodrag ml-auto shrink-0 rounded-sm p-0.5 text-gray-600 hover:bg-gray-100 hover:text-gray-900"
          >
            <UnfoldVertical className="h-3.5 w-3.5" aria-hidden />
          </button>
        </header>
        <p className="flex flex-wrap gap-x-1.5 px-2 text-[10px] text-gray-600">
          <span title={steps.join(", ")}>{stepCount(steps)}</span>
          {status && <span className={clsx("font-medium", run.failed > 0 && "text-red-700")}>· {status}</span>}
        </p>
        <div className="relative mt-1 grow" style={{ minHeight: rows * 22 }}>
          {takes.map((take, index) => (
            <div key={take.id} className="absolute left-0 flex h-[22px] max-w-[50%] items-center pl-2 text-[10px] text-gray-700" style={{ top: index * 22 }}>
              <Handle
                type="target"
                id={take.id}
                position={Position.Left}
                isConnectable={false}
                className="!h-2.5 !w-2.5 !border-gray-500 !bg-white"
                style={{ top: 11 }}
              />
              <span className="truncate" title={take.label}>{take.label}</span>
            </div>
          ))}
          {emits.map((emit, index) => (
            <div key={emit.id} className="absolute right-0 flex h-[22px] max-w-[50%] items-center justify-end pr-2 text-[10px] text-gray-700" style={{ top: index * 22 }}>
              <span className="truncate" title={emit.label}>{emit.label}</span>
              <Handle
                type="source"
                id={emit.id}
                position={Position.Right}
                isConnectable={false}
                className="!h-2.5 !w-2.5 !border-gray-500 !bg-white"
                style={{ top: 11 }}
              />
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={() => actions.stepIn(group)}
          title={`Step in: show and edit the steps of ${title}`}
          className="nodrag flex h-[30px] shrink-0 items-center justify-center gap-1 border-t border-gray-200 bg-gray-50 text-[11px] font-medium text-gray-700 hover:bg-gray-100"
        >
          <ArrowDownToDot className="h-3.5 w-3.5" aria-hidden />
          Step in
        </button>
      </div>
    </section>
  );
};
