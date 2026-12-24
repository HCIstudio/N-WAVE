import type React from "react";
import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Link } from "react-router";
import { isDemoMode } from "../../../api";
import {
  cancelRun,
  deleteRun,
  describeRunDeletion,
  getRunLog,
  listRuns,
  type RunDeletion,
  type RunSummary,
} from "../../../api/runs";
import { formatBytes } from "../../../utils/fileContent";
import ConfirmDialog from "../dialogs/ConfirmDialog";
import { getErrorMessage } from "../../../utils/errors";
import { stripTerminalCodes } from "../../../utils/terminalCodes";
import { explainFailure } from "../../../execution/failureExplanations";
import FailureExplanationCard from "./FailureExplanationCard";
import RunPerformance, { RunReportButtons } from "./RunPerformance";
import RunResultsList from "./RunResultsList";
import { useFeature } from "../../../settings/useFeatures";

/** Lines that point at the problem in a Nextflow log. */
const ERROR_LINE =
  /\b(ERROR|error|Error|Exception|failed|FAILED|Caused by|not found|No such file|denied)\b/;

/** A line of the log to show, e.g. a failure explanation's evidence (a new object each time). */
export interface LogHighlight {
  /** Counted from 0. */
  line: number;
}

/** A run's output, with error lines marked, scrolled to the end. */
export const RunLog: React.FC<{ text: string; label?: string; highlight?: LogHighlight | null }> = ({
  text: raw,
  label = "Run log",
  highlight,
}) => {
  const text = stripTerminalCodes(raw);
  const ref = useRef<HTMLPreElement>(null);
  // Follow the output while it grows, unless the reader scrolled up.
  const atBottom = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when the text changes.
  useEffect(() => {
    const element = ref.current;
    if (element && atBottom.current) element.scrollTop = element.scrollHeight;
  }, [text]);
  // Scroll to the line asked for, and stop following the end.
  useEffect(() => {
    if (!highlight) return;
    const line = ref.current?.querySelector<HTMLElement>(`[data-line="${highlight.line}"]`);
    if (!line) return;
    atBottom.current = false;
    line.scrollIntoView?.({ block: "center" });
  }, [highlight]);

  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Without clipboard access, the text can still be selected and copied.
      setCopied(false);
    }
  };

  if (!text.trim()) {
    return (
      <p className="p-4 text-sm text-gray-700">
        No output yet. The log fills in while the workflow runs.
      </p>
    );
  }
  return (
    <div className="relative h-full min-h-0">
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`Copy ${label.toLowerCase()}`}
        className="absolute right-4 top-2 z-10 inline-flex items-center gap-1 rounded-sm bg-gray-700 px-2 py-1 text-xs text-gray-100 hover:bg-gray-600"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
        {copied ? "Copied" : "Copy"}
      </button>
      <pre
        ref={ref}
        role="log"
        aria-label={label}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a long log scrolls with the keyboard too.
        tabIndex={0}
        onScroll={(event) => {
          const element = event.currentTarget;
          atBottom.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <
            24;
        }}
        className="h-full min-h-0 select-text overflow-auto whitespace-pre-wrap break-words bg-gray-900 p-3 pt-9 font-mono text-xs leading-relaxed text-gray-100"
      >
        {text.split("\n").map((line, index) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: log lines have no other identity.
            key={index}
            data-line={index}
            aria-current={highlight?.line === index ? "true" : undefined}
            className={
              highlight?.line === index
                ? "-mx-1 rounded-sm bg-yellow-300/30 px-1 text-yellow-100 ring-1 ring-yellow-300/70"
                : ERROR_LINE.test(line)
                  ? "text-red-300"
                  : undefined
            }
          >
            {line}
            {"\n"}
          </span>
        ))}
      </pre>
    </div>
  );
};

const STATUS_STYLES: Record<RunSummary["status"], string> = {
  running: "bg-blue-100 text-blue-800",
  succeeded: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
  cancelled: "bg-gray-200 text-gray-800",
  unknown: "bg-gray-200 text-gray-800",
};

/** How often the list is reloaded while a run in it goes on. */
const RUNNING_REFRESH_MS = 5000;

const formatTime = (iso: string) => new Date(iso).toLocaleString();

const duration = (run: RunSummary): string => {
  if (!run.finishedAt) return "";
  const seconds = Math.max(
    0,
    Math.round(
      (new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) /
        1000,
    ),
  );
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
};

/** One earlier run: what happened, its log and its results. */
const RunDetails: React.FC<{
  run: RunSummary;
  onChange: () => void;
  /** Link to the run's workflow (the list of every workflow's runs). */
  linkWorkflow?: boolean;
  labelFor?: (process: string) => string | undefined;
  /** Shows the run on the canvas; null when it is shown already. */
  onShowRun?: ((runId: string) => void) | null;
  /** The run (and the runs recorded in its folder) was deleted. */
  onDeleted: () => void;
}> = ({ run, onChange, linkWorkflow = false, labelFor, onShowRun, onDeleted }) => {
  const [log, setLog] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  // Deleting: what it takes (asked first), then the request.
  const [deletion, setDeletion] = useState<RunDeletion | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const askDelete = async () => {
    setDeleteError(null);
    try {
      setDeletion(await describeRunDeletion(run.id));
    } catch (askError: unknown) {
      setDeleteError(getErrorMessage(askError, "Could not delete the run."));
    }
  };
  const confirmDelete = async () => {
    setDeleting(true);
    try {
      await deleteRun(run.id);
      setDeletion(null);
      onDeleted();
    } catch (deleteFailed: unknown) {
      setDeletion(null);
      setDeleteError(getErrorMessage(deleteFailed, "Could not delete the run."));
    } finally {
      setDeleting(false);
    }
  };
  const others = deletion ? deletion.runs.filter((id) => id !== run.id).length : 0;
  // A run that goes on without this page (it was reloaded, or the
  // connection dropped) can still be stopped here.
  const stop = async () => {
    setStopping(true);
    try {
      await cancelRun(run.id);
      onChange();
    } catch (stopError: unknown) {
      setError(getErrorMessage(stopError, "Could not stop the run."));
    } finally {
      setStopping(false);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload the log when the run's status changes.
  useEffect(() => {
    let cancelled = false;
    setLog(null);
    setError(null);
    getRunLog(run.id).then(
      (text) => !cancelled && setLog(text),
      (loadError: unknown) =>
        !cancelled &&
        setError(getErrorMessage(loadError, "This run has no saved log.")),
    );
    return () => {
      cancelled = true;
    };
  }, [run.id, run.status]);
  const explanationsOn = useFeature("failureExplanations");
  const performanceOn = useFeature("performance");
  const failure = log && explanationsOn ? explainFailure(log) : null;
  const [highlight, setHighlight] = useState<LogHighlight | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new run starts unhighlighted.
  useEffect(() => setHighlight(null), [run.id]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {linkWorkflow && run.workflowId && (
        <Link
          to={`/workflow/${run.workflowId}`}
          className="self-start text-xs font-medium text-nextflow-green underline underline-offset-2"
        >
          Open {run.workflowName ?? "the workflow"}
        </Link>
      )}
      {run.status === "running" && (
        <div className="flex items-center justify-between gap-2 rounded-sm bg-blue-50 p-2 text-xs text-blue-900">
          <span>This run is still going on the server.</span>
          <button
            type="button"
            onClick={() => void stop()}
            disabled={stopping}
            className="rounded-sm border border-blue-300 bg-white px-2 py-1 font-medium hover:bg-blue-100 disabled:opacity-60"
          >
            {stopping ? "Stopping…" : "Stop run"}
          </button>
        </div>
      )}
      {run.message && (
        <p className="rounded-sm bg-red-50 p-2 text-xs text-red-800">
          {run.message}
        </p>
      )}
      {run.status === "failed" && failure && (
        <FailureExplanationCard
          explanation={failure}
          onShowEvidence={(line) => setHighlight({ line })}
        />
      )}
      {run.status !== "running" && <RunReportButtons runId={run.id} />}
      {run.status !== "running" && onShowRun !== undefined && (
        <button
          type="button"
          onClick={() => onShowRun?.(run.id)}
          disabled={onShowRun === null}
          className="self-start rounded-sm border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-800 hover:bg-gray-100 disabled:opacity-60"
        >
          {onShowRun === null ? "Shown on the canvas" : "Show on canvas"}
        </button>
      )}
      {run.status !== "running" && !isDemoMode && (
        <button
          type="button"
          onClick={() => void askDelete()}
          disabled={deleting}
          className="self-start rounded-sm border border-red-300 bg-white px-2 py-1 text-xs font-medium text-red-800 hover:bg-red-50 disabled:opacity-60"
        >
          {deleting ? "Deleting…" : "Delete run"}
        </button>
      )}
      {deleteError && (
        <p role="alert" className="rounded-sm bg-red-50 p-2 text-xs text-red-800">
          {deleteError}
        </p>
      )}
      <ConfirmDialog
        isOpen={deletion !== null}
        title="Delete this run?"
        message={`This deletes the run's folder on the server (${formatBytes(deletion?.bytes ?? 0)}): its results, log, input files and the cache a later run resumes from.${
          others > 0
            ? ` ${others} other run${others === 1 ? " was" : "s were"} recorded in the same folder (a resumed run shares it): ${others === 1 ? "it goes" : "they go"} too.`
            : ""
        } This can't be undone.`}
        confirmText="Delete run"
        cancelText="Keep it"
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeletion(null)}
      />
      {run.status === "succeeded" && (
        <section aria-label="Run results" className="space-y-1 text-gray-800">
          <RunResultsList runId={run.id} label="Run reports" />
        </section>
      )}
      {run.status !== "running" && performanceOn && (
        <details className="rounded-sm border border-gray-200 text-gray-800">
          <summary className="cursor-pointer px-2 py-1 text-sm font-medium">
            Time, memory and bytes per step
          </summary>
          <RunPerformance runId={run.id} showLinks={false} labelFor={labelFor} />
        </details>
      )}
      <div className="min-h-[12rem] flex-1">
        {error ? (
          <p className="text-xs text-gray-700">{error}</p>
        ) : log === null ? (
          <p className="text-xs text-gray-700">Loading the log…</p>
        ) : (
          <RunLog text={log} label={`Log of run ${run.id}`} highlight={highlight} />
        )}
      </div>
    </div>
  );
};

/** The workflow's earlier runs, newest first (kept by the backend). */
const RunHistory: React.FC<{
  workflowId: string | null | undefined;
  /** Every workflow's runs instead (the home page), each with its workflow's name. */
  everyWorkflow?: boolean;
  /** Changes when a run starts or ends, to reload the list. */
  refreshKey?: unknown;
  /** The canvas name of the node that runs a Nextflow process, if any. */
  labelFor?: (process: string) => string | undefined;
  /** Shows an earlier run on the canvas. */
  onShowRun?: (runId: string) => void;
  /** The run the canvas shows. */
  shownRunId?: string | null;
}> = ({ workflowId, everyWorkflow = false, refreshKey, labelFor, onShowRun, shownRunId }) => {
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const anyRunning = runs?.some((run) => run.status === "running") ?? false;

  // While a run goes on, check now and then whether it ended.
  useEffect(() => {
    if (!anyRunning) return;
    const timer = window.setInterval(
      () => setReload((count) => count + 1),
      RUNNING_REFRESH_MS,
    );
    return () => window.clearInterval(timer);
  }, [anyRunning]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey and reload reload the list.
  useEffect(() => {
    if (!workflowId && !everyWorkflow) return;
    let cancelled = false;
    listRuns(everyWorkflow ? undefined : (workflowId ?? undefined), everyWorkflow ? 100 : undefined).then(
      (list) => {
        if (cancelled) return;
        setRuns(list);
        setError(null);
      },
      (loadError: unknown) =>
        !cancelled &&
        setError(getErrorMessage(loadError, "Could not load the runs.")),
    );
    return () => {
      cancelled = true;
    };
  }, [workflowId, everyWorkflow, refreshKey, reload]);

  if (!workflowId && !everyWorkflow) {
    return (
      <p className="p-4 text-sm text-gray-700">
        Save the workflow to keep a history of its runs.
      </p>
    );
  }
  if (error) {
    return (
      <p role="alert" className="p-4 text-sm text-red-700">
        {error}
      </p>
    );
  }
  if (!runs) return <p className="p-4 text-sm text-gray-700">Loading runs…</p>;
  if (runs.length === 0) {
    return (
      <p className="p-4 text-sm text-gray-700">
        {everyWorkflow
          ? "No workflow has been run on this server yet."
          : "This workflow hasn't been run on this server yet."}
      </p>
    );
  }
  const current = runs.find((run) => run.id === selected);

  return (
    <div className="flex h-full min-h-0 gap-3 p-3">
      <ul
        aria-label="Earlier runs"
        className={`${everyWorkflow ? "w-72" : "w-56"} shrink-0 space-y-1 overflow-y-auto`}
      >
        {runs.map((run) => (
          <li key={run.id}>
            <button
              type="button"
              onClick={() => setSelected(run.id)}
              aria-pressed={run.id === selected}
              className={`w-full rounded-sm border px-2 py-1.5 text-left text-xs ${
                run.id === selected
                  ? "border-nextflow-green bg-green-50"
                  : "border-gray-300 hover:bg-gray-100"
              }`}
            >
              {everyWorkflow && (
                <span className="block truncate font-medium text-gray-900">
                  {run.workflowName ?? run.id}
                </span>
              )}
              <span
                className={`mr-1 rounded-sm px-1.5 py-0.5 font-medium ${STATUS_STYLES[run.status]}`}
              >
                {run.status}
              </span>
              <span className="text-gray-800">{formatTime(run.startedAt)}</span>
              {duration(run) && (
                <span className="text-gray-600"> · {duration(run)}</span>
              )}
              {run.resumedFrom && (
                <span className="text-sky-800" title={`Resumed run ${run.resumedFrom}`}>
                  {" "}
                  · resumed
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <div className="flex min-w-0 flex-1 flex-col">
        {current ? (
          <RunDetails
            run={current}
            onChange={() => setReload((count) => count + 1)}
            linkWorkflow={everyWorkflow}
            labelFor={labelFor}
            onShowRun={onShowRun ? (current.id === shownRunId ? null : onShowRun) : undefined}
            onDeleted={() => {
              setSelected(null);
              setReload((count) => count + 1);
            }}
          />
        ) : (
          <p className="text-sm text-gray-700">
            Pick a run to see its log and results.
          </p>
        )}
      </div>
    </div>
  );
};

export default RunHistory;
