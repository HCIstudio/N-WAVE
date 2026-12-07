// Top left of the canvas: find a step (#316); fold or unfold all groups
// (#313), or, stepped into one, the way back out; and channel code shown or
// hidden (#315).

import { ArrowUpFromDot, ChevronRight, Code, FoldVertical, UnfoldVertical } from "lucide-react";
import type React from "react";
import { groupTitle } from "../../groups/groups";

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
}

const BAR =
  "absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-md border border-panel-border bg-panel-background px-2 py-1 text-sm text-text shadow-sm";
const BUTTON = "flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-text hover:bg-accent";

/** "Channel code: shown / hidden". */
const ChannelCodeToggle: React.FC<{ hidden: boolean; onToggle: () => void }> = ({ hidden, onToggle }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-pressed={hidden}
    className={BUTTON}
    title={
      hidden
        ? "Show the channel code between the steps"
        : "Hide the channel code between the steps: steps connect straight, dashed, through it. The code stays the same."
    }
  >
    <Code className="h-4 w-4" aria-hidden />
    Channel code: {hidden ? "hidden" : "shown"}
  </button>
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
}) => {
  const toggle = channelCode && <ChannelCodeToggle {...channelCode} />;
  if (stepIn) {
    return (
      <div className={BAR}>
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
      </div>
    );
  }
  if (groups === 0 && !toggle && !find) return null;
  return (
    <div role="toolbar" aria-label="Canvas" className={BAR}>
      {find}
      {toggle}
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
