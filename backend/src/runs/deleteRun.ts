// Deleting a recorded run: its folder (script, inputs, results, Nextflow's
// cache) and its place in the history. A resumed run shares the folder of
// the run it resumed, so all runs recorded in that folder go together.

import fs from "node:fs";
import path from "node:path";
import { getNwaveDataRoot } from "../execution/nfcoreModules";
import { findRunsInFolderOf, forgetRuns } from "./runIndex";
import { isClearingWorkflowCache, sizeOf } from "./workflowCache";

export class RunNotFoundError extends Error {}
export class RunInUseError extends Error {}

export interface RunDeletion {
  /** The runs that go: the run, and the runs recorded in the same folder. */
  runs: string[];
  /** Bytes the folder takes up (0 when it is gone already). */
  bytes: number;
}

/** Folders whose runs are being deleted, so no run resumes in one. */
const deleting = new Set<string>();

/** Whether a run's folder is being deleted. */
export const isDeletingRunDir = (dir: string): boolean => deleting.has(path.resolve(dir));

const isInside = (parent: string, child: string): boolean => {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

/**
 * Whether `dir` is a run's folder N-WAVE may delete: one it made (with its
 * workflow/ and nextflow/ folders), and not a folder that holds N-WAVE's own
 * data or the server's working directory.
 */
export const isDeletableRunDir = (dir: string): boolean => {
  const resolved = path.resolve(dir);
  if (resolved === path.parse(resolved).root) return false;
  if (isInside(resolved, getNwaveDataRoot()) || isInside(resolved, process.cwd())) return false;
  return ["workflow", "nextflow"].every((part) => {
    try {
      return fs.statSync(path.join(resolved, part)).isDirectory();
    } catch {
      return false;
    }
  });
};

/** What deleting a run takes: which runs, and how many bytes. */
export const describeRunDeletion = async (id: string): Promise<RunDeletion> => {
  const found = findRunsInFolderOf(id);
  if (!found) throw new RunNotFoundError("Run not found");
  return {
    runs: found.runs.map((run) => run.id),
    bytes: fs.existsSync(found.dir) ? await sizeOf(found.dir) : 0,
  };
};

/**
 * Deletes the run's folder and takes it, and the other runs recorded in the
 * folder, out of the history. Refused (RunInUseError) while one of them
 * goes on or its workflow's cache is being cleared.
 */
export const deleteRun = async (id: string, isLive: (id: string) => boolean): Promise<RunDeletion> => {
  const found = findRunsInFolderOf(id);
  if (!found) throw new RunNotFoundError("Run not found");
  const dir = path.resolve(found.dir);
  if (found.runs.some((run) => isLive(run.id))) {
    throw new RunInUseError("The run, or a run resumed in its folder, is still going. Stop it first.");
  }
  if (found.runs.some((run) => run.workflowId && isClearingWorkflowCache(run.workflowId))) {
    throw new RunInUseError("The workflow's cache is being cleared. Try again when that is done.");
  }
  if (deleting.has(dir)) throw new RunInUseError("The run is being deleted already.");
  const exists = fs.existsSync(dir);
  if (exists && !isDeletableRunDir(dir)) {
    throw new Error(`N-WAVE doesn't delete ${dir}: it isn't a run folder N-WAVE made.`);
  }
  deleting.add(dir);
  try {
    const bytes = exists ? await sizeOf(dir) : 0;
    if (exists) await fs.promises.rm(dir, { recursive: true, force: true });
    forgetRuns(found.runs.map((run) => run.id));
    return { runs: found.runs.map((run) => run.id), bytes };
  } finally {
    deleting.delete(dir);
  }
};
