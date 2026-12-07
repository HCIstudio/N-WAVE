// Top left of the canvas, when the workflow has groups (#313): fold or unfold
// them all, or, stepped into one, the way back out.

import { ArrowUpFromDot, ChevronRight, FoldVertical, UnfoldVertical } from "lucide-react";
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
}

const BAR =
  "absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-md border border-panel-border bg-panel-background px-2 py-1 text-sm text-text shadow-sm";
const BUTTON = "flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-text hover:bg-accent";

const GroupBar: React.FC<GroupBarProps> = ({ workflowName, stepIn, steps, groups, folded, onFoldAll, onStepOut }) => {
  if (stepIn) {
    return (
      <div className={BAR}>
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
      </div>
    );
  }
  if (groups === 0) return null;
  return (
    <div role="toolbar" aria-label="Groups" className={BAR}>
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
