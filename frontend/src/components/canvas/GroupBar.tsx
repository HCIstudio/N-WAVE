// Top left of the canvas: find a step (#316); fold or unfold all groups
// (#313), or, stepped into one, the way back out; and the channel code switch,
// shown or hidden (#315).

import { ArrowUpFromDot, ChevronRight, Code, FoldVertical, UnfoldVertical } from "lucide-react";
import type React from "react";
import type { MetroMode } from "../../canvas/metroView";
import { groupTitle } from "../../groups/groups";
import Term from "../common/ui/Term";

interface GroupBarProps {
  workflowName: string;
  /** The group stepped into. */
  stepIn: string | null;
  /** How many steps it has. */
  steps: number;
  groups: number;
  folded: number;
  onFoldAll: (folded: boolean) => void;
  onStepOut: () => void;
  /** Channel code hidden or not, when it can be (Global Settings → Features). */
  channelCode?: { hidden: boolean; onToggle: () => void };
  /** Find a step, first in the bar. */
  find?: React.ReactNode;
  /** Steps or metro map (Global Settings → Features): by zoom, or one of them at every zoom. */
  view?: { mode: MetroMode; onChange: (mode: MetroMode) => void };
}

// Placed by the page, at the top left of the canvas, with the Project panel under it.
const BAR =
  "pointer-events-auto flex max-w-full items-center gap-2 rounded-md border border-panel-border bg-panel-background px-2 py-1 text-sm text-text shadow-sm";
const BUTTON = "flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-text hover:bg-accent";

/** "Channel code" on or off: a switch, on while the channel code is shown. */
const ChannelCodeToggle: React.FC<{ hidden: boolean; onToggle: () => void }> = ({ hidden, onToggle }) => (
  <button
    type="button"
    role="switch"
    aria-checked={!hidden}
    onClick={onToggle}
    className={BUTTON}
    title={
      hidden
        ? "Channel code is hidden: steps connect straight, dashed, through it. Click to show it."
        : "Channel code is shown. Click to hide it: steps then connect straight, dashed, through it. The code stays the same."
    }
  >
    <Code className="h-4 w-4" aria-hidden />
    Channel code
    <span aria-hidden className={`relative h-3.5 w-6 rounded-full transition-colors ${hidden ? "bg-gray-400" : "bg-nextflow-green"}`}>
      <span
        className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white transition-all ${hidden ? "left-0.5" : "left-3"}`}
      />
    </span>
  </button>
);

const VIEWS: Array<{ mode: MetroMode; label: string; title: string }> = [
  { mode: "auto", label: "Auto", title: "The steps up close; zoomed far out, a metro map of the whole workflow" },
  { mode: "steps", label: "Steps", title: "The steps at every zoom: no metro map" },
  { mode: "map", label: "Map", title: "The metro map at every zoom: zoom into a part of it" },
];

/** How the canvas draws the workflow: the steps, the metro map, or which one by how far it is zoomed out. */
const ViewChoice: React.FC<{ mode: MetroMode; onChange: (mode: MetroMode) => void }> = ({ mode, onChange }) => (
  <div className="flex items-center gap-1">
    <fieldset className="flex items-center gap-0.5 rounded-sm border-0 bg-accent/40 p-0.5 text-xs">
      <legend className="sr-only">Draw the workflow as</legend>
      {VIEWS.map((view) => (
        <button
          key={view.mode}
          type="button"
          aria-pressed={mode === view.mode}
          title={view.title}
          onClick={() => onChange(view.mode)}
          className={`rounded-sm px-1.5 py-0.5 ${mode === view.mode ? "bg-background font-medium text-text shadow-sm" : "text-text-light hover:text-text"}`}
        >
          {view.label}
        </button>
      ))}
    </fieldset>
    <Term id="metro-map" />
  </div>
);

const GroupBar: React.FC<GroupBarProps> = ({
  workflowName,
  stepIn,
  steps,
  groups,
  folded,
  onFoldAll,
  onStepOut,
  channelCode,
  find,
  view,
}) => {
  const toggle = channelCode && (
    <span className="flex items-center">
      <ChannelCodeToggle {...channelCode} />
      <Term id="channel-code" />
    </span>
  );
  const choice = view && <ViewChoice {...view} />;
  if (stepIn) {
    return (
      <div className={BAR} data-canvas-overlay>
        {find}
        <nav aria-label="Breadcrumb" className="min-w-0">
          <ol className="flex items-center gap-1 text-text-light">
            <li>
              <button type="button" onClick={onStepOut} className="hover:text-text hover:underline">
                {workflowName || "Workflow"}
              </button>
            </li>
            <li className="flex min-w-0 items-center gap-1">
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span aria-current="page" className="truncate font-semibold text-text">
                {groupTitle(stepIn)}
              </span>
              <span className="shrink-0 text-xs">
                · {steps} {steps === 1 ? "step" : "steps"}
              </span>
            </li>
          </ol>
        </nav>
        <button type="button" onClick={onStepOut} className={BUTTON} title="Back to the whole workflow">
          <ArrowUpFromDot className="h-4 w-4" aria-hidden />
          Step out
        </button>
        {toggle}
        {choice}
      </div>
    );
  }
  if (groups === 0 && !toggle && !find && !choice) return null;
  return (
    <div role="toolbar" aria-label="Canvas" className={BAR} data-canvas-overlay>
      {find}
      {toggle}
      {choice}
      {folded < groups && (
        <button type="button" onClick={() => onFoldAll(true)} className={BUTTON} title="Show each group as one node">
          <FoldVertical className="h-4 w-4" aria-hidden />
          Fold all groups
        </button>
      )}
      {folded > 0 && (
        <button type="button" onClick={() => onFoldAll(false)} className={BUTTON} title="Show every group's steps">
          <UnfoldVertical className="h-4 w-4" aria-hidden />
          Unfold all
        </button>
      )}
    </div>
  );
};

export default GroupBar;
