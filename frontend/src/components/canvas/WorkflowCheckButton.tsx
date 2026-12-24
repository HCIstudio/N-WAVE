// The workflow check in the bottom bar: how many problems there are, and the
// list of them (each one can show its node). A long list comes in sections,
// by kind or by group (#321), each opened to see its findings.

import { AlertTriangle, CheckCircle2, ChevronRight, Info, Loader, PackagePlus, RefreshCw, XCircle } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { EXPLAINED, howExplainedUrl } from "../../docs/links";
import { byGroup, byKind, type CheckSection } from "../../pages/workflow/checkSections";
import { demoUnavailable } from "../common/ui/NeedsInstall";

export interface CheckProblem {
  id: string;
  /** A note is something to know, no fault. */
  level: "error" | "warning" | "note";
  message: string;
  nodeId?: string;
  system?: boolean;
}

interface WorkflowCheckButtonProps {
  problems: CheckProblem[];
  /** Node labels by ID, to name each problem's node. */
  nodeLabels: Record<string, string>;
  onShowNode: (nodeId: string) => void;
  /** Ask the server again (Docker, Nextflow); none without a server. */
  onRecheck?: () => void;
  isChecking: boolean;
  /** Whether problems keep the workflow from running (false: they only warn). */
  blocking?: boolean;
  /** The group each step is in, by node ID: findings can be listed by group. */
  nodeGroups?: Record<string, string>;
  /** Opens the check at a group's findings (a count on its frame was clicked); `at` tells clicks apart. */
  focusGroup?: { group: string; at: number } | null;
  /**
   * Something to do before the findings, at the top of the check: the nf-core
   * components to install. The button shows that there is one.
   */
  notice?: { content: React.ReactNode; label: string } | null;
}

/** Up to this many findings come as one list; more, in sections. */
const FLAT_LIMIT = 5;

type View = "kind" | "group";

const Counts: React.FC<{ errors: number; warnings: number; notes: number }> = ({ errors, warnings, notes }) => (
  <span className="ml-auto flex shrink-0 items-center gap-2 text-xs font-normal">
    {errors > 0 && (
      <span className="flex items-center gap-0.5 text-red-600">
        <XCircle className="h-3.5 w-3.5" aria-hidden />
        {errors}
        <span className="sr-only">{errors === 1 ? " error" : " errors"}</span>
      </span>
    )}
    {warnings > 0 && (
      <span className="flex items-center gap-0.5 text-yellow-700">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
        {warnings}
        <span className="sr-only">{warnings === 1 ? " warning" : " warnings"}</span>
      </span>
    )}
    {notes > 0 && (
      <span className="flex items-center gap-0.5 text-text-light">
        <Info className="h-3.5 w-3.5" aria-hidden />
        {notes}
        <span className="sr-only">{notes === 1 ? " note" : " notes"}</span>
      </span>
    )}
  </span>
);

const WorkflowCheckButton: React.FC<WorkflowCheckButtonProps> = ({
  problems,
  nodeLabels,
  onShowNode,
  onRecheck,
  isChecking,
  blocking = true,
  nodeGroups = {},
  focusGroup = null,
  notice = null,
}) => {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("kind");
  // The sections opened, by view and key.
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const containerRef = useRef<HTMLDivElement>(null);
  const errors = problems.filter((problem) => problem.level === "error").length;
  const warnings = problems.filter((problem) => problem.level === "warning").length;
  const notes = problems.length - errors - warnings;
  const grouped = problems.some((problem) => problem.nodeId && nodeGroups[problem.nodeId]);
  const sections = useMemo<CheckSection[] | null>(() => {
    if (problems.length <= FLAT_LIMIT) return null;
    return view === "group" && grouped ? byGroup(problems, (id) => nodeGroups[id] ?? null) : byKind(problems);
  }, [problems, view, grouped, nodeGroups]);
  const shownView: View = view === "group" && grouped ? "group" : "kind";

  // A group's count clicked: the check opens at that group's findings.
  useEffect(() => {
    if (!focusGroup) return;
    setOpen(true);
    setView("group");
    setOpened((current) => new Set([...current, `group:${focusGroup.group}`]));
  }, [focusGroup]);

  // Closes on Escape and on a click elsewhere.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as globalThis.Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  const noted = notes > 0 ? ` (${notes} note${notes > 1 ? "s" : ""})` : "";
  const summary =
    errors + warnings === 0
      ? `No problems found${noted}`
      : [
          errors > 0 &&
            `${errors} problem${errors > 1 ? "s" : ""}${blocking ? " to fix before running" : ""}`,
          warnings > 0 && `${warnings} warning${warnings > 1 ? "s" : ""}`,
        ]
          .filter(Boolean)
          .join(", ") + noted;

  const showNode = (nodeId: string) => {
    onShowNode(nodeId);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-label={`Workflow check: ${summary}${notice ? `. ${notice.label}` : ""}`}
        title={`Workflow check: ${summary}${notice ? `. ${notice.label}` : ""}`}
        className="flex items-center gap-1 rounded-md p-1.5 text-xs font-medium hover:bg-accent"
      >
        {errors > 0 ? (
          <XCircle className="h-4 w-4 text-red-500" aria-hidden />
        ) : warnings > 0 ? (
          <AlertTriangle className="h-4 w-4 text-yellow-500" aria-hidden />
        ) : (
          <CheckCircle2 className="h-4 w-4 text-nextflow-green" aria-hidden />
        )}
        {errors + warnings > 0 && <span>{errors + warnings}</span>}
        {notice && (
          <span className="ml-0.5 flex items-center text-amber-600" title={notice.label}>
            <PackagePlus className="h-4 w-4" aria-hidden />
          </span>
        )}
      </button>

      {open && (
        <section
          aria-label="Workflow check"
          className="absolute bottom-full right-0 mb-3 w-[min(26rem,calc(100vw-2rem))] rounded-lg border border-panel-border bg-background p-3 text-text shadow-xl"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Workflow check</h2>
            {onRecheck && (
            <button
              type="button"
              onClick={onRecheck}
              disabled={isChecking || demoUnavailable !== null}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-text-light hover:bg-accent disabled:opacity-50"
              title={demoUnavailable ?? "Ask the server again whether Docker and Nextflow are available"}
            >
              {isChecking ? (
                <Loader className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              )}
              Check again
            </button>
            )}
          </div>
          {notice && <div className="mb-2">{notice.content}</div>}
          {problems.length === 0 ? (
            <p className="text-sm text-text-light">
              Nothing to fix: the workflow is ready to run.
            </p>
          ) : (
            <>
              <p className="mb-2 text-xs text-text-light">
                {errors > 0 && blocking
                  ? "Fix the problems marked red to run the workflow; warnings don't stop it."
                  : errors > 0
                    ? "The problems marked red will likely make the run fail, but you can run anyway."
                    : warnings > 0
                      ? "The workflow can run; these may not be what you want."
                      : "Nothing to fix: the workflow is ready to run. Good to know:"}
              </p>
              {sections && (
                <fieldset className="mb-2 flex gap-1 border-0 p-0 text-xs">
                  <legend className="sr-only">List the findings</legend>
                  {(["kind", "group"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={shownView === option}
                      disabled={option === "group" && !grouped}
                      onClick={() => setView(option)}
                      title={option === "group" && !grouped ? "No finding is about a step in a group" : undefined}
                      className={`rounded-md px-2 py-0.5 ${shownView === option ? "bg-accent font-medium text-text" : "text-text-light hover:bg-accent/60"} disabled:opacity-50`}
                    >
                      {option === "kind" ? "By kind" : "By group"}
                    </button>
                  ))}
                </fieldset>
              )}
              <div className="max-h-[min(28rem,60vh)] overflow-y-auto">
                {sections ? (
                  <div className="space-y-1">
                    {sections.map((entry) => {
                      const key = `${shownView}:${entry.key}`;
                      return (
                        <details
                          key={key}
                          open={opened.has(key)}
                          onToggle={(event) => {
                            const isOpen = event.currentTarget.open;
                            setOpened((current) => {
                              if (current.has(key) === isOpen) return current;
                              const next = new Set(current);
                              if (isOpen) next.add(key);
                              else next.delete(key);
                              return next;
                            });
                          }}
                          data-section={key}
                          className="group/section rounded-md border border-panel-border"
                        >
                          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1.5 text-sm font-medium hover:bg-accent/50">
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 transition-transform group-open/section:rotate-90" aria-hidden />
                            <span className="min-w-0 truncate">{entry.title}</span>
                            <Counts errors={entry.errors} warnings={entry.warnings} notes={entry.notes} />
                          </summary>
                          {opened.has(key) && <ProblemList problems={entry.problems} nodeLabels={nodeLabels} onShow={showNode} />}
                        </details>
                      );
                    })}
                  </div>
                ) : (
                  <ProblemList problems={problems} nodeLabels={nodeLabels} onShow={showNode} />
                )}
              </div>
              <a
                href={howExplainedUrl(EXPLAINED.check)}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-block text-xs text-nextflow-green underline underline-offset-2"
              >
                How N-WAVE finds these problems
              </a>
            </>
          )}
        </section>
      )}
    </div>
  );
};

/** Findings, each with a button to its node. */
const ProblemList: React.FC<{
  problems: CheckProblem[];
  nodeLabels: Record<string, string>;
  onShow: (nodeId: string) => void;
}> = ({ problems, nodeLabels, onShow }) => (
  <ul className="space-y-1.5 p-1">
    {problems.map((problem) => (
      <li key={problem.id} className="flex items-start gap-2 rounded-md bg-accent/50 p-2 text-sm">
        {problem.level === "error" ? (
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" aria-label="Problem" />
        ) : problem.level === "warning" ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-yellow-500" aria-label="Warning" />
        ) : (
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-light" aria-label="Note" />
        )}
        <div className="min-w-0 flex-1">
          <p>{problem.message}</p>
          {problem.nodeId && nodeLabels[problem.nodeId] !== undefined && (
            <button
              type="button"
              onClick={() => onShow(problem.nodeId as string)}
              className="mt-1 text-xs text-nextflow-green underline underline-offset-2"
            >
              Show “{nodeLabels[problem.nodeId]}”
            </button>
          )}
        </div>
      </li>
    ))}
  </ul>
);

export default WorkflowCheckButton;
