// The workflow check's findings in sections (#321): by kind ("Inputs to
// connect", 12 of them), or by the group (subworkflow) their steps are in.
// A large workflow's findings then fit on one screen, each still a click away.

import { groupTitle } from "../../groups/groups";
import type { WorkflowProblem } from "./workflowCheck";

export interface CheckSection {
  key: string;
  title: string;
  problems: WorkflowProblem[];
  errors: number;
  warnings: number;
  notes: number;
}

/** Each kind's title, by the key its findings' ids start with (after the node's id for a node's). */
const KINDS: Record<string, string> = {
  input: "Inputs to connect",
  unconnected: "Not connected",
  nofile: "File Inputs without a file",
  lostfile: "Files to upload again",
  nfcore: "nf-core components to install",
  "branch-condition": "Branches without a condition",
  "branch-steps": "Branches without steps",
  samplesheet: "Samplesheets",
  param: "Parameters",
  "param-empty": "Parameters without a value",
  pipeline: "Pipeline launch",
  cycle: "Loops",
  "group-cycle": "Loops",
  placeholder: "Steps without an implementation",
  extra: "Several connections into one",
  arms: "Connections across a branch's arms",
  fit: "Connections that may not fit",
  imported: "Steps from an imported .nf file",
  inputfiles: "Input files",
  empty: "The workflow",
  nextflow: "Server",
  docker: "Server",
  cpus: "Server",
  memory: "Server",
  lint: "nextflow lint",
  bioflow: "BioFlow-Insight",
  import: "Import notes",
  code: "Connections made in code (dashed lines)",
};

/** A finding's kind: its key and title ("Other" for one the check doesn't name). */
export const kindOf = (problem: WorkflowProblem): { key: string; title: string } => {
  const own = problem.nodeId && problem.id.startsWith(`${problem.nodeId}:`) ? problem.id.slice(problem.nodeId.length + 1) : problem.id;
  // `samplesheet2`, `pipeline0`, `empty:x`, `lint:main.nf:3:1:…`: the kind is the name before the number or colon.
  const head = own.match(/^[a-z-]+?(?=\d*(?::|$))/)?.[0] ?? own;
  const key = head === "empty" && problem.nodeId ? "param-empty" : head;
  return { key, title: KINDS[key] ?? "Other" };
};

const section = (key: string, title: string, problems: WorkflowProblem[]): CheckSection => {
  const count = (level: WorkflowProblem["level"]) => problems.filter((problem) => problem.level === level).length;
  return { key, title, problems, errors: count("error"), warnings: count("warning"), notes: count("note") };
};

/** Sections in the order their first finding comes (errors come first), each in the list's order. */
const sectionsBy = (problems: WorkflowProblem[], keyOf: (problem: WorkflowProblem) => { key: string; title: string }): CheckSection[] => {
  const byKey = new Map<string, { title: string; problems: WorkflowProblem[] }>();
  for (const problem of problems) {
    const { key, title } = keyOf(problem);
    const entry = byKey.get(key) ?? { title, problems: [] };
    entry.problems.push(problem);
    byKey.set(key, entry);
  }
  return [...byKey].map(([key, entry]) => section(key, entry.title, entry.problems));
};

export const byKind = (problems: WorkflowProblem[]): CheckSection[] => sectionsBy(problems, kindOf);

/** The key of the section for findings outside every group. */
export const OUTSIDE_GROUPS = "";

/**
 * By the group each finding's step is in (`groupOfNode`); the rest, about
 * steps outside groups or the whole workflow, last.
 */
export const byGroup = (problems: WorkflowProblem[], groupOfNode: (id: string) => string | null): CheckSection[] => {
  const sections = sectionsBy(problems, (problem) => {
    const group = problem.nodeId ? groupOfNode(problem.nodeId) : null;
    return group ? { key: group, title: groupTitle(group) } : { key: OUTSIDE_GROUPS, title: "Not in a group" };
  });
  return [...sections.filter((entry) => entry.key !== OUTSIDE_GROUPS), ...sections.filter((entry) => entry.key === OUTSIDE_GROUPS)];
};
