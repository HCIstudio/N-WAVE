// Installing the nf-core components a workflow uses but lacks. One install
// at a time, shared by the workflow check and the install dialog, so either
// shows how it goes and can cancel it.

import { useCallback, useRef, useState } from "react";
import { importPackNodes } from "../../api/nodePacks";

export interface NfCoreInstall {
  /** The components the canvas uses but lacks. */
  components: string[];
  /** What is being installed now, e.g. "nf-core/fastqc (1 of 3)"; null when idle. */
  installing: string | null;
  /** What the last install couldn't do. */
  failures: string[];
  /** Whether the last install was cancelled. */
  cancelled: boolean;
  install: () => Promise<void>;
  cancel: () => void;
}

export const useNfCoreInstall = (components: string[], onInstalled: () => void): NfCoreInstall => {
  const [installing, setInstalling] = useState<string | null>(null);
  const [failures, setFailures] = useState<string[]>([]);
  const [cancelled, setCancelled] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const install = useCallback(async () => {
    if (controller.current || components.length === 0) return;
    const current = new AbortController();
    controller.current = current;
    setInstalling("…");
    setFailures([]);
    setCancelled(false);
    try {
      const result = await importPackNodes([], components, {
        signal: current.signal,
        onInstalling: (id, position, count) => setInstalling(count > 1 ? `${id} (${position} of ${count})` : id),
      });
      setFailures(result.failures);
      setCancelled(Boolean(result.cancelled));
    } catch (error) {
      setFailures([error instanceof Error ? error.message : "Installing failed."]);
    } finally {
      controller.current = null;
      setInstalling(null);
      onInstalled();
    }
  }, [components, onInstalled]);

  const cancel = useCallback(() => controller.current?.abort(), []);

  return { components, installing, failures, cancelled, install, cancel };
};
