import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunSummary } from "../../../api/runs";

const runs: RunSummary[] = [
  {
    id: "bee_2",
    workflowId: "wf1",
    status: "failed",
    startedAt: "2026-10-15T10:00:00.000Z",
    finishedAt: "2026-10-15T10:01:05.000Z",
    message: "Process COUNT failed: exit status 127",
  },
  {
    id: "bee_1",
    workflowId: "wf1",
    status: "succeeded",
    resumedFrom: "bee_0",
    startedAt: "2026-10-15T09:00:00.000Z",
    finishedAt: "2026-10-15T09:00:30.000Z",
  },
];
const listRuns = vi.fn(async (_workflowId?: string, _limit?: number) => runs);
const getRunLog = vi.fn(
  async (id: string) =>
    `log of ${id}\nERROR ~ boom\nCommand error:\n  .command.sh: line 2: fastqc: command not found`,
);
const listRunResults = vi.fn(async (_id: string) => []);
const cancelRun = vi.fn(async (_id: string) => undefined);
const describeRunDeletion = vi.fn(async (_id: string) => ({ runs: ["bee_0", "bee_1"], bytes: 3 * 1024 * 1024 }));
const deleteRun = vi.fn(async (_id: string) => ({ runs: ["bee_0", "bee_1"], bytes: 3 * 1024 * 1024 }));
vi.mock("../../../api/runs", () => ({
  cancelRun: (id: string) => cancelRun(id),
  describeRunDeletion: (id: string) => describeRunDeletion(id),
  deleteRun: (id: string) => deleteRun(id),
  listRuns: (id?: string, limit?: number) => listRuns(id, limit),
  getRunLog: (id: string) => getRunLog(id),
  listRunResults: (id: string) => listRunResults(id),
  runResultUrl: (id: string, path: string) => `/api/${id}/${path}`,
  listRunReports: async () => ({ report: true, timeline: true, trace: false }),
  runReportUrl: (id: string, kind: string) => `/api/execute/runs/${id}/reports/${kind}`,
  getRunTrace: async () => [],
  getRunMonitor: async () => ({ status: "off" }),
  getRunAccesses: async () => ({ status: "off" }),
  listRunTasks: async () => [],
}));

const { default: RunHistory, RunLog } = await import("./RunHistory");
const { resetFeatures } = await import("../../../settings/useFeatures");

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => act(async () => {});

describe("RunHistory", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.clearAllMocks();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("lists the workflow's runs and shows a run's message and log", async () => {
    act(() => root.render(<RunHistory workflowId="wf1" />));
    await flush();
    expect(listRuns).toHaveBeenCalledWith("wf1", undefined);
    const buttons = container.querySelectorAll(
      '[aria-label="Earlier runs"] button',
    );
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toContain("failed");
    expect(buttons[0].textContent).toContain("1m 5s");
    expect(buttons[0].textContent).not.toContain("resumed");
    expect(buttons[1].textContent).toContain("resumed");

    act(() => (buttons[0] as HTMLButtonElement).click());
    await flush();
    expect(getRunLog).toHaveBeenCalledWith("bee_2");
    expect(container.textContent).toContain("exit status 127");
    const log = container.querySelector('[aria-label="Log of run bee_2"]');
    expect(log?.textContent).toContain("log of bee_2");
    expect(log?.querySelector(".text-red-300")?.textContent).toContain(
      "ERROR ~ boom",
    );
    // A recognised reason is explained above the log.
    expect(
      container.querySelector('[aria-label="Why the run failed"]')?.textContent,
    ).toContain("runs “fastqc”, which isn't installed");
  });

  it("shows a finished run on the canvas, and says when it is shown", async () => {
    const onShowRun = vi.fn();
    act(() => root.render(<RunHistory workflowId="wf1" onShowRun={onShowRun} shownRunId={null} />));
    await flush();
    const buttons = container.querySelectorAll('[aria-label="Earlier runs"] button');
    act(() => (buttons[1] as HTMLButtonElement).click());
    await flush();
    const show = [...container.querySelectorAll("button")].find((button) => button.textContent === "Show on canvas");
    expect(show).toBeTruthy();
    act(() => show?.click());
    expect(onShowRun).toHaveBeenCalledWith("bee_1");

    act(() => root.render(<RunHistory workflowId="wf1" onShowRun={onShowRun} shownRunId="bee_1" />));
    await flush();
    const shown = [...container.querySelectorAll("button")].find((button) => button.textContent === "Shown on the canvas");
    expect(shown?.hasAttribute("disabled")).toBe(true);
  });

  it("deletes a run after saying what goes, and lists the runs again", async () => {
    act(() => root.render(<RunHistory workflowId="wf1" />));
    await flush();
    act(() => (container.querySelectorAll('[aria-label="Earlier runs"] button')[1] as HTMLButtonElement).click());
    await flush();
    const button = (text: string) =>
      [...document.querySelectorAll("button")].find((element) => element.textContent === text) as HTMLButtonElement;
    act(() => button("Delete run").click());
    await flush();
    expect(describeRunDeletion).toHaveBeenCalledWith("bee_1");
    const dialog = document.querySelector("dialog");
    expect(dialog?.textContent).toContain("Delete this run?");
    expect(dialog?.textContent).toContain("(3.0 MB)");
    expect(dialog?.textContent).toContain("1 other run was recorded in the same folder");
    expect(deleteRun).not.toHaveBeenCalled();
    listRuns.mockResolvedValueOnce([runs[0]]);
    const confirm = [...(dialog?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Delete run") as HTMLButtonElement;
    act(() => confirm.click());
    await flush();
    expect(deleteRun).toHaveBeenCalledWith("bee_1");
    expect(container.querySelectorAll('[aria-label="Earlier runs"] button')).toHaveLength(1);
    expect(container.textContent).toContain("Pick a run");
  });

  it("says why a run couldn't be deleted, and keeps it", async () => {
    deleteRun.mockRejectedValueOnce(new Error("The run, or a run resumed in its folder, is still going. Stop it first."));
    act(() => root.render(<RunHistory workflowId="wf1" />));
    await flush();
    act(() => (container.querySelectorAll('[aria-label="Earlier runs"] button')[0] as HTMLButtonElement).click());
    await flush();
    const button = (text: string, scope: ParentNode = document) =>
      [...scope.querySelectorAll("button")].find((element) => element.textContent === text) as HTMLButtonElement;
    act(() => button("Delete run").click());
    await flush();
    act(() => button("Delete run", document.querySelector("dialog") as ParentNode).click());
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("still going");
    expect(container.querySelectorAll('[aria-label="Earlier runs"] button')).toHaveLength(2);
  });

  it("has no Delete run while the run goes on", async () => {
    listRuns.mockResolvedValueOnce([{ ...runs[0], status: "running" }]);
    act(() => root.render(<RunHistory workflowId="wf1" />));
    await flush();
    act(() => (container.querySelector('[aria-label="Earlier runs"] button') as HTMLButtonElement).click());
    await flush();
    expect(container.textContent).toContain("Stop run");
    expect(container.textContent).not.toContain("Delete run");
  });

  it("has no Show on canvas without a canvas (the home page's list)", async () => {
    act(() => root.render(<RunHistory workflowId="wf1" />));
    await flush();
    act(() => (container.querySelectorAll('[aria-label="Earlier runs"] button')[1] as HTMLButtonElement).click());
    await flush();
    expect(container.textContent).not.toContain("Show on canvas");
  });

  it("shows the line an explanation went by in the run's log", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    act(() => root.render(<RunHistory workflowId="wf1" />));
    await flush();
    act(() => (container.querySelector('[aria-label="Earlier runs"] button') as HTMLButtonElement).click());
    await flush();
    const card = container.querySelector('[aria-label="Why the run failed"]');
    expect(card?.textContent).toContain("Cause");
    expect(card?.querySelector('[aria-label="Evidence from the log"]')?.textContent).toContain(
      ".command.sh: line 2: fastqc: command not found",
    );
    const show = card?.querySelector('[aria-label="Show line 4 in the log"]') as HTMLButtonElement;
    act(() => show.click());
    const marked = container.querySelector('[aria-label="Log of run bee_2"] [aria-current="true"]');
    expect(marked?.textContent).toContain("fastqc: command not found");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("stops a run that goes on without this page", async () => {
    const running: RunSummary = {
      id: "bee_3",
      workflowId: "wf1",
      status: "running",
      startedAt: "2026-10-15T11:00:00.000Z",
    };
    listRuns.mockResolvedValueOnce([running, ...runs]);
    act(() => root.render(<RunHistory workflowId="wf1" />));
    await flush();
    const first = container.querySelector(
      '[aria-label="Earlier runs"] button',
    ) as HTMLButtonElement;
    act(() => first.click());
    await flush();
    expect(container.textContent).toContain("still going on the server");
    const stop = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Stop run",
    ) as HTMLButtonElement;
    await act(async () => stop.click());
    expect(cancelRun).toHaveBeenCalledWith("bee_3");
    // The list is loaded again to show how the run ended.
    expect(listRuns).toHaveBeenCalledTimes(2);
  });

  it("asks to save a workflow that has no id", async () => {
    act(() => root.render(<RunHistory workflowId={null} />));
    await flush();
    expect(listRuns).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Save the workflow");
  });

  it("says when there are no runs", async () => {
    listRuns.mockResolvedValueOnce([]);
    act(() => root.render(<RunHistory workflowId="wf1" />));
    await flush();
    expect(container.textContent).toContain("hasn't been run");
  });

  it("RunLog copies the whole log", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    act(() => root.render(<RunLog text={"line 1\nERROR ~ boom"} />));
    const button = container.querySelector(
      '[aria-label="Copy run log"]',
    ) as HTMLButtonElement;
    await act(async () => button.click());
    expect(writeText).toHaveBeenCalledWith("line 1\nERROR ~ boom");
    expect(button.textContent).toContain("Copied");
  });

  it("RunLog shows a placeholder until there is output", () => {
    act(() => root.render(<RunLog text="" />));
    expect(container.textContent).toContain("No output yet");
  });
  it("lists every workflow's runs by workflow name, with a link to the workflow", async () => {
    listRuns.mockResolvedValueOnce(
      runs.map((run) => ({ ...run, workflowName: "RNA-seq" })),
    );
    act(() =>
      root.render(
        <MemoryRouter>
          <RunHistory workflowId={null} everyWorkflow />
        </MemoryRouter>,
      ),
    );
    await flush();
    expect(listRuns).toHaveBeenCalledWith(undefined, 100);
    const buttons = container.querySelectorAll('[aria-label="Earlier runs"] button');
    expect(buttons[0].textContent).toContain("RNA-seq");
    act(() => (buttons[0] as HTMLButtonElement).click());
    await flush();
    const link = Array.from(container.querySelectorAll("a")).find((a) => a.textContent === "Open RNA-seq");
    expect(link?.getAttribute("href")).toBe("/workflow/wf1");
  });

  it("shows a run without explanation, reports or performance while those are switched off", async () => {
    resetFeatures({ failureExplanations: false, performance: false });
    try {
      act(() => root.render(<RunHistory workflowId="wf1" />));
      await flush();
      const first = container.querySelector('[aria-label="Earlier runs"] button') as HTMLButtonElement;
      act(() => first.click());
      await flush();
      expect(container.querySelector('[aria-label="Log of run bee_2"]')?.textContent).toContain("log of bee_2");
      expect(container.querySelector('[aria-label="Why the run failed"]')).toBeNull();
      expect(container.textContent).not.toContain("Execution report");
      expect(container.textContent).not.toContain("Time, memory and bytes per step");
    } finally {
      resetFeatures();
    }
  });

  it("links a finished run's execution report and timeline", async () => {
    act(() => root.render(<RunHistory workflowId="wf1" />));
    await flush();
    act(() => (container.querySelector('[aria-label="Earlier runs"] button') as HTMLButtonElement).click());
    await flush();
    expect(container.textContent).toContain("Execution report");
    expect(container.textContent).toContain("Time, memory and bytes per step");
  });
});
