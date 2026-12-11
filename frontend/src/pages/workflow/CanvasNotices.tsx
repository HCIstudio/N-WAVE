import { Lock } from "lucide-react";
import type React from "react";

interface CanvasNoticesProps {
  isRunning: boolean;
}

/**
 * While a run goes the canvas is locked: a frame and a notice at the top of
 * the canvas say so (the edit guards block the edits). Node panels (z-index
 * 10 and up) open over the notice, never under. Missing nf-core components
 * are in the workflow check, not here, so nothing stays in the way.
 */
const CanvasNotices: React.FC<CanvasNoticesProps> = ({ isRunning }) =>
  isRunning ? (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 ring-4 ring-inset ring-amber-400/70"
      />
      <div className="pointer-events-none absolute left-1/2 top-4 z-[9] flex w-[min(42rem,calc(100%-9rem))] -translate-x-1/2 flex-col gap-2">
        <output
          aria-label="Workflow locked"
          className="pointer-events-auto flex items-center gap-2 rounded-lg border border-amber-500/60 bg-amber-100 px-4 py-2 text-sm text-amber-900 shadow-lg"
        >
          <Lock className="h-4 w-4 shrink-0" aria-hidden />
          <span>Running: the workflow is locked until the run finishes or is cancelled.</span>
        </output>
      </div>
    </>
  ) : null;

export default CanvasNotices;
