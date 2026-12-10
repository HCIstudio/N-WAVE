import type React from "react";
import { useState } from "react";
import { Database, Trash2 } from "lucide-react";
import { isDemoMode } from "../../api";
import { clearBrowserStorage } from "../../settings/browserStorage";

/** What clearing removes: in the demo all of the visitor's work, in an installation only this browser's choices. */
const WHAT_IS_KEPT = isDemoMode
  ? "The browser demo keeps everything here: your workflows, custom nodes, installed nf-core modules, settings, activity log and course progress."
  : "This browser keeps your own choices: notifications, course progress, the clipboard, panel sizes and what each workflow shows. Workflows, settings and runs are kept by N-WAVE and stay.";

const CONFIRM = isDemoMode
  ? "Delete all your workflows and everything else N-WAVE keeps in this browser?"
  : "Reset everything N-WAVE keeps in this browser?";

/** Global Settings: clearing all of N-WAVE's storage in this browser, then starting afresh. */
const BrowserStorageSettings: React.FC = () => {
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clear = async () => {
    setConfirming(false);
    setClearing(true);
    setError(null);
    try {
      await clearBrowserStorage();
      // Start afresh, without anything the open page still holds.
      window.location.reload();
    } catch (caught: unknown) {
      setClearing(false);
      setError(
        `The storage could not be cleared${caught instanceof Error ? `: ${caught.message}` : "."} Clear this site's data in the browser's settings instead.`,
      );
    }
  };

  return (
    <section aria-label="Browser storage" className="rounded-lg border border-panel-border p-5">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-text">
        <Database className="h-5 w-5" aria-hidden />
        Browser storage
      </h2>
      <p className="mt-1 text-sm text-text-light">{WHAT_IS_KEPT}</p>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-3">
        {confirming ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-text">{CONFIRM}</span>
            <button
              type="button"
              onClick={() => void clear()}
              className="rounded-md bg-red-600 px-3 py-1.5 text-white hover:bg-red-700"
            >
              Clear storage
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded-md border border-panel-border px-3 py-1.5 text-text hover:bg-accent"
            >
              Keep
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={clearing}
            className="inline-flex items-center gap-1.5 rounded-md border border-panel-border px-3 py-1.5 text-sm text-text hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            {clearing ? "Clearing…" : "Clear N-WAVE's browser storage"}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-500">
          {error}
        </p>
      )}
    </section>
  );
};

export default BrowserStorageSettings;
