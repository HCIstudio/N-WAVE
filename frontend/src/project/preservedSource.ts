// Writing an imported project back as written (#403–#405). An import keeps the
// project's own Nextflow files and the canvas as it was imported. A run or an
// export generates the script for the canvas as imported and for the canvas as
// it is now, with the same generator: a workflow whose code is the same in both
// was not edited, and is written as the project wrote it, in its own file. Only
// the workflows that were edited are written from the canvas, in place of the
// original ones, in the files they came from.
//
// A workflow written from the canvas has the interface the canvas gives it. A
// workflow kept as written that it calls, or that calls it, needs the same
// takes and emits; where they differ, that one is written from the canvas too.

import type { Edge, Node } from "@xyflow/react";
import type { NodeData } from "../components/nodes/BaseNode";
import { GENERATED_HEADER } from "../generators/core/generateNextflowScript";
import { withoutGroup } from "../groups/groups";
import { LAYOUT_PREFIX } from "../generators/core/layoutComment";
import {
  blockBody,
  maskSource,
  includesOfItem,
  readIncludeItem,
  splitWorkflowStatements,
  type TopLevelItem,
  topLevelItems,
  withoutComments,
  workflowSections,
} from "../workflows/import/nextflowSource";
import { directoryOf, normalizePath, relativePath } from "../workflows/import/projectPaths";
import { callAt, inlinedCall, renamedNames } from "./inlineWorkflow";
import { patchWorkflow } from "./patchWorkflow";
import { statementsOf } from "./projectConfig";

/** Where an import keeps what it needs to write the project back (a project file, not shown). */
export const IMPORTED_SOURCE_PATH = ".nwave/imported-source.json";

/** Project files N-WAVE keeps for itself: not shown, not in runs, not exported. */
export const isInternalProjectFile = (path: string): boolean => path.startsWith(".nwave/");

export interface ImportedSource {
  version: 1;
  /** The main script's path among the files. */
  main: string;
  /** The project's own Nextflow and config files, as written (.nf, .config), by path. */
  files: Record<string, string>;
  /** Each group's workflow: the file it is written in and its name there. */
  groups: Record<string, { file: string; name: string; call?: string }>;
  /** The canvas as imported. */
  canvas: { nodes: Node<NodeData>[]; edges: Edge[] };
}

export interface PreservedProject {
  /** The main script's path. */
  main: string;
  /**
   * The main script, with N-WAVE's config block (as the generated script has it) and the
   * canvas's layout and notes after it.
   */
  script: string;
  /** The project's other own Nextflow files: as written, or with edited workflows in place. */
  files: Record<string, string>;
  /** The workflows written from the canvas ("" for the entry workflow); none when nothing was edited. */
  rewritten: string[];
  /** The workflows the edit was made in as written (only what changed in them differs). */
  patched: string[];
  /** Why each rewritten workflow couldn't be kept as written. */
  why: Record<string, string>;
  /** The config N-WAVE's script holds for the canvas as imported and as it is now. */
  config: { imported: string; current: string };
}

/** Whether a project can be run and exported as written: its main script at the top, with an entry workflow. */
export const canKeepAsWritten = (main: string, text: string): boolean =>
  !main.includes("/") && topLevelItems(text).some((item) => item.kind === "workflow" && !item.name);

/** Generates the script for a canvas (the workflow's name, outdir and naming as for the run or export). */
export type GenerateScript = (nodes: Node<NodeData>[], edges: Edge[]) => string;

// ---------------------------------------------------------------- reading code

const CONFIG_BLOCK = /\/\*\s*N-WAVE_NEXTFLOW_CONFIG\s*([\s\S]*?)\*\//g;
const NOTE_BLOCK = /\/\* Note: [\s\S]*?\*\//g;

/** A generated script apart: its code, its config block's text, and its layout line and notes. */
const splitGenerated = (script: string): { code: string; config: string; tail: string[] } => {
  const config: string[] = [];
  let code = script.replace(CONFIG_BLOCK, (_match, block: string) => {
    config.push(block.replace(/\*\\\//g, "*/").trim());
    return "";
  });
  const tail: string[] = [];
  code = code.replace(NOTE_BLOCK, (note) => {
    tail.push(note);
    return "";
  });
  code = code
    .split("\n")
    .filter((line) => {
      if (line.startsWith(LAYOUT_PREFIX)) {
        tail.push(line);
        return false;
      }
      return line !== GENERATED_HEADER;
    })
    .join("\n");
  // The first line names the workflow.
  code = code.replace(/^\s*\/\/[^\n]*\n/, "");
  return { code, config: config.filter(Boolean).join("\n\n"), tail };
};

/** A script without N-WAVE's config block, layout line and notes. */
export const withoutNwaveParts = (text: string): string =>
  text
    .replace(CONFIG_BLOCK, "")
    .replace(NOTE_BLOCK, "")
    .split("\n")
    .filter((line) => !line.startsWith(LAYOUT_PREFIX))
    .join("\n")
    .replace(/^\s*\n/, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\s+$/, "");

/** Code without comments, runs of whitespace as one space: what two versions are compared by. */
const normalized = (code: string): string => withoutComments(code).replace(/\s+/g, " ").trim();

/** Names code calls: `FOO(…)`, `ch | FOO`, `FOO.out` (not after a dot, not in strings). */
const calledNames = (code: string): Set<string> => {
  const masked = maskSource(code);
  const names = new Set<string>();
  for (const match of masked.matchAll(/(?<![.\w$])([A-Za-z_]\w*)\s*(?:\(|\.\s*out\b)|\|\s*([A-Za-z_]\w*)/g)) names.add(match[1] ?? match[2]);
  return names;
};

interface Interface {
  takes: string[];
  emits: string[];
}

/** A workflow's takes (in order) and emits (by name). */
const interfaceOf = (item: TopLevelItem): Interface => {
  const sections = workflowSections(blockBody(item.text));
  const takes = withoutComments(sections.take)
    .split("\n")
    .map((line) => line.trim().match(/^([A-Za-z_]\w*)/)?.[1])
    .filter((name): name is string => Boolean(name));
  const emits = splitWorkflowStatements(sections.emit)
    .map((statement) => withoutComments(statement.text).trim().match(/^([A-Za-z_]\w*)/)?.[1])
    .filter((name): name is string => Boolean(name));
  return { takes, emits };
};

const sameInterface = (left: Interface, right: Interface): boolean =>
  left.takes.join(",") === right.takes.join(",") && [...left.emits].sort().join(",") === [...right.emits].sort().join(",");

/** A workflow's text with another name: `workflow NAME {`. */
const renamedWorkflow = (text: string, name: string): string =>
  text.replace(/^workflow(?:\s+[A-Za-z_]\w*)?(\s*\{)/, name ? `workflow ${name}$1` : "workflow$1");

const stem = (path: string): string => path.replace(/\.nf$/, "");

/** An include of `name` (as `alias`) from `target` (a project file, or a path as written) in `file`. */
const includeLine = (file: string, name: string, alias: string, target: { file: string } | { path: string }): string => {
  const from = "file" in target ? relativePath(directoryOf(file), stem(target.file)) : target.path;
  return `include { ${name === alias ? name : `${name} as ${alias}`} } from '${from}'`;
};

/** A file's text with `lines` added after its last include (or at its top, after the comments). */
const withIncludes = (text: string, lines: string[]): string => {
  if (lines.length === 0) return text;
  const items = topLevelItems(text);
  const last = items.filter((item) => item.kind === "include").at(-1);
  const at = last ? last.end : (items[0]?.start ?? 0);
  const before = text.slice(0, at);
  const after = text.slice(at);
  return last ? `${before}\n${lines.join("\n")}${after}` : `${before}${lines.join("\n")}\n\n${after}`;
};

/** A file's text with one item's code replaced (its comments before it stay). */
const replaceItem = (text: string, item: TopLevelItem, code: string): string => {
  const at = text.indexOf(item.text, item.start);
  return at === -1 ? text : text.slice(0, at) + code + text.slice(at + item.text.length);
};

/** The names a file defines (processes, workflows, functions) and those its includes bring in. */
const namesIn = (text: string): Set<string> => {
  const names = new Set<string>();
  for (const item of topLevelItems(text)) {
    if (includesOfItem(item).length > 0) for (const include of includesOfItem(item)) names.add(include.alias);
    else if ((item.kind === "process" || item.kind === "workflow" || item.kind === "function") && item.name) names.add(item.name);
  }
  return names;
};

const lowerSnake = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "step";

/**
 * A workflow's text with the takes that only have another name now called as before. N-WAVE names a
 * take after the step that feeds it (`ch_faidx_fai`), so a workflow fed by another step gets new
 * names, though nothing in it changed. A new take is an old one where the code reads both in the
 * same places: the same lines, but for these names.
 */
const takesAsNamed = (was: TopLevelItem, is: TopLevelItem): string => {
  const [before, now] = [interfaceOf(was).takes, interfaceOf(is).takes];
  const gone = new Set(before.filter((take) => !now.includes(take)));
  const added = new Set(now.filter((take) => !before.includes(take)));
  if (gone.size === 0 || added.size === 0) return is.text;
  /** Where each name is read: the lines, the names in question left out, and which of them it is there. */
  const readsOf = (item: TopLevelItem, names: Set<string>): Map<string, string> => {
    const body = blockBody(item.text);
    const { take } = workflowSections(body);
    const reads = new Map<string, string[]>([...names].map((name) => [name, []]));
    for (const line of withoutComments(body.replace(take, "")).split("\n")) {
      const found: string[] = [];
      const text = line.trim().replace(/(?<![\w.])[A-Za-z_]\w*/g, (name) => (names.has(name) ? `<${found.push(name)}>` : name));
      for (const [index, name] of found.entries()) reads.get(name)?.push(`${index}:${text}`);
    }
    return new Map([...reads].map(([name, lines]) => [name, lines.sort().join("\n")]));
  };
  const earlier = [...readsOf(was, gone)];
  const later = [...readsOf(is, added)];
  const taken = namesRead(is.text);
  const renames = new Map<string, string>();
  for (const [name, reads] of later) {
    const same = earlier.filter(([, other]) => other === reads);
    // One old take for one new one, whose name nothing else in the workflow has now.
    if (reads !== "" && same.length === 1 && later.filter(([, other]) => other === reads).length === 1 && !taken.has(same[0][0])) renames.set(name, same[0][0]);
  }
  return renamedNames(is.text, renames);
};

/**
 * The generated code with each workflow's takes and emits as they were before the edit, where the
 * edit only renamed, reordered or dropped some: N-WAVE names takes after the steps that feed them,
 * writes them in the order the steps first use them and only what is still connected, while the code as written keeps its own. A dropped take is passed
 * what it was passed before (or nothing, `channel.empty()`, when that is gone too); a dropped emit
 * emits nothing.
 */
const takesInOrder = (code: string, beforeCode: string, itemsBefore: TopLevelItem[]): { code: string; droppedEmits: Map<string, string[]> } => {
  let result = code;
  const droppedEmits = new Map<string, string[]>();
  const calls = (text: string, name: string, count: number) => {
    const masked = maskSource(text);
    const found: Array<{ open: number; close: number; args: string[] }> = [];
    for (const match of masked.matchAll(new RegExp(`(?<![\\w.])${name}\\s*\\(`, "g"))) {
      const call = callAt(text, masked, match.index ?? 0);
      if (call && call.args.length === count) found.push(call);
    }
    return found;
  };
  for (const was of itemsBefore) {
    if (was.kind !== "workflow" || !was.name) continue;
    const written = topLevelItems(result).find((item) => item.kind === "workflow" && item.name === was.name);
    if (!written) continue;
    const named = takesAsNamed(was, written);
    if (named !== written.text) result = result.replace(written.text, () => named);
    const is = { ...written, text: named };
    const before = interfaceOf(was);
    const now = interfaceOf(is);
    if (before.takes.join(",") === now.takes.join(",") && now.emits.every((emit) => before.emits.includes(emit)) && now.emits.length === before.emits.length) continue;
    if (new Set(before.takes).size !== before.takes.length || !now.takes.every((take) => before.takes.includes(take)) || !now.emits.every((emit) => before.emits.includes(emit))) continue;
    // The take section, and the emits dropped.
    const takeLines = new RegExp(`(\\n[ \\t]*take:[ \\t]*\\n)((?:[ \\t]*\\w+[ \\t]*\\n){${now.takes.length}})`);
    const takes = before.takes.map((take) => `    ${take}`).join("\n");
    let text = is.text;
    if (before.takes.join(",") !== now.takes.join(",")) {
      text = now.takes.length === 0 ? text.replace(/(\{[ \t]*\n)/, `$1    take:\n${takes}\n\n`) : text.replace(takeLines, (_match, head: string) => `${head}${takes}\n`);
      if (text === is.text) continue;
    }
    const dropped = before.emits.filter((emit) => !now.emits.includes(emit));
    if (dropped.length > 0) {
      droppedEmits.set(was.name, dropped);
      const lines = dropped.map((emit) => `    ${emit} = channel.empty()`).join("\n");
      text = /\n[ \t]*emit:[ \t]*\n/.test(maskSource(text)) ? text.replace(/\n\}\s*$/, `\n${lines}\n}`) : text.replace(/\n\}\s*$/, `\n\n    emit:\n${lines}\n}`);
    }
    result = result.replace(is.text, () => text);
    if (before.takes.join(",") === now.takes.join(",")) continue;
    // Its calls: each passes what it passed before.
    const earlier = calls(beforeCode, was.name, before.takes.length);
    const stillThere = new Set(maskSource(withoutComments(result)).match(/[A-Za-z_]\w*/g) ?? []);
    const stillCalled = new Set([...maskSource(withoutComments(result)).matchAll(/(?<![\w.])([A-Z][A-Z0-9_]*)\s*\(/g)].map((match) => match[1]));
    const passable = (arg: string) =>
      (maskSource(arg).match(/(?<![\w.])[A-Za-z_]\w*/g) ?? []).every((name) => stillThere.has(name)) &&
      [...maskSource(arg).matchAll(/(?<![\w.])([A-Z][A-Z0-9_]*)\s*\.\s*out\b/g)].every((match) => stillCalled.has(match[1]));
    const found = calls(result, was.name, now.takes.length);
    if (found.length !== earlier.length) continue;
    for (let index = found.length - 1; index >= 0; index -= 1) {
      const call = found[index];
      const args = before.takes.map((take, position) => {
        const at = now.takes.indexOf(take);
        if (at !== -1) return call.args[at];
        const arg = earlier[index].args[position];
        return passable(arg) ? arg : "channel.empty()";
      });
      result = `${result.slice(0, call.open + 1)}${args.join(", ")}${result.slice(call.close)}`;
    }
  }
  return { code: result, droppedEmits };
};

// ---------------------------------------------------------------- writing back

/**
 * The project as written, with what was edited on the canvas written from it; null when the
 * imported source can't be used (its main script is in a folder, or it has no entry workflow).
 */
export const preserveSource = (imported: ImportedSource, nodes: Node<NodeData>[], edges: Edge[], generate: GenerateScript): PreservedProject | null => {
  const main = imported.main;
  const mainText = imported.files[main];
  if (mainText === undefined || !canKeepAsWritten(main, mainText)) return null;

  const before = splitGenerated(generate(imported.canvas.nodes, imported.canvas.edges));
  const now = splitGenerated(generate(nodes, edges));
  const config = { imported: before.config, current: now.config };
  // The script as written without what N-WAVE writes into it (when it came from an N-WAVE export):
  // its layout line and notes are the canvas's now, its config block what the canvas changed (a
  // run adds it to the project's own config, which N-WAVE's settings for its steps would override).
  // After the code, so a `#!` line stays first.
  const changedSettings = changedConfig(before.config, now.config);
  const nwaveParts = [changedSettings ? `/* N-WAVE_NEXTFLOW_CONFIG\n${changedSettings.replace(/\*\//g, "*\\/")}\n*/` : "", ...now.tail].filter(Boolean);
  const scriptFrom = (text: string) => `${withoutNwaveParts(text)}\n${nwaveParts.length > 0 ? `\n${nwaveParts.join("\n\n")}\n` : ""}`;
  const ownFiles = Object.fromEntries(Object.entries(imported.files).filter(([path]) => path.endsWith(".nf")));
  const others = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([path]) => path !== main));

  // Nothing edited: the project as it was.
  if (normalized(before.code) === normalized(now.code)) {
    return { main, script: scriptFrom(mainText), files: others(ownFiles), rewritten: [], patched: [], why: {}, config };
  }

  const itemsBefore = topLevelItems(before.code);
  const { code: nowCode, droppedEmits } = takesInOrder(now.code, before.code, itemsBefore);
  const itemsNow = topLevelItems(nowCode);
  const workflowsBefore = new Map(itemsBefore.filter((item) => item.kind === "workflow").map((item) => [item.name, item]));
  const workflowsNow = new Map(itemsNow.filter((item) => item.kind === "workflow").map((item) => [item.name, item]));

  // A group renamed on the canvas: its workflow as written, included by the new name.
  const renamedFrom = new Map<string, string>();
  for (const [name, item] of workflowsNow) {
    if (workflowsBefore.has(name)) continue;
    for (const [old, was] of workflowsBefore) {
      if (workflowsNow.has(old) || [...renamedFrom.values()].includes(old)) continue;
      // N-WAVE may name a group's channels after it too (`ch_bam_align_umi`).
      const byName = normalized(renamedWorkflow(was.text, name));
      const throughout = normalized(was.text).split(old).join(name).split(lowerSnake(old)).join(lowerSnake(name));
      if (byName !== normalized(item.text) && throughout !== normalized(item.text)) continue;
      renamedFrom.set(name, old);
      workflowsBefore.set(name, item);
      break;
    }
  }

  /** Where a generated workflow was written in the project ("" is the entry workflow, in the main script). */
  const originOf = (generated: string): { file: string; name: string; call?: string } | undefined => {
    const name = renamedFrom.get(generated) ?? generated;
    return name === "" ? { file: main, name: "" } : (imported.groups[name] ?? imported.groups[name.replace(/(?:_WF)+$/, "")]);
  };
  const originalItem = (origin: { file: string; name: string } | undefined): TopLevelItem | undefined => {
    const text = origin ? ownFiles[origin.file] : undefined;
    return text === undefined ? undefined : topLevelItems(text).find((item) => item.kind === "workflow" && item.name === origin?.name);
  };
  const originKey = (name: string) => {
    const origin = originOf(name);
    return origin ? `${origin.file}#${origin.name}` : null;
  };
  /** Groups that share their workflow with another (a subworkflow called twice). */
  const shared = (name: string): boolean => {
    const key = originKey(name);
    return key !== null && [...workflowsNow.keys()].some((other) => other !== name && originKey(other) === key);
  };

  const callees = new Map([...workflowsNow].map(([name, item]) => [name, [...calledNames(blockBody(item.text))].filter((called) => workflowsNow.has(called) && called !== name)]));
  const callers = new Map<string, string[]>();
  for (const [name, called] of callees) for (const callee of called) callers.set(callee, [...(callers.get(callee) ?? []), name]);

  const unchanged = (name: string): boolean => {
    const was = workflowsBefore.get(name);
    const is = workflowsNow.get(name);
    // A workflow the project has from elsewhere (an nf-core subworkflow): its include stays as written.
    const origin = originOf(name);
    const fromElsewhere = !origin || ownFiles[origin.file] === undefined;
    return Boolean(was && is && (fromElsewhere || originalItem(origin)) && normalized(was.text) === normalized(is.text));
  };
  /** Whether the workflow, written from the canvas, fits where the code as written calls it, and the other way round. */
  const fits = (name: string): boolean => {
    const original = originalItem(originOf(name));
    const is = workflowsNow.get(name);
    if (!original || !is || shared(name)) return false;
    // The code as written calls it by the name it was called (the group's name).
    if (name !== "" && imported.groups[name] === undefined) return false;
    return sameInterface(interfaceOf(original), interfaceOf(is));
  };

  /**
   * Groups ungrouped on the canvas (their steps still on it): the workflow that called the group,
   * as written with the group's code in place of its call (inlineWorkflow.ts), is patched against
   * the canvas as imported without that group.
   */
  const ungrouped = new Map<string, { original: string; was: TopLevelItem; group: string; aliases: Map<string, string> }>();
  const groupsNow = new Set(nodes.flatMap((node) => [node.data.group, ...((node.data.groupParents as string[] | undefined) ?? [])]).filter((group): group is string => typeof group === "string"));
  for (const group of workflowsBefore.keys()) {
    if (group === "" || workflowsNow.has(group) || groupsNow.has(group) || [...renamedFrom.values()].includes(group)) continue;
    const steps = new Set(
      imported.canvas.nodes.filter((node) => node.data.group === group || ((node.data.groupParents as string[] | undefined) ?? []).includes(group)).map((node) => node.id),
    );
    if (!nodes.some((node) => steps.has(node.id))) continue;
    const callers_ = [...workflowsBefore].filter(([name, item]) => name !== group && calledNames(blockBody(item.text)).has(group)).map(([name]) => name);
    const caller = callers_[0];
    if (callers_.length !== 1 || !workflowsNow.has(caller)) continue;
    const origin = originOf(group);
    const callerOriginal = originalItem(originOf(caller));
    const groupOriginal = originalItem(origin);
    if (!origin || !callerOriginal || !groupOriginal) continue;
    // By the name the caller calls it as written.
    const aliases = new Map<string, string>();
    const original = [origin.call, group, origin.name]
      .filter((name): name is string => Boolean(name))
      .reduce<string | null>((found, name) => found ?? inlinedCall(callerOriginal.text, groupOriginal.text, name, aliases), null);
    if (original === null) continue;
    const without = splitGenerated(generate(withoutGroup(imported.canvas.nodes, group), imported.canvas.edges));
    const was = topLevelItems(takesInOrder(without.code, before.code, itemsBefore).code).find((item) => item.kind === "workflow" && item.name === caller);
    if (was) ungrouped.set(caller, { original, was, group, aliases });
  }

  /**
   * Edited workflows written as a change of the code as written (patchWorkflow.ts): where the edit
   * leaves the workflow's takes and emits as they were, the original keeps them and its callers.
   */
  const patched = new Map<string, string>();
  const why: Record<string, string> = {};
  // A shared workflow's copies on the canvas (`QC_2`, a second call of QC): called by the name the code calls it.
  const copyNames = [...workflowsBefore.keys()]
    .map((copy) => [copy, originOf(copy)?.call] as const)
    .filter((pair): pair is readonly [string, string] => pair[1] !== undefined && pair[1] !== pair[0] && !renamedFrom.has(pair[0]));
  /** Code with the copies' names as called (in the edited code, of the copies still on the canvas: a renamed one keeps its new name). */
  const asCalled = (text: string, edited = false): string =>
    copyNames.filter(([copy]) => !edited || workflowsNow.has(copy)).reduce((code, [copy, call]) => code.replace(new RegExp(`(?<![\\w.$])${copy}(?![\\w$])`, "g"), call), text);
  for (const [name, is] of workflowsNow) {
    const inlined = ungrouped.get(name);
    const was = inlined?.was ?? workflowsBefore.get(name);
    const original = originalItem(originOf(name));
    if (unchanged(name)) continue;
    if (!was || !original || (name !== "" && originOf(name) === undefined)) {
      why[name] = "new on the canvas";
      continue;
    }
    const before = interfaceOf(was);
    const after = interfaceOf(is);
    if (before.takes.join(",") !== after.takes.join(",") || !sameInterface(before, after)) {
      why[name] = "its takes or emits changed";
      continue;
    }
    // A step the code calls twice (in two arms, say) is a second node on the canvas, `ALIGN_2`: called `ALIGN` as written.
    const writtenText = inlined?.original ?? original.text;
    const writtenCalls = calledNames(blockBody(writtenText));
    const writtenNames = namesIn(writtenText);
    const asWritten = (text: string): string =>
      [...calledNames(blockBody(text))]
        .map((called) => [called, /^(.+)_\d+$/.exec(called)?.[1]] as const)
        .filter((pair): pair is readonly [string, string] => pair[1] !== undefined && !writtenCalls.has(pair[0]) && !writtenNames.has(pair[0]) && writtenCalls.has(pair[1]))
        .reduce((code, [copy, call]) => code.replace(new RegExp(`(?<![\\w.$])${copy}(?![\\w$])`, "g"), call), text);
    const code = patchWorkflow(writtenText, asWritten(asCalled(was.text)), asWritten(asCalled(is.text, true)), droppedEmits);
    if (code !== null) patched.set(name, code);
    else why[name] = "the edit couldn't be placed in its code as written";
  }

  // A shared workflow edited in one of its calls: the edited copy goes into a file of its own, and
  // the include of that call points there. Not where the caller's file calls another copy by the same name.
  const copies = new Map<string, { file: string; call: string; caller: string }>();
  /** A file of its own for a copy: not the shared workflow's (the first copy has its name), nor another's. */
  const copyFile = (name: string): string => {
    const taken = new Set([...Object.keys(ownFiles), ...[...copies.values()].map((copy) => copy.file)]);
    const base = `subworkflows/local/${lowerSnake(name)}`;
    for (let index = 1; ; index += 1) {
      const file = `${base}${index === 1 ? "" : `_${index}`}/main.nf`;
      if (!taken.has(file) && ![...taken].some((other) => other.startsWith(`${base}${index === 1 ? "" : `_${index}`}/`))) return file;
    }
  };
  // Where the caller is itself a copy of a shared workflow its file calls again (a subworkflow in a
  // shared subworkflow), the caller gets a copy too, as written, up to a caller of its own.
  for (let grew = true; grew; ) {
    grew = false;
    for (const name of [...patched.keys()]) {
      if (!shared(name) || copies.has(name)) continue;
      const origin = originOf(name);
      const caller = callers.get(name)?.[0];
      const callerOrigin = caller === undefined ? undefined : originOf(caller);
      const call = origin?.call;
      const callerCopied = caller !== undefined && copies.has(caller);
      // Another copy the caller's file calls by the same name (an alias of its own, like `QC as QC_RAW`, is apart).
      const clash =
        !callerCopied &&
        [...workflowsNow.keys()].some(
          (other) => other !== name && originKey(other) === originKey(name) && originOf(other)?.call === call && originOf(callers.get(other)?.[0] ?? "\0")?.file === callerOrigin?.file,
        );
      const callerItem = originalItem(callerOrigin);
      if (clash && caller !== undefined && shared(caller) && !patched.has(caller) && callerItem && (callers.get(name)?.length ?? 0) === 1) {
        patched.set(caller, callerItem.text);
        grew = true;
        continue;
      }
      if (clash && caller !== undefined && patched.has(caller) && shared(caller) && !why[caller]) continue;
      if (!origin || !call || !callerOrigin || clash || (callers.get(name)?.length ?? 0) !== 1) {
        patched.delete(name);
        why[name] = "it is shared, and its copy can't be included apart";
        continue;
      }
      copies.set(name, { file: copyFile(name), call, caller: caller as string });
      grew = true;
    }
  }
  // A copy whose caller's copy couldn't be made, or an edit left waiting on one: not apart either.
  for (let dropped = true; dropped; ) {
    dropped = false;
    for (const name of [...patched.keys()]) {
      if (!shared(name) || (copies.has(name) && !(shared(copies.get(name)?.caller ?? "") && !copies.has(copies.get(name)?.caller ?? "")))) continue;
      patched.delete(name);
      copies.delete(name);
      why[name] = "it is shared, and its copy can't be included apart";
      dropped = true;
    }
  }

  const kept = new Set([...workflowsNow.keys()].filter((name) => unchanged(name) || patched.has(name)));
  for (let changed = true; changed; ) {
    changed = false;
    for (const name of [...kept]) {
      // A workflow new on the canvas (steps grouped) is written as it is: its caller's patch calls it so.
      const isNew = (callee: string) => why[callee] === "new on the canvas" && !workflowsBefore.has(callee);
      const misfit =
        (callees.get(name) ?? []).some((callee) => !kept.has(callee) && !fits(callee) && !isNew(callee)) || (callers.get(name) ?? []).some((caller) => !kept.has(caller) && !fits(name));
      if (misfit) {
        kept.delete(name);
        why[name] ??= "a workflow it calls, or one that calls it, was rewritten";
        changed = true;
      }
    }
  }

  const files = { ...ownFiles };
  const rewritten = [...workflowsNow.keys()].filter((name) => !kept.has(name));
  const changed = [...patched.keys()].filter((name) => kept.has(name));
  /** Where each generated workflow is defined now, and by what name. */
  const placed = new Map<string, { file: string; name: string }>();
  for (const name of kept) {
    const copy = copies.get(name);
    const origin = originOf(name);
    if (copy) placed.set(name, { file: copy.file, name: copy.call });
    else if (origin) placed.set(name, origin);
  }
  for (const name of rewritten) {
    const origin = originOf(name);
    const inPlace = origin && originalItem(origin) && !shared(name);
    placed.set(name, inPlace ? origin : { file: `subworkflows/local/${lowerSnake(name)}/main.nf`, name });
  }

  // A new workflow whose steps are defined in the file that calls it (a script in one file): written
  // there. In a file of its own it would include them from the file that includes it, which Nextflow refuses.
  for (let moved = true; moved; ) {
    moved = false;
    for (const name of rewritten) {
      const at = placed.get(name);
      const callerFile = placed.get((callers.get(name) ?? [])[0] ?? "\0")?.file;
      if (!at || !callerFile || at.file === callerFile || at.file in ownFiles || !(callerFile in ownFiles)) continue;
      const called = calledNames(blockBody((workflowsNow.get(name) as TopLevelItem).text));
      const definedThere = topLevelItems(ownFiles[callerFile]).some((item) => item.kind === "process" && item.name !== undefined && called.has(item.name));
      const placedThere = [...called].some((callee) => callee !== name && placed.get(callee)?.file === callerFile);
      if (!definedThere && !placedThere) continue;
      placed.set(name, { file: callerFile, name });
      moved = true;
    }
  }

  // Processes and functions of the generated script: where they are in the project.
  const definitionsNow = new Map(itemsNow.filter((item) => (item.kind === "process" || item.kind === "function") && item.name).map((item) => [item.name, item]));
  const definitionsBefore = new Map(itemsBefore.filter((item) => (item.kind === "process" || item.kind === "function") && item.name).map((item) => [item.name, item]));
  const includesNow = new Map<string, { name: string; path: string }>();
  for (const item of itemsNow) if (item.kind === "include") for (const include of readIncludeItem(item.text)) includesNow.set(include.alias, include);
  const definedIn = new Map<string, { file: string; name: string; item: TopLevelItem }>();
  for (const [path, text] of Object.entries(files)) {
    for (const item of topLevelItems(text)) {
      if ((item.kind === "process" || item.kind === "function") && item.name && !definedIn.has(item.name)) definedIn.set(item.name, { file: path, name: item.name, item });
    }
  }
  const changedDefinition = (name: string): boolean => {
    const was = definitionsBefore.get(name);
    const is = definitionsNow.get(name);
    return Boolean(is && (!was || normalized(was.text) !== normalized(is.text)));
  };
  /** A definition the project has under another name (a process called twice: `FASTQC_2`). */
  const copyOf = (name: string): { file: string; name: string } | null => {
    const item = definitionsNow.get(name);
    if (!item) return null;
    for (const at of definedIn.values()) {
      const renamed = item.text.replace(new RegExp(`^(process\\s+|def\\s+(?:[A-Za-z_][\\w<>,]*\\s+)?)${name}\\b`), `$1${at.name}`);
      if (at.name !== name && normalized(renamed) === normalized(at.item.text)) return { file: at.file, name: at.name };
    }
    return null;
  };
  /** What each written file calls that it may not have yet. */
  const needs = new Map<string, Set<string>>();
  const need = (file: string, names: Iterable<string>) => needs.set(file, new Set([...(needs.get(file) ?? []), ...names]));
  // An edited process or function goes in place of the original; a new process into a file of its
  // own, a new function into each file that calls it (the main script, where none does).
  const added = new Map<string, string>();
  const newFunctions = new Set<string>();
  const addProcess = (name: string, item: TopLevelItem): string => {
    const file = `modules/local/${lowerSnake(name)}/main.nf`;
    files[file] = `${item.text}\n`;
    added.set(name, file);
    need(file, calledNames(item.text));
    return file;
  };
  const addDefinition = (name: string, item: TopLevelItem) => {
    if (item.kind === "process") addProcess(name, item);
    else newFunctions.add(name);
  };
  for (const [name, item] of definitionsNow) {
    if (!changedDefinition(name)) continue;
    const at = definedIn.get(name);
    if (at) {
      if (definitionsBefore.has(name)) {
        files[at.file] = replaceItem(files[at.file], at.item, item.text);
        need(at.file, calledNames(item.text));
      }
      continue;
    }
    if (copyOf(name)) continue;
    addDefinition(name, item);
  }
  /** Where the project's files include a name from: one module, whichever file includes it. */
  const includedIn = (called: string): { name: string; target: { file: string } | { path: string } } | null => {
    const found = new Map<string, { name: string; target: { file: string } | { path: string } }>();
    for (const [path, text] of Object.entries(ownFiles)) {
      for (const item of topLevelItems(text)) {
        if (item.kind !== "include") continue;
        for (const include of readIncludeItem(item.text)) {
          if (include.alias !== called) continue;
          const target = include.path.startsWith(".") ? { file: normalizePath(`${directoryOf(path)}/${include.path}`) } : { path: include.path };
          found.set(`${include.name} ${"file" in target ? target.file : target.path}`, { name: include.name, target });
        }
      }
    }
    return found.size === 1 ? [...found.values()][0] : null;
  };
  /** Where a name the code calls is defined: a file of the project, or an include as the script has it. */
  const locate = (called: string): { name: string; target: { file: string } | { path: string } } | null => {
    const workflow = placed.get(called);
    if (workflow) return { name: workflow.name || called, target: { file: workflow.file } };
    const own = definedIn.get(called);
    if (own) return { name: own.name, target: { file: own.file } };
    const fresh = added.get(called);
    if (fresh) return { name: called, target: { file: fresh } };
    const copy = copyOf(called);
    if (copy) return { name: copy.name, target: { file: copy.file } };
    const include = includesNow.get(called);
    if (include) return { name: include.name, target: include.path.startsWith(".") ? { file: normalizePath(include.path) } : { path: include.path } };
    // One the project's files include (a module of nf-core): from where they include it, when that is one place.
    const written = includedIn(called);
    if (written) return written;
    // One the generated script defines (a helper of its own) that the project's code didn't need until now.
    const definition = definitionsNow.get(called);
    if (definition?.kind === "process") return { name: called, target: { file: addProcess(called, definition) } };
    return null;
  };
  const resolveTarget = (target: { file: string } | { path: string }): { file: string } | { path: string } => {
    if (!("file" in target)) return target;
    const base = target.file;
    const file = [base, `${base}.nf`, `${base}/main.nf`].find((candidate) => candidate in files || [...placed.values()].some((at) => at.file === candidate));
    return { file: file ?? base };
  };
  /** Whether a file includes another, itself or through the files it includes. */
  const includesFile = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from) || !(from in files)) return false;
    seen.add(from);
    return topLevelItems(files[from])
      .flatMap((item) => includesOfItem(item))
      .filter((include) => include.path.startsWith("."))
      .some((include) => {
        const target = resolveTarget({ file: normalizePath(`${directoryOf(from)}/${include.path}`) });
        return "file" in target && includesFile(target.file, to, seen);
      });
  };
  /** A function `file` calls that is written into it: a new one, or one it can't include (its file includes this one). */
  const functionFor = (called: string, file: string): string | null => {
    const own = definedIn.get(called);
    if (own?.item.kind === "function") return includesFile(own.file, file) ? own.item.text : null;
    const item = own ? undefined : definitionsNow.get(called);
    return item?.kind === "function" && !includesNow.has(called) ? item.text : null;
  };

  // The edited workflows, in place.
  for (const name of changed) {
    const at = placed.get(name);
    if (!at) continue;
    const copy = copies.get(name);
    const origin = originOf(name);
    if (copy && origin) {
      const code = renamedWorkflow(patched.get(name) as string, copy.call);
      files[copy.file] = `${withIncludes(code, includesOf(ownFiles[origin.file], origin.file, copy.file))}\n`;
      need(copy.file, calledNames(code));
      continue;
    }
    const item = topLevelItems(files[at.file]).find((candidate) => candidate.kind === "workflow" && candidate.name === at.name);
    const code = patched.get(name) as string;
    if (!item) continue;
    files[at.file] = replaceItem(files[at.file], item, code);
    need(at.file, calledNames(code));
  }
  // Each copy's caller includes it from its file (the caller's own copy, where it has one).
  for (const name of changed) {
    const copy = copies.get(name);
    const callerAt = copy && placed.get(copy.caller);
    if (copy && callerAt && callerAt.file in files) files[callerAt.file] = redirectedInclude(files[callerAt.file], callerAt.file, copy.call, copy.file);
  }
  // A group's code in its caller: what it calls, included as the group's file included it.
  for (const [caller, { group, aliases }] of ungrouped) {
    const at = placed.get(caller);
    const origin = originOf(group);
    const groupItem = originalItem(origin);
    if (!changed.includes(caller) || !at || !origin || !groupItem || !(at.file in files)) continue;
    const called = calledNames(blockBody(groupItem.text));
    const known = namesIn(files[at.file]);
    const groupFile = ownFiles[origin.file];
    const groupIncludes = includesOf(groupFile, origin.file, at.file);
    const lines = groupIncludes.filter((line) => {
      const [include] = readIncludeItem(line);
      return include !== undefined && called.has(include.alias) && !known.has(include.alias);
    });
    // A step the caller calls too, called by an alias in the group's code: included by that alias.
    for (const [alias, step] of aliases) {
      if (known.has(alias)) continue;
      const include = groupIncludes.flatMap((line) => readIncludeItem(line)).find((candidate) => candidate.alias === step);
      if (include) lines.push(`include { ${include.name} as ${alias} } from '${include.path}'`);
      else if (topLevelItems(groupFile).some((item) => item.kind === "process" && item.name === step)) lines.push(includeLine(at.file, step, alias, { file: origin.file }));
    }
    for (const item of topLevelItems(groupFile)) {
      if ((item.kind === "process" || item.kind === "function" || item.kind === "workflow") && item.name && item.name !== origin.name && called.has(item.name) && !known.has(item.name)) {
        lines.push(includeLine(at.file, item.name, item.name, { file: origin.file }));
      }
      // Includes in a block of the file (`if (params.platform == 'illumina') { include { A as B } … }`): the block, as written.
      if (item.kind !== "include" && !item.name && includedAliases(item.text).some((alias) => called.has(alias) && !known.has(alias))) {
        lines.push(withIncludePathsFrom(item.text, origin.file, at.file));
      }
    }
    files[at.file] = withIncludes(files[at.file], lines);
    // The script code of the group's file that sets what its code reads (`def variant_caller = …`), before the caller's workflows.
    const setUp = scriptCodeFor(groupFile, blockBody(groupItem.text)).filter((code) => !files[at.file].includes(code));
    if (setUp.length > 0) files[at.file] = withDefinition(files[at.file], setUp.join("\n"));
  }
  for (const name of rewritten) {
    const at = placed.get(name) as { file: string; name: string };
    const code = renamedWorkflow((workflowsNow.get(name) as TopLevelItem).text, at.name);
    const original = at.file in files ? originalItem({ file: at.file, name: at.name }) : undefined;
    if (original && at.file in files) files[at.file] = replaceItem(files[at.file], topLevelItems(files[at.file]).find((item) => item.kind === "workflow" && item.name === at.name) ?? original, code);
    else files[at.file] = `${files[at.file] ? `${files[at.file].replace(/\s+$/, "")}\n\n` : ""}${code}\n`;
    need(at.file, calledNames(code));
  }
  // What they call: included where it isn't defined or included already.
  // (A process added on the way needs what it calls too: `needs` grows while it is read.)
  for (const [file, called] of needs) {
    const known = namesIn(files[file]);
    const lines: string[] = [];
    const toWrite: string[] = [];
    for (const name of called) {
      if (known.has(name)) continue;
      const code = functionFor(name, file);
      if (code !== null) {
        known.add(name);
        toWrite.push(code);
        newFunctions.delete(name);
        // What the function calls in turn (a Set read while it grows).
        for (const other of calledNames(code)) called.add(other);
        continue;
      }
      const found = locate(name);
      if (!found) continue;
      const target = resolveTarget(found.target);
      if ("file" in target && target.file === file) continue;
      // A process of a file that includes this one: a copy of it in a file of its own.
      const own = definedIn.get(name);
      if ("file" in target && own?.item.kind === "process" && target.file === own.file && includesFile(own.file, file)) target.file = addProcess(name, { ...own.item, text: definitionsNow.get(name)?.text ?? own.item.text });
      const line = includeLine(file, found.name, name, target);
      known.add(name);
      // A renamed group: its include, where the old name's was (when nothing calls that any more).
      const old = renamedFrom.get(name);
      const item = old && !calledNames(files[file]).has(old) ? topLevelItems(files[file]).find((candidate) => candidate.kind === "include" && readIncludeItem(candidate.text).length === 1 && readIncludeItem(candidate.text)[0].alias === old) : undefined;
      // Its path as written.
      if (item && readIncludeItem(item.text)[0].name === found.name) files[file] = replaceItem(files[file], item, item.text.replace(/\{[^}]*\}/, `{ ${found.name} as ${name} }`));
      else if (item) files[file] = replaceItem(files[file], item, line);
      else lines.push(line);
    }
    files[file] = withIncludes(files[file], lines);
    if (toWrite.length > 0) files[file] = withFunctions(files[file], toWrite);
    // The include of a renamed group's old name, or of a group ungrouped, where nothing calls it any more.
    for (const old of [...renamedFrom.values(), ...[...ungrouped.values()].map((entry) => entry.group)]) {
      if (calledNames(files[file]).has(old)) continue;
      const item = topLevelItems(files[file]).find((candidate) => candidate.kind === "include" && readIncludeItem(candidate.text).some((include) => include.alias === old));
      if (!item) continue;
      const rest = readIncludeItem(item.text).filter((include) => include.alias !== old);
      const restLine = rest.length === 0 ? "" : `include { ${rest.map((include) => (include.name === include.alias ? include.name : `${include.name} as ${include.alias}`)).join("; ")} } from '${rest[0].path}'`;
      const text = files[file];
      const at = text.indexOf(item.text, item.start);
      if (at === -1) continue;
      files[file] = restLine ? replaceItem(text, item, restLine) : text.slice(0, at) + text.slice(at + item.text.length).replace(/^[ \t]*\n/, "");
    }
  }

  // Code of the script that is new (a parameter, an input's channel): in the main script.
  const keyOf = (item: TopLevelItem) => `${item.kind}:${normalized(item.text)}`;
  const codeBefore = new Set(itemsBefore.filter((item) => item.kind === "params" || item.kind === "other" || item.kind === "enable").map(keyOf));
  const newCode = itemsNow.filter((item) => (item.kind === "params" || item.kind === "other" || item.kind === "enable") && !codeBefore.has(keyOf(item)));
  // A `params { }` block the script has already gets the new lines (Nextflow takes one only).
  const isParamsBlock = (item: TopLevelItem) => /^params\s*\{/.test(withoutComments(item.text).trim());
  const paramsBlock = newCode.find(isParamsBlock);
  const blockBefore = itemsBefore.find(isParamsBlock);
  const ownBlock = topLevelItems(files[main]).find(isParamsBlock);
  const separate = paramsBlock && blockBefore && ownBlock ? newCode.filter((item) => item !== paramsBlock) : newCode;
  if (paramsBlock && blockBefore && ownBlock) {
    const had = new Set(blockBefore.text.split("\n").map((line) => line.trim()));
    const added = paramsBlock.text.split("\n").filter((line) => line.trim() !== "" && !had.has(line.trim()));
    if (added.length > 0) files[main] = replaceItem(files[main], ownBlock, ownBlock.text.replace(/\{[ \t]*\n?/, (open) => `${open.trimEnd()}\n${added.join("\n")}\n`));
  }
  if (separate.length > 0) files[main] = withDefinition(files[main], separate.map((item) => item.text).join("\n"));
  // New functions nothing written calls, or the script's new code does: in the main script too.
  const calledInCode = calledNames(newCode.map((item) => item.text).join("\n"));
  const inMain = namesIn(files[main]);
  const functions = [...definitionsNow].filter(([name, item]) => item.kind === "function" && !inMain.has(name) && !definedIn.has(name) && (newFunctions.has(name) || calledInCode.has(name)));
  if (functions.length > 0) files[main] = withFunctions(files[main], functions.map(([, item]) => item.text));

  return { main, script: scriptFrom(files[main]), files: others(files), rewritten, patched: changed, why: Object.fromEntries(rewritten.map((name) => [name, why[name] ?? "rewritten"])), config };
};

/** The include lines of a file, written from another file's folder (for a copy of a workflow of it). */
const includesOf = (text: string, from: string, to: string): string[] =>
  topLevelItems(text)
    .filter((item) => item.kind === "include")
    .flatMap((item) =>
      readIncludeItem(item.text).map((include) =>
        include.path.startsWith(".")
          ? includeLine(to, include.name, include.alias, { file: normalizePath(`${directoryOf(from)}/${include.path}`) })
          : `include { ${include.name === include.alias ? include.name : `${include.name} as ${include.alias}`} } from '${include.path}'`,
      ),
    );

const INCLUDE_IN_CODE = /(include\s*\{([^}]*)\}\s*from\s*)(['"])([^'"]*)\3/g;

/** The names code includes (`include { A as B; C }` gives B and C), wherever in it. */
const includedAliases = (code: string): string[] =>
  [...withoutComments(code).matchAll(INCLUDE_IN_CODE)].flatMap((match) =>
    match[2]
      .split(";")
      .map((part) => part.trim().split(/\s+as\s+/).at(-1)?.trim() ?? "")
      .filter(Boolean),
  );

/** Code with the relative paths of its includes written from another file. */
const withIncludePathsFrom = (code: string, from: string, to: string): string =>
  code.replace(INCLUDE_IN_CODE, (whole, head: string, _names: string, quote: string, path: string) =>
    path.startsWith(".") ? `${head}${quote}${relativePath(directoryOf(to), normalizePath(`${directoryOf(from)}/${path}`))}${quote}` : whole,
  );

/** The names code reads (its identifiers, not in strings or after a dot). */
const namesRead = (code: string): Set<string> => new Set([...maskSource(withoutComments(code), { keepInterpolations: true }).matchAll(/(?<![\w.$])[A-Za-z_]\w*/g)].map((match) => match[0]));

/**
 * A file's script code (statements outside its processes, workflows and functions) that sets a name
 * `code` reads, and what that code reads in turn, in the file's order.
 */
const scriptCodeFor = (file: string, code: string): string[] => {
  const statements = topLevelItems(file).filter((item) => item.kind === "other" && includedAliases(item.text).length === 0);
  const needed = namesRead(code);
  const taken = new Set<number>();
  for (let grew = true; grew; ) {
    grew = false;
    statements.forEach((item, index) => {
      if (taken.has(index)) return;
      const sets = [...maskSource(withoutComments(item.text)).matchAll(/(?<![\w.$])(?:def\s+)?([A-Za-z_]\w*)\s*=(?![=~])/g)].map((match) => match[1]);
      if (!sets.some((name) => needed.has(name))) return;
      taken.add(index);
      for (const name of namesRead(item.text)) needed.add(name);
      grew = true;
    });
  }
  return statements.filter((_, index) => taken.has(index)).map((item) => item.text);
};

/** A file's text with the include of `alias` pointing to `target` (the name it has there is `alias`). */
const redirectedInclude = (text: string, file: string, alias: string, target: string): string => {
  const item = topLevelItems(text).find((candidate) => candidate.kind === "include" && readIncludeItem(candidate.text).some((include) => include.alias === alias));
  const line = includeLine(file, alias, alias, { file: target });
  if (!item) return withIncludes(text, [line]);
  const rest = readIncludeItem(item.text).filter((include) => include.alias !== alias);
  const restLine = rest.length === 0 ? "" : `include { ${rest.map((include) => (include.name === include.alias ? include.name : `${include.name} as ${include.alias}`)).join("; ")} } from '${rest[0].path}'\n`;
  return replaceItem(text, item, `${restLine}${line}`);
};

/** A file's text with code added before its first workflow. */
const withDefinition = (text: string, code: string): string => {
  const first = topLevelItems(text).find((item) => item.kind === "workflow");
  if (!first) return `${text.replace(/\s+$/, "")}\n\n${code}\n`;
  return `${text.slice(0, first.start)}${code}\n\n${text.slice(first.start)}`;
};

/** A file's text with functions added: before its first workflow, else at its end. */
const withFunctions = (text: string, functions: string[]): string => withDefinition(text, functions.join("\n\n"));

// ---------------------------------------------------------------- config

/** A process selector's block (`withName: 'FASTQC' {`): its selector, as written. */
const SELECTOR_BLOCK = /^\s*(with(?:Name|Label)\s*:\s*[^{]*?)\s*\{/;

/** The statements of a config's block (`process { … }`, `params { … }`) or of the whole text, by their text. */
const configStatements = (text: string): Array<{ head: string; text: string }> =>
  statementsOf(text).map((statement) => {
    const selector = SELECTOR_BLOCK.exec(maskSource(statement.text));
    // The selector's own text (its quotes are masked), its spaces made alike.
    const head = selector ? statement.text.slice(selector.index, selector.index + selector[0].lastIndexOf("{")).trim().replace(/\s+/g, " ") : statement.head.split(/[\s{=]/)[0];
    return { head, text: statement.text };
  });

/**
 * What the canvas changed in N-WAVE's config, as config to add after the project's own:
 * each setting that is new or other than at the import, in its block.
 */
export const changedConfig = (imported: string, current: string): string => {
  const before = configStatements(imported);
  const now = configStatements(current);
  const parts: string[] = [];
  const blockBody = (text: string) => text.slice(text.indexOf("{") + 1, text.lastIndexOf("}"));
  for (const statement of now) {
    if (before.some((other) => normalized(other.text) === normalized(statement.text))) continue;
    const isBlock = /^[A-Za-z_][\w.]*\s*\{/.test(maskSource(statement.text)) || SELECTOR_BLOCK.test(maskSource(statement.text));
    const same = isBlock ? before.find((other) => other.head === statement.head && /\{/.test(other.text)) : undefined;
    if (!same) {
      parts.push(statement.text);
      continue;
    }
    // A block both have: only its statements that changed.
    const inner = changedConfig(blockBody(same.text), blockBody(statement.text));
    if (inner) parts.push(`${statement.head} {\n${inner.split("\n").map((line) => `    ${line}`).join("\n")}\n}`);
  }
  return parts.join("\n");
};

/**
 * The project's nextflow.config as written, with what the canvas changed in N-WAVE's config and
 * N-WAVE's own additions (error strategy, run profiles) after it; null when the project has none.
 */
export const preservedConfig = (imported: ImportedSource, config: PreservedProject["config"], additions: string): string | null => {
  const own = imported.files["nextflow.config"];
  if (own === undefined) return null;
  const changed = changedConfig(config.imported, config.current);
  const extra = [
    changed ? `// Settings changed in N-WAVE\n${changed}` : "",
    additions ? `// From N-WAVE's execution settings\n${additions}` : "",
  ].filter(Boolean);
  return extra.length === 0 ? own : `${own.replace(/\s+$/, "")}\n\n${extra.join("\n\n")}\n`;
};

// ---------------------------------------------------------------- at the import

/** nf-core's components in a project: shared code, kept with the project's other files. */
const isNfCoreComponent = (path: string): boolean => /^(modules|subworkflows)\/nf-core\//.test(path);

/**
 * What an import keeps to write the project back: its own Nextflow and config files (a single
 * script as `main.nf`), where each group's workflow is written, and the canvas as imported.
 */
export const importedSourceFor = ({
  rawSource,
  files,
  path,
  groupOrigins,
  nodes,
  edges,
}: {
  rawSource: string;
  files?: Record<string, string>;
  path?: string;
  groupOrigins: ImportedSource["groups"];
  nodes: Node<NodeData>[];
  edges: Edge[];
}): ImportedSource => {
  const main = path ?? "main.nf";
  const own = Object.fromEntries(Object.entries(files ?? {}).filter(([file]) => /\.(nf|config)$/.test(file) && !isNfCoreComponent(file)));
  return {
    version: 1,
    main,
    files: { ...own, [main]: own[main] ?? rawSource },
    groups: groupOrigins,
    // A copy: the canvas changes, this stays as imported.
    canvas: JSON.parse(JSON.stringify({ nodes, edges })),
  };
};

// ---------------------------------------------------------------- for an export

/**
 * What "Export project" writes for an imported project: its main script, and its own files and
 * config as written with the edits in them (for buildProjectFiles); null when it can't be.
 */
export const preservedExport = (
  imported: ImportedSource,
  nodes: Node<NodeData>[],
  edges: Edge[],
  generate: GenerateScript,
  additions = "",
): { script: string; preserved: { main: string; files: Record<string, string>; config?: string } } | null => {
  const project = preserveSource(imported, nodes, edges, generate);
  if (!project) return null;
  const config = preservedConfig(imported, project.config, additions);
  return { script: project.script, preserved: { main: project.main, files: project.files, ...(config !== null ? { config } : {}) } };
};

/** The imported source kept with a workflow's project files, when it has one that can be read. */
export const readImportedSource = (content: string | Uint8Array | undefined): ImportedSource | null => {
  if (content === undefined) return null;
  try {
    const parsed = JSON.parse(typeof content === "string" ? content : new TextDecoder().decode(content)) as ImportedSource;
    return parsed?.version === 1 && typeof parsed.main === "string" && parsed.files && parsed.canvas ? parsed : null;
  } catch {
    return null;
  }
};
