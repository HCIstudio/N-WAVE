import api from "../api";

/** A file in a run's results directory. */
export interface RunResultFile {
  path: string;
  size: number;
}

/** Files in the results directory of a backend run. */
export const listRunResults = async (
  runId: string,
): Promise<RunResultFile[]> => {
  const response = await api.get<{ files: RunResultFile[] }>(
    `/execute/runs/${encodeURIComponent(runId)}/files`,
  );
  return response.data.files;
};

/** A file path in a URL, each part encoded ("report/a b.html" → "report/a%20b.html"). */
const pathInUrl = (path: string): string => path.split("/").map(encodeURIComponent).join("/");

/**
 * URL that serves one result file (reports open in a new tab). Path-style,
 * so a report's relative links (report_files/plot.png) reach its siblings.
 */
export const runResultUrl = (runId: string, path: string): string =>
  `${import.meta.env.VITE_API_BASE_URL || "/api"}/execute/runs/${encodeURIComponent(runId)}/results/${pathInUrl(path)}`;

/** A run the backend recorded. */
export interface RunSummary {
  id: string;
  workflowId?: string;
  workflowName?: string;
  status: "running" | "succeeded" | "failed" | "cancelled" | "unknown";
  startedAt: string;
  finishedAt?: string;
  /** Why it failed, in one line. */
  message?: string;
  /** Set when it resumed this earlier run. */
  resumedFrom?: string;
}

/** Recorded runs of a workflow (or, without one, of every workflow), newest first. */
export const listRuns = async (workflowId?: string, limit?: number): Promise<RunSummary[]> => {
  const response = await api.get<{ runs: RunSummary[] }>("/execute/runs", {
    params: { ...(workflowId ? { workflowId } : {}), ...(limit ? { limit } : {}) },
  });
  return response.data.runs;
};

/** Stop a running run, e.g. one whose page was reloaded while it ran. */
export const cancelRun = async (runId: string): Promise<void> => {
  await api.post("/execute/cancel", { executionId: runId });
};

/** What deleting a run takes: the runs recorded in its folder (it, and runs resumed there), and its size. */
export interface RunDeletion {
  runs: string[];
  bytes: number;
}

export const describeRunDeletion = async (runId: string): Promise<RunDeletion> => {
  const response = await api.get<RunDeletion>(`/execute/runs/${encodeURIComponent(runId)}/deletion`);
  return response.data;
};

/** Delete a run's folder on the server and take it out of the history. */
export const deleteRun = async (runId: string): Promise<RunDeletion> => {
  const response = await api.delete<RunDeletion>(`/execute/runs/${encodeURIComponent(runId)}`);
  return response.data;
};

/**
 * What a workflow's runs keep so a later run can resume: each step's work
 * folder and Nextflow's record of them.
 */
export interface WorkflowCache {
  bytes: number;
  /** Run folders holding some of it (0: nothing to resume). */
  folders: number;
}

export const getWorkflowCache = async (workflowId: string): Promise<WorkflowCache> => {
  const response = await api.get<WorkflowCache>("/execute/cache", { params: { workflowId } });
  return response.data;
};

/** Delete a workflow's cache: its next run runs every step. */
export const clearWorkflowCache = async (workflowId: string): Promise<WorkflowCache> => {
  const response = await api.delete<WorkflowCache>("/execute/cache", { params: { workflowId } });
  return response.data;
};

/** A run's full output. */
export const getRunLog = async (runId: string): Promise<string> => {
  const response = await api.get<string>(
    `/execute/runs/${encodeURIComponent(runId)}/log`,
    { responseType: "text", transformResponse: (data) => data },
  );
  return response.data;
};

/** What a run's log gained since `from` (a byte offset), for following it. */
export interface RunLogChunk {
  text: string;
  /** Where the next read goes on from. */
  end: number;
  /** The run still goes on. */
  live: boolean;
}

export const readRunLogFrom = async (runId: string, from: number): Promise<RunLogChunk> => {
  const response = await api.get<string>(
    `/execute/runs/${encodeURIComponent(runId)}/log`,
    { params: { from }, responseType: "text", transformResponse: (data) => data },
  );
  const headers = response.headers as Record<string, string | undefined>;
  const text = String(response.data ?? "");
  const end = Number(headers["x-log-end"]);
  return {
    text,
    end: Number.isFinite(end) ? end : from + new TextEncoder().encode(text).length,
    live: headers["x-run-live"] === "1",
  };
};

/** One Nextflow task of a run (from the backend's reading of its log). */
export interface RunTask {
  /** e.g. "b7/8cc335": the task's work directory. */
  hash: string;
  name: string;
  /** Process name without the tag, e.g. "ALIGN:SAMTOOLS_SORT". */
  process: string;
  /** "ignored": failed, but the process lets the run go on. */
  status: "running" | "succeeded" | "failed" | "ignored" | "cached";
  exitCode?: number;
}

/** What each task of a run is doing. */
export const listRunTasks = async (runId: string): Promise<RunTask[]> => {
  const response = await api.get<{ tasks: RunTask[] }>(
    `/execute/runs/${encodeURIComponent(runId)}/tasks`,
  );
  return response.data.tasks;
};

/** Files a task produced. */
export const listTaskFiles = async (
  runId: string,
  hash: string,
): Promise<RunResultFile[]> => {
  const response = await api.get<{ files: RunResultFile[] }>(
    `/execute/runs/${encodeURIComponent(runId)}/tasks/${hash}/files`,
  );
  return response.data.files;
};

/** URL that serves one file a task produced. */
export const taskFileUrl = (runId: string, hash: string, path: string): string =>
  `${import.meta.env.VITE_API_BASE_URL || "/api"}/execute/runs/${encodeURIComponent(runId)}/tasks/${hash}/output/${pathInUrl(path)}`;

/** The text of a file a task produced. */
export const getTaskFileText = async (
  runId: string,
  hash: string,
  path: string,
): Promise<string> => {
  const response = await api.get<string>(
    `/execute/runs/${encodeURIComponent(runId)}/tasks/${hash}/file`,
    { params: { path }, responseType: "text", transformResponse: (data) => data },
  );
  return response.data;
};

/** Nextflow's reports of a run: the execution report and timeline (HTML) and the trace. */
export type RunReportKind = "report" | "timeline" | "trace";

/** Which of Nextflow's reports a run has. */
export const listRunReports = async (
  runId: string,
): Promise<Record<RunReportKind, boolean>> => {
  const response = await api.get<Record<RunReportKind, boolean>>(
    `/execute/runs/${encodeURIComponent(runId)}/reports`,
  );
  return response.data;
};

/** Where one of a run's reports opens. */
export const runReportUrl = (runId: string, kind: RunReportKind): string =>
  `${import.meta.env.VITE_API_BASE_URL || "/api"}/execute/runs/${encodeURIComponent(runId)}/reports/${kind}`;

/** One task of a run's trace: its times (ms) and resource use (bytes). */
export interface TraceTask {
  hash: string;
  name: string;
  process: string;
  /** COMPLETED, CACHED, FAILED, ABORTED. */
  status: string;
  exit: number | null;
  attempt: number;
  submit: number | null;
  start: number | null;
  complete: number | null;
  duration: number | null;
  realtime: number | null;
  /** Percent of one CPU. */
  cpu: number | null;
  peakRss: number | null;
  /** What the task asked for. */
  cpus: number | null;
  memory: number | null;
  /**
   * Bytes read and written: `rchar`/`wchar` count every read and write (also
   * from and to the page cache), `readBytes`/`writeBytes` only what reached
   * the disk. Null (or missing) in traces from before v1.7.
   */
  rchar?: number | null;
  wchar?: number | null;
  readBytes?: number | null;
  writeBytes?: number | null;
}

/** The run's trace: each task's times and resource use. */
export const getRunTrace = async (runId: string): Promise<TraceTask[]> => {
  const response = await api.get<{ tasks: TraceTask[] }>(
    `/execute/runs/${encodeURIComponent(runId)}/trace`,
  );
  return response.data.tasks;
};

/** Whether the I/O monitor can run on this installation (Global Settings → I/O monitor). */
export interface IoMonitorStatus {
  available: boolean;
  reason?: string;
  image: string;
  imagePresent: boolean;
  /** Its image is being downloaded (once: when the monitor is switched on, or at its first run). */
  downloading?: boolean;
  /** The kernel and system Docker runs on. */
  kernel?: string;
  system?: string;
}

export const getIoMonitorStatus = async (): Promise<IoMonitorStatus> => {
  const response = await api.get<IoMonitorStatus>("/execute/io-monitor");
  return response.data;
};

/** What the I/O monitor did in a run. */
export interface RunMonitorSummary {
  status: "off" | "running" | "recorded" | "unavailable" | "failed";
  reason?: string;
  kernel?: string;
  startedAt?: string;
  stoppedAt?: string;
  accesses?: number;
  /** Files the run wrote, checked against their size; those short of it lost write events. */
  checkedFiles?: number;
  incompleteFiles?: number;
  missingBytes?: number;
  processes?: number;
  /** The files in the steps' work folders, and those the monitor saw no open of. */
  workFolders?: { files: number; missed: number; folders: WorkFolderCheck[] };
}

/** One task's work folder: its files, and those the I/O monitor saw no open of (missed). */
export interface WorkFolderCheck {
  /** In the work directory, e.g. "58/618e11d8bdd358338d6f9d4183ca2d". */
  folder: string;
  files: number;
  missed: number;
  /** The first few it missed, in the folder. */
  missedFiles: string[];
}

export const getRunMonitor = async (runId: string): Promise<RunMonitorSummary> => {
  const response = await api.get<RunMonitorSummary>(
    `/execute/runs/${encodeURIComponent(runId)}/monitor`,
  );
  return response.data;
};

/** What one task did with one file, as the I/O monitor recorded it. */
export interface TaskFile {
  /** Relative to the run's folder. */
  path: string;
  inode: number;
  bytesRead: number;
  bytesWritten: number;
  reads: number;
  writes: number;
  /** The highest offset reached: at least the file's size. */
  size: number;
  /** Seconds after the task's first recorded access. */
  firstAccess: number;
  lastAccess: number;
  firstRead: number | null;
  lastRead: number | null;
  firstWrite: number | null;
  lastWrite: number | null;
  deleted: boolean;
  /** Its reads and writes: [seconds since the task's first access, offset, bytes, "R" | "W"], at most 300. */
  samples: [number, number, number, "R" | "W"][];
}

/** A task with the file accesses linked to it. */
export interface LinkedTask {
  hash: string;
  name: string;
  process: string;
  cgroup: string;
  pids: number;
  /** Its first and last recorded access (epoch seconds). */
  start: number;
  end: number;
  files: TaskFile[];
}

/** The I/O monitor's records of a run, linked to its tasks. */
export type RunAccesses =
  | { status: "off" | "running" | "unavailable" | "failed"; reason?: string }
  | {
      status: "recorded";
      tasks: LinkedTask[];
      unlinked: { outsideTasks: number; unknownProcess: number; unknownFile: number; tasksWithoutStart: string[] };
      total: number;
      /** The check of the work folders, by task (runs recorded before it have none). */
      workFolders?: WorkFolderCheck[];
    };

export const getRunAccesses = async (runId: string): Promise<RunAccesses> => {
  const response = await api.get<RunAccesses>(`/execute/runs/${encodeURIComponent(runId)}/accesses`);
  return response.data;
};
