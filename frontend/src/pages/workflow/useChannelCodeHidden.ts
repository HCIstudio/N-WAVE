// Whether the canvas hides channel code (#315), remembered per workflow in
// this browser. Off (shown) by default; without browser storage, it is only
// kept while the page is open.

import { useCallback, useEffect, useState } from "react";

const keyOf = (workflowId: string | undefined) => `nwave.hideChannelCode.${workflowId ?? "new"}`;

const read = (workflowId: string | undefined): boolean => {
  try {
    return window.localStorage.getItem(keyOf(workflowId)) === "true";
  } catch {
    return false;
  }
};

export const useChannelCodeHidden = (workflowId: string | undefined) => {
  const [hidden, setHiddenState] = useState(() => read(workflowId));
  // Another workflow opened in the same page: its own choice.
  useEffect(() => setHiddenState(read(workflowId)), [workflowId]);
  const setHidden = useCallback(
    (next: boolean) => {
      setHiddenState(next);
      try {
        if (next) window.localStorage.setItem(keyOf(workflowId), "true");
        else window.localStorage.removeItem(keyOf(workflowId));
      } catch {
        // Not remembered: still hidden or shown while the page is open.
      }
    },
    [workflowId],
  );
  return [hidden, setHidden] as const;
};
