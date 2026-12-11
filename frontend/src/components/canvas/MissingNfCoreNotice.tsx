import type React from "react";
import { PackagePlus } from "lucide-react";
import type { NfCoreInstall } from "../../pages/workflow/useNfCoreInstall";

/** Failures ("id: reason") by reason, so eleven "Failed to fetch" read as one line. */
const byReason = (failures: string[]): { reason: string; ids: string[] }[] => {
  const groups = new Map<string, string[]>();
  for (const failure of failures) {
    const at = failure.indexOf(": ");
    const id = at === -1 ? failure : failure.slice(0, at);
    const reason = at === -1 ? "" : failure.slice(at + 2);
    groups.set(reason, [...(groups.get(reason) ?? []), id]);
  }
  return [...groups].map(([reason, ids]) => ({ reason, ids }));
};

/**
 * The nf-core modules and subworkflows the workflow uses but that aren't
 * installed (an example, or a workflow from another install), with a button
 * to install them. Shown at the top of the workflow check and in the dialog
 * that comes up when running or opening a step needs them.
 */
const MissingNfCoreNotice: React.FC<{ install: NfCoreInstall }> = ({ install }) => {
  const { components, installing, failures, cancelled } = install;
  if (components.length === 0 && failures.length === 0) return null;
  const count = components.length;

  return (
    <section
      aria-label="Missing nf-core components"
      className="flex flex-wrap items-start gap-2 rounded-md border border-amber-500/60 bg-amber-50 p-2 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <PackagePlus className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
      <div className="min-w-0 flex-1">
        {installing ? (
          <output>Installing {installing}</output>
        ) : count === 0 ? (
          <p>Everything this workflow uses is installed now.</p>
        ) : (
          <>
            <p>
              This workflow uses {count} nf-core component{count === 1 ? "" : "s"} that{" "}
              {count === 1 ? "isn't" : "aren't"} installed{count === 1 ? `: ${components[0]}` : ""}. Their steps
              have no settings and add no code until {count === 1 ? "it is" : "they are"}.
              {cancelled && " Installing was cancelled; what finished stays installed."}
            </p>
            {count > 1 && (
              <details className="mt-1">
                <summary className="cursor-pointer text-xs font-medium">Show which</summary>
                <p className="mt-1 text-xs">{components.join(", ")}</p>
              </details>
            )}
          </>
        )}
        {failures.length > 0 && !installing && (
          <div role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">
            <ul className="list-disc pl-4">
              {byReason(failures).map(({ reason, ids }) => (
                <li key={reason}>
                  {ids.length === 1 ? (
                    `${ids[0]} wasn't installed${reason ? `: ${reason}` : "."}`
                  ) : (
                    <>
                      {ids.length} weren&apos;t installed{reason ? `: ${reason}` : "."}{" "}
                      <span className="text-red-700/80 dark:text-red-300/80">({ids.join(", ")})</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-1">
              Check the connection to GitHub and try again. The rest of the workflow can still be built and exported.
            </p>
          </div>
        )}
      </div>
      {installing ? (
        <button
          type="button"
          onClick={install.cancel}
          className="rounded-md border border-amber-700/40 bg-white/70 px-2.5 py-1 text-xs font-medium text-amber-950 hover:bg-white"
        >
          Cancel
        </button>
      ) : (
        count > 0 && (
          <button
            type="button"
            onClick={() => void install.install()}
            className="rounded-md bg-nextflow-green px-2.5 py-1 text-xs font-medium text-white hover:bg-nextflow-green-dark"
          >
            {failures.length > 0 ? "Try again" : count === 1 ? "Install it" : "Install them"}
          </button>
        )
      )}
    </section>
  );
};

export default MissingNfCoreNotice;
