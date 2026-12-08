// Whether the canvas hides channel code (#315), remembered per workflow in
// this browser. By default shown, and hidden in a large workflow; without
// browser storage, a choice is only kept while the page is open.

import { useCallback, useEffect, useState } from "react";

const keyOf = (workflowId: string | undefined) => `nwave.hideChannelCode.${workflowId ?? "new"}`;

/** The choice made for the workflow, if any. */
const read = (workflowId: string | undefined): boolean | null => {
  try {
    const saved = window.localStorage.getItem(keyOf(workflowId));
    return saved === "true" ? true : saved === "false" ? false : null;
  } catch {
    return null;
  }
};

/** `large`: the workflow is large (canvasViews.ts LARGE_WORKFLOW_STEPS), and hides its channel code until shown. */
export const useChannelCodeHidden = (workflowId: string | undefined, large: boolean) => {
  const [choice, setChoice] = useState(() => read(workflowId));
  // Another workflow opened in the same page: its own choice.
  useEffect(() => setChoice(read(workflowId)), [workflowId]);
  const setHidden = useCallback(
    (next: boolean) => {
      setChoice(next);
      try {
        window.localStorage.setItem(keyOf(workflowId), String(next));
      } catch {
        // Not remembered: still hidden or shown while the page is open.
      }
    },
    [workflowId],
  );
  return [choice ?? large, setHidden] as const;
};
