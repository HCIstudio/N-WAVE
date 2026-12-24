// How close an exported project is to the project it was imported from:
// which of the project's own workflows it keeps, with the same takes and
// emits, and how much of the code in each workflow's `main:` is the same,
// statement by statement (comments and whitespace left out).

import {
  blockBody,
  readIncludeItem,
  splitWorkflowStatements,
  topLevelItems,
  withoutComments,
  workflowSections,
} from "../../src/workflows/import/nextflowSource";

/** A project's files by path (text files only matter here). */
export type ProjectTexts = Record<string, string>;

/** nf-core's own components: shared code the comparison leaves out. */
export const isNfCoreComponentPath = (path: string): boolean => /^(modules|subworkflows)\/nf-core\//.test(path);

/** The project's own Nextflow files: every .nf file but nf-core components. */
export const ownScripts = (files: ProjectTexts): string[] =>
  Object.keys(files)
    .filter((path) => path.endsWith(".nf") && !isNfCoreComponentPath(path))
    .sort();

export interface WorkflowShape {
  /** Empty for the entry workflow. */
  name: string;
  file: string;
  takes: string[];
  emits: string[];
  /** The statements of `main:`, normalized (comments and whitespace left out). */
  statements: string[];
  /** The workflow's whole text, normalized. */
  text: string;
}

/** Code without comments, with runs of whitespace as one space. */
export const normalizeCode = (code: string): string => withoutComments(code).replace(/\s+/g, " ").trim();

/** `name` of `name`, `ch_x = …` or `ch_x // comment`: the declared name of a take or emit line. */
const declaredName = (line: string): string | null => line.match(/^\s*([A-Za-z_]\w*)/)?.[1] ?? null;

const lines = (section: string): string[] =>
  withoutComments(section)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/** The workflows of a project's own files, by name ("" for an entry workflow, per file). */
export const workflowsOf = (files: ProjectTexts): WorkflowShape[] => {
  const shapes: WorkflowShape[] = [];
  for (const file of ownScripts(files)) {
    for (const item of topLevelItems(files[file])) {
      if (item.kind !== "workflow") continue;
      const body = blockBody(item.text);
      const sections = workflowSections(body);
      shapes.push({
        name: item.name,
        file,
        takes: lines(sections.take).map(declaredName).filter((name): name is string => name !== null),
        emits: lines(sections.emit).map(declaredName).filter((name): name is string => name !== null),
        statements: splitWorkflowStatements(sections.main).map((statement) => normalizeCode(statement.text)).filter(Boolean),
        text: normalizeCode(item.text),
      });
    }
  }
  return shapes;
};

/** The longest common subsequence of two lists, by equality. */
export const commonLength = (left: string[], right: string[]): number => {
  if (left.length === 0 || right.length === 0) return 0;
  let previous = new Array<number>(right.length + 1).fill(0);
  for (const item of left) {
    const current = new Array<number>(right.length + 1).fill(0);
    for (let index = 0; index < right.length; index += 1) {
      current[index + 1] = item === right[index] ? previous[index] + 1 : Math.max(previous[index + 1], current[index]);
    }
    previous = current;
  }
  return previous[right.length];
};

/** How alike two lists of statements are: 1 the same, 0 nothing in common (2·common / both). */
export const similarity = (left: string[], right: string[]): number => {
  if (left.length === 0 && right.length === 0) return 1;
  return (2 * commonLength(left, right)) / (left.length + right.length);
};

export interface WorkflowComparison {
  name: string;
  file: string;
  /** The export has a workflow of this name. */
  kept: boolean;
  /** In the same file as the original's. */
  sameFile: boolean;
  sameTakes: boolean;
  sameEmits: boolean;
  /** Statement similarity of `main:` (0 when not kept). */
  similarity: number;
}

/** The entry workflow: the one without a name in the main script. */
const entryOf = (shapes: WorkflowShape[], main: string): WorkflowShape | undefined =>
  shapes.find((shape) => shape.name === "" && shape.file === main) ?? shapes.find((shape) => shape.name === "");

/** Compare every workflow of the original with the export's workflow of its name. */
export const compareWorkflows = (
  original: ProjectTexts,
  exported: ProjectTexts,
  mains: { original: string; exported: string },
): WorkflowComparison[] => {
  const before = workflowsOf(original);
  const after = workflowsOf(exported);
  const byName = new Map<string, WorkflowShape[]>();
  for (const shape of after) if (shape.name) byName.set(shape.name, [...(byName.get(shape.name) ?? []), shape]);
  const results: WorkflowComparison[] = [];
  // Only the workflows the main script reaches: a library's unused workflows aren't imported.
  const reached = reachedWorkflowNames(original, mains.original);
  for (const shape of before) {
    if (shape.name === "" && shape.file !== mains.original) continue;
    if (shape.name !== "" && !reached.has(shape.name)) continue;
    const candidates = shape.name === "" ? [entryOf(after, mains.exported)].filter((item): item is WorkflowShape => Boolean(item)) : (byName.get(shape.name) ?? []);
    const match = candidates.find((candidate) => candidate.file === shape.file) ?? candidates[0];
    results.push({
      name: shape.name || "(entry)",
      file: shape.file,
      kept: Boolean(match),
      sameFile: match?.file === shape.file,
      sameTakes: Boolean(match) && JSON.stringify(match?.takes) === JSON.stringify(shape.takes),
      sameEmits: Boolean(match) && JSON.stringify(match?.emits) === JSON.stringify(shape.emits),
      similarity: match ? similarity(shape.statements, match.statements) : 0,
    });
  }
  return results;
};

/** The named workflows a main script reaches through its includes and calls (any file). */
export const reachedWorkflowNames = (files: ProjectTexts, main: string): Set<string> => {
  const reached = new Set<string>();
  const seenFiles = new Set<string>();
  const visit = (file: string) => {
    if (seenFiles.has(file) || files[file] === undefined) return;
    seenFiles.add(file);
    const folder = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
    for (const item of topLevelItems(files[file])) {
      if (item.kind === "workflow" && item.name) reached.add(item.name);
      if (item.kind !== "include") continue;
      for (const include of readIncludeItem(item.text)) {
        if (!include.path.startsWith(".")) continue;
        const parts = folder ? folder.split("/") : [];
        for (const part of include.path.split("/")) {
          if (part === "..") parts.pop();
          else if (part !== "." && part !== "") parts.push(part);
        }
        const target = parts.join("/");
        for (const candidate of [target, `${target}.nf`, `${target}/main.nf`]) {
          if (files[candidate] !== undefined && !isNfCoreComponentPath(candidate)) visit(candidate);
        }
      }
    }
  };
  visit(main);
  return reached;
};

/** Two projects' files that differ: added, removed or changed paths. */
export const differingFiles = (
  left: Record<string, string | Uint8Array>,
  right: Record<string, string | Uint8Array>,
  /** What of a file's text is compared (all of it by default). */
  compared: (path: string, text: string) => string = (_path, text) => text,
): string[] => {
  const asText = (path: string, content: string | Uint8Array | undefined) =>
    content === undefined ? undefined : compared(path, typeof content === "string" ? content : new TextDecoder().decode(content));
  const paths = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...paths].filter((path) => asText(path, left[path]) !== asText(path, right[path])).sort();
};

/** The median of some numbers (0 for none). */
export const median = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * Nextflow stopped because it couldn't read a config file from the web (nf-core's pipelines include
 * theirs from GitHub). Says nothing about the workflow, so it is worth another try.
 */
export const isConfigDownloadFailure = (output: string): boolean => /Cannot read config file include: https?:\/\//.test(output);
