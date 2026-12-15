// What the I/O monitor recorded in a run and couldn't link to a task: the
// backend links each access to its task (monitor/linkAccesses.ts).

import type { RunAccesses } from "../api/runs";

/** "1,964 accesses: 1,240 linked to steps; 298 by Nextflow and Docker, …" */
export const describeUnlinked = (accesses: RunAccesses): string | null => {
  if (accesses.status !== "recorded") return null;
  const { outsideTasks, unknownProcess, unknownFile, tasksWithoutStart } = accesses.unlinked;
  const unlinked = outsideTasks + unknownProcess + unknownFile;
  const parts = [
    outsideTasks ? `${outsideTasks} by processes outside the steps' containers (Nextflow, Docker)` : null,
    unknownProcess ? `${unknownProcess} by processes started before the monitor` : null,
    unknownFile ? `${unknownFile} to files whose opening the monitor didn't record` : null,
  ].filter(Boolean);
  const linked = accesses.total - unlinked;
  const steps = tasksWithoutStart.length
    ? ` ${tasksWithoutStart.length} task${tasksWithoutStart.length === 1 ? "" : "s"} couldn't be linked (without a container of ${tasksWithoutStart.length === 1 ? "its" : "their"} own, or the monitor missed ${tasksWithoutStart.length === 1 ? "its" : "their"} files): ${tasksWithoutStart.join(", ")}.`
    : "";
  return `${linked} of ${accesses.total} recorded accesses are linked to steps${parts.length ? `; not linked: ${parts.join(", ")}` : ""}.${steps}`;
};
