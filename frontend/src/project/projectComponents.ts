// A project's own copies of nf-core modules and subworkflows: the versions it
// pins (modules.json), with its patches in place, as nf-core writes them. Runs
// and the export use them, not N-WAVE's catalog, unless a node takes the
// catalog's because the project's copy has other inputs or outputs.

import type { Node } from "@xyflow/react";
import { maskSource, workflowSections } from "../workflows/import/nextflowSource";

/** The folders of a project's nf-core components: each folder under modules/nf-core or subworkflows/nf-core with a main.nf. */
export const componentDirs = (paths: Iterable<string>): Set<string> => {
  const dirs = new Set<string>();
  for (const path of paths) {
    const match = path.match(/^((?:modules|subworkflows)\/nf-core\/.+)\/main\.nf$/);
    if (match && !/\/tests(\/|$)/.test(match[1])) dirs.add(match[1]);
  }
  return dirs;
};

/** The component folder a file is in (the deepest one), or null. */
export const componentDirOf = (path: string, dirs: Set<string>): string | null => {
  let found: string | null = null;
  for (const dir of dirs) if (path.startsWith(`${dir}/`) && (!found || dir.length > found.length)) found = dir;
  return found;
};

/** The component folders whose catalog version nodes use (the project's copy doesn't fit them). */
export const catalogComponentsOf = (nodes: Array<Pick<Node, "data">>): string[] => [
  ...new Set(
    nodes.flatMap((node) => {
      const dirs = (node.data as Record<string, unknown>).nfcoreCatalogDirs;
      return Array.isArray(dirs) ? dirs.filter((dir): dir is string => typeof dir === "string") : [];
    }),
  ),
];

/** A process's inputs (how many declarations) and the names of its outputs (`emit:`). */
export const processInterface = (text: string): { inputs: number; emits: string[] } | null => {
  const masked = maskSource(text);
  const open = masked.search(/\bprocess\s+\w+\s*\{/);
  if (open < 0) return null;
  let section = "";
  let inputs = 0;
  const emits: string[] = [];
  const maskedLines = masked.slice(open).split("\n");
  for (let index = 1; index < maskedLines.length; index += 1) {
    const line = maskedLines[index].trim();
    const label = line.match(/^(input|output|when|script|shell|exec|stub|topic)\s*:\s*$/)?.[1];
    if (label) {
      section = label;
      continue;
    }
    if (!line || line.startsWith("//")) continue;
    // A declaration over several lines (`tuple val(meta), path(bam),` then `path(bai)`) is one.
    const continues = /,\s*$/.test(maskedLines[index - 1] ?? "");
    if (section === "input" && !continues && /^(tuple|val|path|file|env|stdin|each)\b/.test(line)) inputs += 1;
    if (section === "output") for (const emit of line.matchAll(/\bemit:\s*(\w+)/g)) emits.push(emit[1]);
    if (/^(script|shell|exec)\s*:/.test(line)) break;
  }
  return { inputs, emits };
};

/** A workflow's takes and the names it emits. */
export const workflowInterface = (text: string): { takes: string[]; emits: string[] } | null => {
  const masked = maskSource(text);
  const match = masked.match(/\bworkflow\s+\w+\s*\{/);
  if (!match || match.index === undefined) return null;
  const start = match.index + match[0].length;
  let depth = 1;
  let end = start;
  for (; end < masked.length && depth > 0; end += 1) {
    if (masked[end] === "{") depth += 1;
    else if (masked[end] === "}") depth -= 1;
  }
  const sections = workflowSections(text.slice(start, end - 1));
  const names = (section: string, pattern: RegExp) =>
    section
      .split("\n")
      .map((line) => line.replace(/\/\/.*$/, "").trim())
      .filter(Boolean)
      .map((line) => line.match(pattern)?.[1])
      .filter((name): name is string => Boolean(name));
  return { takes: names(sections.take, /^([A-Za-z_]\w*)/), emits: names(sections.emit, /^([A-Za-z_]\w*)/) };
};
