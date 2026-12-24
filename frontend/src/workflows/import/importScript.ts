// Turns a Nextflow script into a workflow on the canvas.
//
// Every part of the script becomes something on the canvas:
// - input channels N-WAVE writes (File Input, Samplesheet, reference
//   parameters) become those nodes, with their settings;
// - each process or module call becomes a step: N-WAVE's own Filter, Map,
//   Merge and Display Output (when the code is exactly what N-WAVE would
//   write for some settings), nf-core modules and subworkflows from the
//   catalog, custom nodes from the node library, or a custom process that
//   keeps the script's code (editable, with its inputs and outputs);
// - how steps read each other's outputs becomes the connections, the
//   channel code N-WAVE writes between steps included (it comes back as a
//   plain connection);
// - any other channel code becomes channel operator nodes, with the
//   variable names the script used;
// - params become a Parameters node, notes (`/* Note: … */`) notes;
// - anything else (functions, plugin includes, params set from code, the
//   output block, a workflow's publish: section, ...) is kept as written in
//   a code node that says where in the script it goes.
// Positions come from the `// N-WAVE layout:` line when there is one,
// otherwise the steps are laid out left to right by dependency.

import { processInterface, workflowInterface } from "../../project/projectComponents";
import { FILE_INPUT_OUTPUT } from "../../utils/inputFiles";
import { armOf } from "../../branches/branches";
import type { Edge, Node } from "@xyflow/react";
import type { NodeData, PortData } from "../../components/nodes/BaseNode";
import { generateOperatorCode } from "../../generators/core/templateEngine";
import { parseLayoutComment, type LayoutEntry } from "../../generators/core/layoutComment";
import { groupOf, groupsOf, loopingSteps, withGroupPath } from "../../groups/groups";
import { nestingOf } from "../../groups/nesting";
import { groupColorsOf } from "../../groups/groupColors";
import { inlineGroups, withoutGroupSelectors } from "../../groups/inlineGroups";
import { expandWorkflows } from "./expandWorkflows";
import { GROUP_MARK } from "./nextflowSource";
import { dsl1Aliases, dsl1Connections, dsl1Ports, isDsl1 } from "./dsl1";
import type { WorkflowParameter } from "../../registry/params";
import { nodeDefinitions, type NodeDefinition } from "../../registry/nodeDefinitions";
import {
  createNodeDefinitionFromCustomNode,
  createStoredCustomNode,
  EMBEDDED_DATES,
  parseCustomNodeSource,
  type StoredCustomNode,
} from "../../registry/customNodes";
import { summarizeChannelCode } from "../../registry/channelOperatorSummary";
import { createNodeDefinitionFromNfCoreManifest } from "../../registry/nfcoreModuleAdapters";
import { extractRootIncludes } from "../../registry/nfcore/subworkflowSource";
import { stripComments } from "../nested/workflowGraph";
import { buildNfCoreManifest, type NfCoreCatalogEntryForManifest } from "../../registry/nfcore/manifest";
import {
  buildNfCoreSubworkflowManifest,
  createNodeDefinitionFromNfCoreSubworkflowManifest,
  type NfCoreSubworkflowCatalogEntry,
} from "../../registry/nfcore/subworkflow";
import { getGroupItems, type NfCoreModuleInputGroup } from "../../registry/nfcore/inputChannels";
import {
  blockBody,
  closureParameterAt,
  definedNames,
  embeddedConfig,
  maskSource,
  readConditionalChain,
  includesOfItem,
  readIncludeItem,
  type ConditionalChain,
  splitWorkflowStatements,
  expandPipe,
  bracedStepCalls,
  stepVariables,
  hoistStepCalls,
  joinOutputReferences,
  topLevelItems,
  usedNames,
  workflowSections,
  withoutComments,
  type Statement,
  type TopLevelItem,
} from "./nextflowSource";
import { gatherCollectors } from "./collectors";
import { autoLayoutBranches } from "./autoLayout";
import { createProjectReader, namesCalledIn, readNotes } from "./projectReader";
import type { FileContent } from "../../utils/fileContent";
import { lowerSnake, processNamesFor, uniqueName } from "../../generators/core/naming";
import { CODE_PLACEMENTS, type CodePlacement } from "../../generators/core/placement";

export interface ImportedCanvas {
  /** From the script's first comment line, when it has one. */
  name: string | null;
  nodes: Node<NodeData>[];
  edges: Edge[];
  /** nf-core definitions the nodes use (register them to generate). */
  definitions: NodeDefinition[];
  warnings: string[];
  /**
   * The workflow's channels at its end, by the script's names: the node
   * ports each comes from (a branch's from each arm; `data` for the
   * connection: the arm it holds in, the name it had).
   */
  channels: Record<string, Array<{ nodeId: string; port: string; data?: Record<string, unknown> }>>;
  /**
   * Where each group's workflow is written: its file (from the project root) and its name there,
   * so an export writes it back there as written.
   */
  groupOrigins: Record<string, { file: string; name: string; call?: string }>;
}

interface Source {
  nodeId: string;
  port: string;
  /** Read only in this arm of a branch (a channel from outside it that the arm passes on). */
  when?: { id: string; arm: string };
  /** Kept through later if blocks, in this arm of each (`else`: the block doesn't set it again). */
  whenAfter?: Array<{ id: string; arm: string }>;
  /** The channel the script read it through (a branch's arms set it): its name on the way back. */
  via?: string;
  /** One of the channels an argument mixes into one (`a.mix(b)`): those with this key are one connection. */
  mixed?: string;
}

/** The nf-core catalog (GET /nfcore/catalog), to recognize included modules and subworkflows. */
export interface NfCoreCatalogForImport {
  modules: NfCoreCatalogEntryForManifest[];
  subworkflows?: NfCoreSubworkflowCatalogEntry[];
}

let modules: NfCoreCatalogEntryForManifest[] = [];
let subworkflows: NfCoreSubworkflowCatalogEntry[] = [];

/** A `// comment`'s text. */
const commentText = (comment: string): string | null => comment.match(/^\/\/\s*(.*)$/)?.[1]?.trim() ?? null;

/** Which comment names the code after it: the first, unless it says nothing (`//`, `// -----`). */
const labelCommentIndex = (comments: string[]): number => (/[\p{L}\p{N}]/u.test(commentText(comments[0] ?? "") ?? "") ? 0 : -1);

/** The label comments give code: null without one; "" for a bare `//` or a rule (names nothing). */
const commentLabel = (comments: string[]): string | null => {
  const text = commentText(comments[0] ?? "");
  return text === null ? null : labelCommentIndex(comments) === 0 ? text : "";
};

/**
 * What code that makes no channel does, for its name: its first comment that
 * says something, else the first function it calls (`validateInputParameters()`).
 */
const describeCode = (code: string): string | null => {
  for (const line of code.split("\n")) {
    const text = commentText(line.trim());
    if (text && /[\p{L}\p{N}]/u.test(text)) return text.length > 60 ? `${text.slice(0, 57)}…` : text;
  }
  const declared = code.match(/^\s*def\s+([A-Za-z_]\w*)\s*$/);
  if (declared) return `Declares ${declared[1]}`;
  const call = maskSource(code).match(/(?<![.\w])([A-Za-z_]\w*)\s*\(/);
  return call && !["if", "for", "while", "switch"].includes(call[1]) ? `${call[1]}()` : null;
};

/** A channel operator applied to something: `x.map { … }`, `x.first()`, `x.out.bam.collect()`. */
const CHANNEL_OPERATOR_CALL =
  /^\s*[A-Za-z_][\w.]*\s*\.\s*(?:map|filter|flatMap|collect|combine|join|mix|first|last|groupTuple|toList|toSortedList|branch|multiMap|flatten|unique|distinct|ifEmpty|concat|cross|transpose|splitCsv|splitText|splitFasta|splitFastq|collectFile|buffer|count|take|reduce|merge|dump)\s*[({]/;

/** A value written out (`[ [id: 'none'], [] ]`, `'compress'`, `true`), not code that makes a channel. */
const isWrittenValue = (argument: string, scriptValues: Set<string> = new Set()): boolean => {
  const text = argument.trim();
  // A name the script code sets, outside workflows (`ch_spades_hmm = file(params.spades_hmm)`, as
  // nf-core/viralrecon sets one): written as it is, as the script code is kept.
  if (scriptValues.has(text)) return true;
  if (/^(true|false|null|-?\d+(\.\d+)?)$/.test(text) || /^'(?:[^'\\]|\\.)*'$/.test(text) || /^"[^"$]*"$/.test(text)) return true;
  // A list of lists, maps and plain values only.
  const masked = maskSource(text);
  if (/^\[/.test(text) && /^[\s[\]:,]*$/.test(masked.replace(/(['"])\s*\1/g, "").replace(/[A-Za-z_]\w*\s*:/g, "").replace(/\b(true|false|null|-?\d+(\.\d+)?)\b/g, ""))) return true;
  // …or reading parameters and Nextflow's globals only (`[ [:], params.fasta ]`, as nf-core/viralrecon
  // gives a step one file): no channel, a value Nextflow gives the step as one.
  return (
    /^\[[\s\S]*\]$/.test(text) &&
    !/[{}]/.test(masked) &&
    [...masked.replace(/[A-Za-z_]\w*\s*:/g, "").matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*/g)].every((match) => WRITTEN_VALUE_GLOBALS.has(match[0]) || scriptValues.has(match[0]))
  );
};
const WRITTEN_VALUE_GLOBALS = new Set(["params", "file", "files", "projectDir", "launchDir", "moduleDir", "baseDir", "workflow", "true", "false", "null"]);

/** Remove the indentation the lines share. */
const dedent = (text: string): string => {
  const lines = text.split("\n");
  const indents = lines.filter((line) => line.trim()).map((line) => line.match(/^[ \t]*/)?.[0].length ?? 0);
  const common = indents.length ? Math.min(...indents) : 0;
  return lines.map((line) => line.slice(common)).join("\n");
};

/** A statement's later lines, indented from where its first line started. */
const outdent = (text: string, column: number): string =>
  text
    .split("\n")
    .map((line, index) => (index === 0 ? line : line.replace(new RegExp(`^[ \\t]{0,${column}}`), "")))
    .join("\n");

/** Split call arguments at top-level commas. */
export const splitArguments = (given: string): string[] => {
  const masked = maskSource(given);
  // Comments (`x, // what x is`) aren't part of any argument.
  let args = given;
  for (const comment of masked.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g)) {
    const at = comment.index ?? 0;
    args = args.slice(0, at) + " ".repeat(comment[0].length) + args.slice(at + comment[0].length);
  }
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < masked.length; index += 1) {
    const char = masked[index];
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    else if (char === "," && depth === 0) {
      parts.push(args.slice(start, index).trim());
      start = index + 1;
    }
  }
  if (args.slice(start).trim()) parts.push(args.slice(start).trim());
  return parts;
};

/** `STEP(args)`, `x = STEP(args)` or `(a, b) = STEP(args)` (one call, nothing after it). */
const callOf = (
  text: string,
): { name: string; args: string; assigned: string | null; assignedEach: string[]; picked?: string | number } | null => {
  const masked = maskSource(text);
  const match = masked.match(/^(?:(?:([A-Za-z_]\w*)|\(\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)+)\s*\))\s*=\s*)?([A-Za-z_]\w*)\s*\(/);
  if (!match) return null;
  // `(a, b) = STEP(…)`: each name is one of its outputs, in order.
  const assignedEach = match[2] ? match[2].split(",").map((name) => name.trim()) : [];
  const open = match[0].length - 1;
  let depth = 0;
  for (let index = open; index < masked.length; index += 1) {
    if ("([{".includes(masked[index])) depth += 1;
    if (")]}".includes(masked[index])) depth -= 1;
    if (depth === 0) {
      const call = { name: match[3], args: text.slice(open + 1, index), assigned: match[1] ?? null, assignedEach };
      const rest = masked.slice(index + 1).trim();
      if (rest === "") return call;
      // `x = STEP(…).reads`, `x = STEP(…)[1]`: one of its outputs, by name or place.
      const picked = /^(?:\.\s*([A-Za-z_]\w*)|\[\s*(\d+)\s*\])$/.exec(rest);
      if (!picked || !call.assigned) return null;
      return { ...call, picked: picked[1] ?? Number(picked[2]) };
    }
  }
  return null;
};

const quoted = /^'((?:[^'\\]|\\.)*)'$|^"((?:[^"\\$]|\\.)*)"$/;
const unquote = (text: string): string | null => {
  const match = text.trim().match(quoted);
  if (!match) return null;
  return (match[1] ?? match[2]).replace(/\\(.)/g, "$1");
};

/** A list of quoted strings: `['a.txt', 'b.txt']`. */
const stringList = (text: string): string[] | null => {
  const inner = text.trim().match(/^\[([\s\S]*)\]$/)?.[1];
  if (inner === undefined) return null;
  const items = splitArguments(inner);
  const values = items.map(unquote);
  return values.every((value): value is string => value !== null) ? values : null;
};

/** Node ids that sort the way the names were made unique (FILTER before FILTER_2). */
const nodeId = (name: string): string =>
  `n-${name.toLowerCase().replace(/_(\d+)$/, (_match, digits: string) => `_${digits.padStart(4, "0")}`)}`;

/** The settings a config block holds for one step: `withName: 'STEP' { … }`. */
const configBlocks = (config: string): Map<string, string[]> => {
  const blocks = new Map<string, string[]>();
  const masked = maskSource(config);
  for (const match of masked.matchAll(/withName:\s*'([^']+)'\s*\{/g)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    let depth = 0;
    let end = open;
    for (; end < masked.length; end += 1) {
      if (masked[end] === "{") depth += 1;
      if (masked[end] === "}") depth -= 1;
      if (depth === 0) break;
    }
    // The selector as written (the masked text blanks the quoted name).
    const selector = config.slice(match.index ?? 0).match(/withName:\s*'([^']+)'/)?.[1] ?? "";
    // The same selector in two files: both, in order (the later wins, as in Nextflow).
    blocks.set(selector, [...(blocks.get(selector) ?? []), ...dedent(config.slice(open + 1, end)).trim().split("\n")]);
  }
  return blocks;
};

/** Process directives N-WAVE writes for its own steps. */
const resourcesOf = (processText: string) => ({
  containerImage: processText.match(/\n\s*container\s+'([^']+)'/)?.[1] ?? "ubuntu:22.04",
  cpus: Number(processText.match(/\n\s*cpus\s+(\d+)/)?.[1] ?? 1),
  memory: processText.match(/\n\s*memory\s+'([^']+)'/)?.[1] ?? "2.GB",
});

const normalize = (code: string): string => code.replace(/\s+/g, " ").trim();

/** Filter/Map/Merge: the settings for which N-WAVE writes exactly this process, if any. */
const recognizeOperator = (name: string, processText: string): Partial<NodeData> | null => {
  const resources = resourcesOf(processText);
  const base = { processName: name, cpuCount: resources.cpus, memoryAmount: resources.memory, containerImage: resources.containerImage };
  const same = (generated: string) => normalize(generated) === normalize(processText);
  const data = (operatorType: string, settings: Record<string, unknown>): Partial<NodeData> => ({
    operatorType,
    ...settings,
    containerImage: resources.containerImage,
    cpus: resources.cpus,
    memory: resources.memory,
  });
  // The script as the shell sees it (a `"""` block escapes `\`, `$` and `"`).
  const plain = processText.replace(/\\(["$\\])/g, "$1");
  // The text after grep/sed: a shell-quoted word (`'it'\''s'`).
  const shellWord = (text: string): string | null => {
    const match = text.match(/^((?:'[^']*'|\\')+)/);
    if (!match) return null;
    return match[1].replace(/'\\''/g, "'").replace(/^'|'$/g, "");
  };
  if (/_filtered\./.test(processText)) {
    const grep = plain.match(/grep ((?:-v )?(?: ?-E )?)\s*((?:'[^']*'|\\')+)/);
    const candidates: Array<Record<string, unknown>> = [{ filterText: "", filterMode: "contains", filterNegate: false }];
    if (grep) {
      const flags = grep[1];
      const pattern = shellWord(grep[2]) ?? "";
      const negate = /-v/.test(flags);
      if (/-E/.test(flags)) candidates.push({ filterText: pattern, filterMode: "regex", filterNegate: negate });
      candidates.push({ filterText: pattern, filterMode: "contains", filterNegate: negate });
      if (pattern.startsWith("^")) candidates.push({ filterText: pattern.slice(1), filterMode: "startsWith", filterNegate: negate });
      if (pattern.endsWith("$")) candidates.push({ filterText: pattern.slice(0, -1), filterMode: "endsWith", filterNegate: negate });
    }
    for (const candidate of candidates) {
      if (same(generateOperatorCode("filter", { ...base, ...candidate } as never))) return data("filter", candidate);
    }
    return null;
  }
  if (/_mapped\./.test(processText)) {
    const sed = plain.match(/sed ((?:'[^']*'|\\')+)/);
    const candidates: Array<Record<string, unknown>> = [
      { mapOperation: "changeCase", mapChangeCase: "toUpperCase" },
      { mapOperation: "changeCase", mapChangeCase: "toLowerCase" },
      { mapOperation: "replaceText", mapReplaceFind: "", mapReplaceWith: "" },
    ];
    const expression = sed ? shellWord(sed[1]) : null;
    const parts = expression?.match(/^s\/((?:[^/\\]|\\.)*)\/((?:[^/\\]|\\.)*)\/g$/);
    if (parts) {
      candidates.push({
        mapOperation: "replaceText",
        mapReplaceFind: parts[1].replace(/\\([\\/])/g, "$1"),
        mapReplaceWith: parts[2].replace(/\\([\\/&])/g, "$1"),
      });
    }
    for (const candidate of candidates) {
      if (same(generateOperatorCode("map", { ...base, ...candidate } as never))) {
        return data("map", { mapChangeCase: "toUpperCase", mapReplaceFind: "", mapReplaceWith: "", ...candidate });
      }
    }
    return null;
  }
  const merged = processText.match(/path "merged\.([A-Za-z0-9]+)", emit: merged/);
  if (merged) {
    const candidate = { mergeOperation: "join", joinType: merged[1] };
    if (same(generateOperatorCode("merge", { ...base, ...candidate } as never))) {
      return data("merge", { ...candidate, mergeJoinSeparator: "\\n" });
    }
  }
  return null;
};

/** N-WAVE's Display Output process (its manifest of saved files). */
const recognizeDisplay = (processText: string): Partial<NodeData> | null => {
  if (!/Output Manifest:/.test(processText) || !/publishDir params\.outdir/.test(processText)) return null;
  const resources = resourcesOf(processText);
  return {
    selectedFileName: /\$input_files/.test(processText) ? "all" : "all",
    downloadFormat: "txt",
    containerImage: resources.containerImage,
    cpus: resources.cpus,
    memory: resources.memory,
  };
};

const definitionDefaults = (id: string): Partial<NodeData> => {
  const definition = nodeDefinitions.find((candidate) => candidate.id === id);
  return JSON.parse(JSON.stringify(definition?.defaults ?? {}));
};

/** A custom node from the node library whose code this process is (renamed), if any. */
const libraryNodeFor = (name: string, processText: string): StoredCustomNode | null => {
  for (const definition of nodeDefinitions) {
    const stored = definition.defaults?.customNodeDefinition as StoredCustomNode | undefined;
    if (!stored || stored.kind === "workflow") continue;
    const renamed = stored.source.replace(
      new RegExp(`(\\bprocess\\s+)${stored.processName}\\b`),
      `$1${name}`,
    );
    if (normalize(renamed) === normalize(processText)) return stored;
  }
  return null;
};

/** Code without comments and whitespace differences, for comparing. */
const comparable = (code: string): string => normalize(stripComments(code));

/** A workflow from the node library whose code this named workflow is, if any. */
const libraryWorkflowFor = (name: string, workflowText: string): StoredCustomNode | null => {
  for (const definition of nodeDefinitions) {
    const stored = definition.defaults?.customNodeDefinition as StoredCustomNode | undefined;
    if (stored?.kind !== "workflow") continue;
    const body = extractRootIncludes(stored.source).source.replace(
      new RegExp(`(\\bworkflow\\s+)${stored.processName}\\b`),
      `$1${name}`,
    );
    if (comparable(body) === comparable(workflowText)) return stored;
  }
  return null;
};

/** The step a script's own process becomes: one of N-WAVE's, a library node or a custom process. */
/** A local workflow's takes as the call passes them: channels are ports, anything else a value written as given. */
const takesByCall = (parsed: ReturnType<typeof parseCustomNodeSource>, channels: Set<number>) => ({
  ...parsed,
  arguments: parsed.arguments.map((argument, index) => {
    const kind = channels.has(index) ? ("path" as const) : ("val" as const);
    return { ...argument, kind, fields: argument.fields.map((field) => ({ ...field, kind })) };
  }),
  inputs: parsed.inputs.map((input, index) =>
    channels.has(index)
      ? { name: input.name, kind: "path" as const, label: input.label }
      : { name: input.name, kind: "val" as const, label: input.label, settingType: input.settingType ?? ("text" as const), defaultValue: input.defaultValue ?? "" },
  ),
});

/** N-WAVE's samplesheet channel (rows to `[meta, reads]`), not any CSV read by hand. */
const isNwaveSamplesheet = (text: string): boolean =>
  /\.collect \{ path -> nwaveInputFile\(path\) \}/.test(text) && /tuple\(meta, reads\)/.test(text);

const stepForProcess = (
  name: string,
  processText: string,
  /** Positions of `val` inputs the call feeds a channel: ports, not settings. */
  channelArguments: Set<number> = new Set(),
  /** Positions of tuple inputs given a whole channel: one port, not one per file. */
  wholeTuples: Set<number> = new Set(),
  /** Positions of file or tuple inputs given a value as written (`[ [id: 'none'], [] ]`): settings. */
  givenValues: Map<number, string> = new Map(),
): { type: string; data: Partial<NodeData>; ports?: { inputs: PortData[]; outputs: PortData[] } } => {
  const operator = recognizeOperator(name, processText);
  if (operator) {
    const id = String(operator.operatorType);
    return { type: "operator", data: { ...definitionDefaults(id), ...operator } };
  }
  const display = recognizeDisplay(processText);
  if (display) return { type: "outputDisplay", data: { ...definitionDefaults("outputDisplay"), ...display } };
  const library = libraryNodeFor(name, processText);
  if (library) {
    return { type: "process", data: JSON.parse(JSON.stringify(createNodeDefinitionFromCustomNode(library).defaults)) };
  }
  // A process only this workflow has: it keeps the script's code.
  const parsed = valueInputs(channelInputs(parseCustomNodeSource(processText), channelArguments, wholeTuples), givenValues);
  const stored = createStoredCustomNode(
    { label: name, description: "Imported from a Nextflow script.", icon: "Code", source: processText },
    parsed,
    { inputs: parsed.inputs, outputs: parsed.outputs },
  );
  const local: StoredCustomNode = { ...stored, id: `local-${name.toLowerCase()}`, processType: `local_${name.toLowerCase()}`, ...EMBEDDED_DATES };
  return { type: "process", data: JSON.parse(JSON.stringify(createNodeDefinitionFromCustomNode(local).defaults)) };
};

/** File and tuple inputs the call gives a value as written: settings holding it, not ports. */
const valueInputs = (parsed: ReturnType<typeof parseCustomNodeSource>, given: Map<number, string>) => {
  if (given.size === 0) return parsed;
  const flipped = parsed.arguments.filter((argument, index) => given.has(index) && argument.kind !== "val");
  if (flipped.length === 0) return parsed;
  const portNames = new Set(flipped.flatMap((argument) => [argument.name, ...argument.fields.map((field) => field.name)]));
  const settings = flipped.map((argument) => ({
    name: argument.name,
    kind: "val" as const,
    label: argument.name,
    settingType: "expression" as const,
    defaultValue: given.get(parsed.arguments.indexOf(argument)) ?? "[]",
  }));
  return {
    ...parsed,
    arguments: parsed.arguments.map((argument) =>
      flipped.includes(argument) ? { kind: "val" as const, name: argument.name, fields: [{ kind: "val" as const, name: argument.name }] } : argument,
    ),
    inputs: [...parsed.inputs.filter((input) => !portNames.has(input.name)), ...settings],
  };
};

/** `val` inputs that receive channels in the script become ports (they take a channel like any other). */
const channelInputs = (
  parsed: ReturnType<typeof parseCustomNodeSource>,
  positions: Set<number>,
  /** Positions of tuple inputs the call gives a whole channel of tuples. */
  wholeTuples: Set<number> = new Set(),
) => {
  if (positions.size === 0) return parsed;
  const names = new Set(
    parsed.arguments
      .filter((argument, index) => positions.has(index) && (argument.kind === "val" || (argument.kind === "tuple" && wholeTuples.has(index))))
      .map((argument) => argument.name),
  );
  // A whole tuple is one port, named as its argument: its fields (values and
  // files alike) come with each item of the channel, so none is a setting or a
  // port of its own. A tuple of values only has no file to name it after
  // (`tuple_1`): its port is labelled with its fields.
  const tuples = parsed.arguments.filter((argument) => argument.kind === "tuple" && names.has(argument.name));
  const portOf = new Map<string, (typeof tuples)[number]>();
  for (const tuple of tuples) for (const field of tuple.fields) portOf.set(field.name, tuple);
  const added = new Set<string>();
  const inputs = parsed.inputs.flatMap((input) => {
    const tuple = portOf.get(input.name);
    if (!tuple) return [names.has(input.name) ? { name: input.name, kind: "path" as const, label: input.label } : input];
    if (added.has(tuple.name)) return [];
    added.add(tuple.name);
    const label =
      parsed.inputs.find((named) => named.name === tuple.name)?.label ??
      tuple.fields.map((field) => field.name).join(", ");
    return [{ name: tuple.name, kind: "path" as const, label }];
  });
  return {
    ...parsed,
    arguments: parsed.arguments.map((argument) =>
      names.has(argument.name)
        ? { ...argument, kind: "path" as const, fields: argument.fields.map((field) => ({ ...field, kind: "path" as const })) }
        : argument,
    ),
    inputs,
  };
};

/** The catalog definition of an nf-core module or subworkflow, by the path a script includes it from. */
const nfCoreDefinitionFor = (path: string): NodeDefinition | null => {
  // `…/fastqc/main`, `…/fastqc/main.nf` and `…/fastqc` are the same.
  const module = path.match(/(?:^|\/)modules\/nf-core\/(.+?)(?:\/main(?:\.nf)?)?$/)?.[1];
  if (module) {
    const entry = modules.find((candidate) => candidate.modulePath === module);
    return entry ? createNodeDefinitionFromNfCoreManifest(buildNfCoreManifest(entry)) : null;
  }
  const subworkflow = path.match(/(?:^|\/)subworkflows\/nf-core\/(.+?)(?:\/main(?:\.nf)?)?$/)?.[1];
  if (subworkflow) {
    const entry = subworkflows.find((candidate) => candidate.id === `nf-core/subworkflows/${subworkflow}`);
    return entry ? createNodeDefinitionFromNfCoreSubworkflowManifest(buildNfCoreSubworkflowManifest(entry)) : null;
  }
  return null;
};

/** A Groovy value literal as a setting: 'text' → text, true → true. */
const settingValue = (literal: string): string | number | boolean => {
  const text = literal.trim();
  if (text === "true" || text === "false") return text === "true";
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  const string = unquote(text);
  if (string !== null) return string;
  // "--x ${params.y}": the GString as written.
  const gstring = text.match(/^"([\s\S]*)"$/)?.[1];
  if (gstring !== undefined) return gstring.replace(/\\([\\"$])/g, "$1");
  return text;
};

/**
 * An nf-core value setting from a call's argument. Code (an expression, a
 * variable of the workflow) is kept as written: `expressions` names it, so the
 * export writes it as code, not as the setting's type (registry/nfcore/inputChannels.ts).
 */
const setValue = (values: Record<string, unknown>, expressions: Set<string>, name: string, argument: string) => {
  const value = settingValue(argument);
  values[name] = value;
  const code = !argument.trim().startsWith('"') ? !isLiteral(argument) : readsCode(argument);
  if (typeof value === "string" && code) {
    values[name] = argument.trim();
    expressions.add(name);
  } else expressions.delete(name);
};

/**
 * A GString that reads more than parameters (`"${prefix}_x"`): code, kept as
 * written. A setting writes only `${params.x}` back as code.
 */
const readsCode = (gstring: string): boolean =>
  (gstring.trim().replace(/\\./g, "").match(/\$\{[^}]*\}|\$[A-Za-z_]\w*/g) ?? []).some(
    (reference) => !/^\$\{params\.[A-Za-z_]\w*\}$/.test(reference),
  );

/** Names code can read without the workflow defining them. */
const GLOBAL_NAMES = new Set([
  "params", "workflow", "nextflow", "projectDir", "launchDir", "baseDir", "moduleDir", "task",
  "true", "false", "null", "it", "in", "instanceof", "as", "new", "channel", "Channel", "file", "files",
]);

/** The variables code declares with `def` outside its closures and blocks (`def String command = …`). */
const topLevelDefs = (code: string): string[] => {
  const names: string[] = [];
  let depth = 0;
  for (const line of maskSource(code).split("\n")) {
    const declared = depth === 0 ? line.match(/^\s*def\s+(?:[A-Za-z_][\w.<>, ]*?\s+)?([A-Za-z_]\w*)\s*=(?!=)/) : null;
    if (declared) names.push(declared[1]);
    for (const char of line) depth += char === "{" ? 1 : char === "}" ? -1 : 0;
  }
  return names;
};

/**
 * nf-core value settings kept as code only where the code can be written back:
 * every variable it reads is one channel or value a single node of the import
 * makes, under that name. Others (a variable the import couldn't place) stay
 * a setting, as before.
 */
const keepWritableExpressions = (nodes: Node<NodeData>[]): Array<{ node: Node<NodeData>; name: string; code: string }> => {
  // What the code of a workflow (a group's or the main one) makes: channels, `def`s.
  // A name made twice anywhere is renamed when written: only one made once is read as it is.
  const made = new Map<string, number>();
  const madeIn = new Map<string, string>();
  const nesting = nestingOf(nodes);
  const scopeOf = (node: Node<NodeData>) => (nesting.paths.get(node.id) ?? []).at(-1) ?? "";
  for (const node of nodes) {
    const names = [...(node.data.outputs ?? []).map((output) => output.name), ...topLevelDefs(String(node.data.channelOperatorCode ?? ""))];
    for (const name of names) {
      made.set(name, (made.get(name) ?? 0) + 1);
      madeIn.set(name, scopeOf(node));
    }
  }
  const dropped: Array<{ node: Node<NodeData>; name: string; code: string }> = [];
  for (const node of nodes) {
    const expressions = node.data.nfcoreExpressions as string[] | undefined;
    if (!expressions) continue;
    const values = (node.data.nfcoreValues ?? {}) as Record<string, unknown>;
    const kept = expressions.filter((name) => {
      const code = maskSource(String(values[name] ?? ""));
      const writable = [...code.matchAll(/(?<![.\w$])([A-Za-z_]\w*)(?!\s*[:(\w])/g)].every(
        (match) => GLOBAL_NAMES.has(match[1]) || (made.get(match[1]) === 1 && madeIn.get(match[1]) === scopeOf(node)),
      );
      if (!writable) dropped.push({ node, name, code: String(values[name]) });
      return writable;
    });
    node.data = kept.length > 0 ? { ...node.data, nfcoreExpressions: kept } : (({ nfcoreExpressions: _, ...rest }) => rest as NodeData)(node.data);
  }
  return dropped;
};

/** A param value a Parameters node can hold: a number, a boolean or a plain string. */
const isLiteral = (value: string): boolean => {
  const text = value.trim();
  return /^(true|false|-?\d+(\.\d+)?)$/.test(text) || (unquote(text) !== null && !(text.startsWith('"') && text.includes("$")));
};

/** Comments N-WAVE writes itself (header, layout, config, notes): not kept as code. */
const isNwaveComment = (comment: string): boolean =>
  /^\/\/ (Written by N-WAVE|N-WAVE layout:)/.test(comment) || /^\/\* (N-WAVE_NEXTFLOW_CONFIG|Note:)/.test(comment);

/** An nf-core include's path to its main.nf, as the project export reads it (`…/fastqc/main`). */
const nfCoreMain = (path: string): string => path.replace(/\.nf$/, "").replace(/(?<!\/main)$/, "/main");


/**
 * Whether an include is the nf-core module or subworkflow at its path itself
 * (`SAMTOOLS_SORT` from `…/samtools/sort/main`), not something else its file
 * has (a function such as `nfCoreLogo`).
 */
const isNfCoreComponent = (path: string, name: string): boolean => {
  const component = path.match(/(?:^|\/)(?:modules|subworkflows)\/nf-core\/(.+?)(?:\/main(?:\.nf)?)?\/?$/)?.[1];
  return Boolean(component) && component?.replace(/\//g, "_").toUpperCase() === name.toUpperCase();
};

/**
 * The channels an argument reads once N-WAVE's own adapting code is taken
 * off (`.first()`, `.collect()`, a meta map named after the file, …), or
 * null when it does more than that.
 */
const GLUE_SUFFIXES: RegExp[] = [
  /\.first\(\)$/,
  /\.collect\(\)$/,
  /\.flatten\(\)$/,
  /\.flatten\(\)\.filter \{ item -> item instanceof Path \}$/,
  /\.map \{ (\w+) -> \[ \[id: \1\.simpleName(?:, single_end: true)?\], \1 \] \}$/,
  /\.map \{ meta, (\w+) -> \1 \}$/,
  /\.map \{ item -> item instanceof List && item\.size\(\) > 1 && item\[0\] instanceof Map \? (?:\(item\.size\(\) == 2 \? item\[1\] : item\[1\.\.-1\]\)|item\[1\.\.-1\]) : item \}$/,
  // A subworkflow take's [meta, files] padded to its size.
  /\.map \{ item -> item instanceof List && item\.size\(\) < (\d+) \? item\.collect \{ element -> element \} \+ \(\[\[\]\] \* \(\1 - item\.size\(\)\)\) : item \}$/,
];

const stripGlue = (expression: string): string => {
  let text = expression.trim();
  for (let changed = true; changed; ) {
    changed = false;
    for (const suffix of GLUE_SUFFIXES) {
      const next = text.replace(suffix, "").trim();
      if (next !== text) {
        text = next;
        changed = true;
      }
    }
  }
  return text;
};

/** `a.concat(b).concat(c)`, `a.mix(b, c)`: the parts; one part when there's nothing to split. */
const splitMix = (expression: string): string[] => {
  const masked = maskSource(expression);
  const match = masked.match(/^([\s\S]*?)\.(concat|mix)\(/);
  if (!match) return [expression.trim()];
  const head = expression.slice(0, match[1].length).trim();
  const open = match[0].length - 1;
  let depth = 0;
  for (let index = open; index < masked.length; index += 1) {
    if ("([{".includes(masked[index])) depth += 1;
    if (")]}".includes(masked[index])) depth -= 1;
    if (depth === 0) {
      const args = splitArguments(expression.slice(open + 1, index));
      const rest = expression.slice(index + 1).trim();
      const tail = rest ? splitMix(`${args.pop()}${rest}`) : [];
      return [...splitMix(head), ...args.flatMap(splitMix), ...tail];
    }
  }
  return [expression.trim()];
};

/** Cut a trailing `.name { … }` call off an expression, when it ends with one that matches `head`. */
const cutTrailingClosure = (expression: string, head: RegExp): string | null => {
  const masked = maskSource(expression);
  const trimmed = masked.trimEnd();
  if (!trimmed.endsWith("}")) return null;
  // Find the brace that opens the last closure.
  let depth = 0;
  for (let index = trimmed.length - 1; index >= 0; index -= 1) {
    if (trimmed[index] === "}" || trimmed[index] === ")" || trimmed[index] === "]") depth += 1;
    if (trimmed[index] === "{" || trimmed[index] === "(" || trimmed[index] === "[") {
      depth -= 1;
      if (depth === 0) {
        const before = expression.slice(0, index);
        const call = before.match(/\.\s*(\w+)\s*$/);
        if (!call) return null;
        if (!head.test(`${call[1]} ${expression.slice(index + 1, index + 40)}`)) return null;
        return before.slice(0, before.length - call[0].length).trimEnd();
      }
    }
  }
  return null;
};

/**
 * N-WAVE's general adapting code for nf-core inputs: the channels it reads,
 * in order, or null when the expression isn't that code. It combines
 * several channels (`A.map { item -> [item] }.combine(B …)`), checks they're
 * of one sample and builds the module's tuple (`.map { in0, in1 -> … tuple(…) }`).
 */
const tupleGlueParts = (expression: string): string[] | null => {
  let text = expression.trim().replace(/\.first\(\)$/, "");
  const withoutTuple = cutTrailingClosure(text, /^map\s+(in0|item0)\b/);
  if (withoutTuple === null || !/tuple\(/.test(text)) return null;
  text = withoutTuple;
  text = cutTrailingClosure(text, /^filter\s+(in0|item0)\b/) ?? text;
  const masked = maskSource(text);
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < masked.length; index += 1) {
    const char = masked[index];
    if ("([{".includes(char)) depth += 1;
    if (")]}".includes(char)) depth -= 1;
    if (depth === 0 && masked.startsWith(".combine(", index)) {
      parts.push(text.slice(start, index));
      start = index + ".combine(".length;
      depth = 1;
      // The argument ends at the matching parenthesis.
      let inner = 1;
      let end = start;
      for (; end < masked.length && inner > 0; end += 1) {
        if ("([{".includes(masked[end])) inner += 1;
        if (")]}".includes(masked[end])) inner -= 1;
      }
      parts.push(text.slice(start, end - 1));
      start = end;
      index = end - 1;
      depth = 0;
    }
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => stripGlue(part.replace(/\.map \{ item -> \[item\] \}$/, "")));
};

export interface ImportOptions {
  catalog?: NfCoreCatalogForImport | null;
  /**
   * The project's other files by path (`modules/local/fastqc.nf`), so local
   * includes can be read; `path` is the script's own path among them.
   */
  files?: Record<string, string>;
  path?: string;
  /** The project's nextflow.config: step settings (ext.args, …) and params. */
  config?: string;
  /** The project's input files (its inputs/ folder) by name: File Input and Samplesheet nodes get them back. */
  inputs?: Record<string, FileContent>;
  /** Each subworkflow's steps in a group (default). Off: the steps without groups, as one flat workflow. */
  groupSubworkflows?: boolean;
  /** Runs and the export use the project's config as written (project/preservedSource.ts): nothing of it is left out. */
  configAsWritten?: boolean;
  /** Runs and the export use the project's own code as written, so its own copies of nf-core components too. */
  asWritten?: boolean;
}

/** The mark expandWorkflows puts above a subworkflow's own if blocks. */
/** Where code starts a channel in an arm from what came in: replaced by the input once the code is read. */
const STARTED_FROM = "__nwave_started_from_";

/**
 * The arms (`{ … }` bodies) of the top-level `if … else if … else` chain around a position in
 * masked code; null when it isn't in one, or the chain has no `else`.
 */
const ifElseArmsAround = (masked: string, at: number): Array<{ open: number; close: number }> | null => {
  // The top-level blocks: their `{` and matching `}` (outside parentheses).
  const blocks: Array<{ open: number; close: number }> = [];
  let braces = 0;
  let parens = 0;
  let open = -1;
  for (let index = 0; index < masked.length; index += 1) {
    const char = masked[index];
    if (char === "(") parens += 1;
    else if (char === ")") parens = Math.max(0, parens - 1);
    else if (char === "{") {
      if (braces === 0 && parens === 0) open = index;
      braces += 1;
    } else if (char === "}") {
      braces -= 1;
      if (braces === 0 && open >= 0) {
        blocks.push({ open, close: index });
        open = -1;
      }
    }
  }
  const index = blocks.findIndex((block) => block.open < at && at < block.close);
  if (index === -1) return null;
  const between = (left: { close: number }, right: { open: number }) => masked.slice(left.close + 1, right.open);
  let start = index;
  while (start > 0 && /^\s*else\s+if\s*\([\s\S]*\)\s*$|^\s*else\s*$/.test(between(blocks[start - 1], blocks[start]))) start -= 1;
  let end = index;
  while (end + 1 < blocks.length && /^\s*else\s+if\s*\([\s\S]*\)\s*$|^\s*else\s*$/.test(between(blocks[end], blocks[end + 1]))) end += 1;
  // It starts with `if (…)`, and ends with a plain `else`.
  const lineStart = masked.lastIndexOf("\n", blocks[start].open) + 1;
  if (!/^\s*if\s*\(/.test(masked.slice(lineStart, blocks[start].open))) return null;
  if (end === start || !/^\s*else\s*$/.test(between(blocks[end - 1], blocks[end]))) return null;
  return blocks.slice(start, end + 1);
};

/** An arm needs the channel started from what came in, unless it first sets it without reading it. */
const needsStart = (arm: string, name: string): boolean => {
  const mention = new RegExp(`(?<![.\\w$])${name}(?![\\w$])`).exec(arm);
  if (!mention) return true;
  const at = mention.index;
  // `.set { x }`, `.tap { x }`: set, not read.
  if (/\.\s*(?:set|tap)\s*\{\s*$/.test(arm.slice(0, at))) return false;
  const lineStart = arm.lastIndexOf("\n", at) + 1;
  const after = arm.slice(at + name.length);
  const assigned = /^[ \t]*(?:def\s+)?$/.test(arm.slice(lineStart, at)) && /^\s*=(?!=)/.test(after);
  if (!assigned) return true;
  // `x = …` that reads x on its line (`x = x.mix(…)`) needs it.
  const rest = after.slice(0, after.indexOf("\n") === -1 ? undefined : after.indexOf("\n"));
  return new RegExp(`(?<![.\\w$])${name}(?![\\w$])`).test(rest.replace(/^\s*=/, ""));
};

const GROUP_MARK_LINE = /^\s*\/\/ N-WAVE group: ([A-Za-z_]\w*)\s*$/;
const GROUP_MARK_LINES = /^[ \t]*\/\/ N-WAVE group: [A-Za-z_]\w*[ \t]*\n/gm;

export const importNextflowScript = (original: string, options: ImportOptions = {}): ImportedCanvas => {
  // Groups N-WAVE wrote (#221): their steps back in the workflow, as nodes of their own.
  const inlined = inlineGroups(original, { files: options.files, path: options.path });
  modules = options.catalog?.modules ?? [];
  subworkflows = options.catalog?.subworkflows ?? [];
  // The project's own subworkflows: written out as their steps, each in its group.
  const placed = parseLayoutComment(inlined.source);
  const written = expandWorkflows(inlined.source, {
    files: options.files,
    path: options.path,
    keepsWhole: (name, item, path) =>
      placed.has(name) ||
      Boolean(path && isNfCoreComponent(path, item.name || name) && nfCoreDefinitionFor(path)) ||
      libraryWorkflowFor(name, item.text) !== null,
  });
  const source = written.source;
  const groupOfStep = new Map([...written.groups, ...inlined.groups]);
  const warnings: string[] = [];
  const items = topLevelItems(source);
  const layout = parseLayoutComment(source);
  const config = withoutGroupSelectors(
    [embeddedConfig(source), options.config ?? ""].filter(Boolean).join("\n"),
    new Set(groupOfStep.values()),
  );
  const settingsFor = configBlocks(config);
  const headerName = source.match(/^\s*\/\/\s*(.+)\n\/\/ Written by N-WAVE/)?.[1]?.trim() ?? null;

  /** Settings of the config that are expressions, which the nodes can't hold (see applyNfCoreConfig). */
  const settingsLeft = { count: 0 };
  /** nf-core steps the project has its own copy of: whether it fits them is decided once their edges are known. */
  const projectCopies = new Map<string, ProjectCopy & { name: string }>();
  const { files, inputs, scriptPath, inputFilesFor, rootPath, readLocalInclude, functionsCalled } = createProjectReader(options);
  /** Which file each included named workflow comes from. */
  const workflowFiles = new Map<string, string>();
  const params = new Map<string, string>();
  const includes = new Map<string, { name: string; path: string }>();
  const processes = new Map<string, string>();
  const namedWorkflows = new Map<string, TopLevelItem>();
  /** Includes from files that weren't imported: the names, by path. */
  const missingFiles = new Map<string, string[]>();
  let entry: TopLevelItem | null = null;
  const notes = readNotes(source);
  /** Code kept as written, with where it goes and where it was. */
  const kept: Array<{ placement: CodePlacement; start: number; text: string }> = [];
  const paramItems = new Map<string, TopLevelItem>();
  // Comments above code that is left out (a shebang, `nextflow.enable.dsl`) move to the next kept code.
  let carried: string[] = [];
  const keep = (item: TopLevelItem, text = item.text, placement: CodePlacement = entry ? "end" : "script") => {
    const comments = [...carried, ...item.comments].filter((comment) => !isNwaveComment(comment));
    carried = [];
    kept.push({ placement, start: item.start, text: [...comments, text].join("\n") });
  };
  /** Functions included from the project's files, by name. */
  const keptFunctions = new Set(items.filter((item) => item.kind === "function").map((item) => item.name));
  const keptImports = new Set(items.filter((item) => item.kind === "other" && /^import\s/.test(item.text)).map((item) => item.text));
  /** Names the script code sets, outside workflows (values a step can be given as written). */
  const scriptValues = new Set(
    items
      .filter((item) => item.kind === "other")
      .flatMap((item) => [...maskSource(withoutComments(item.text)).matchAll(/(?:^|[\s;{])(?:def\s+)?([A-Za-z_]\w*)\s*=(?!=)/g)].map((match) => match[1]))
      .filter((name) => name !== "params"),
  );
  /** Includes kept as they are (plugins, files not imported), by name and path. */
  const keptIncludes = new Set<string>();
  /** What the script includes from plugins itself. */
  const scriptPlugins = new Set(
    items
      .filter((item) => item.kind === "include")
      .flatMap((item) => readIncludeItem(item.text))
      .filter((include) => include.path.startsWith("plugin/"))
      .map((include) => include.alias),
  );
  for (const item of items) {
    if (item.kind === "params") {
      params.set(item.name, item.text.replace(/^params\.[\w.]+\s*=\s*/, "").trim());
      paramItems.set(item.name, item);
    } else if (item.kind === "include") {
      const unread: Array<{ name: string; alias: string }> = [];
      const included = readIncludeItem(item.text);
      for (const include of included) {
        // nf-core modules and subworkflows the catalog knows are nf-core nodes, even with their files in the project.
        const component = isNfCoreComponent(include.path, include.name);
        if (component && nfCoreDefinitionFor(rootPath(scriptPath, include.path))) {
          includes.set(include.alias, { name: include.name, path: nfCoreMain(rootPath(scriptPath, include.path)) });
          continue;
        }
        const local = readLocalInclude(scriptPath, include.path, include.name);
        if (local?.kind === "process") processes.set(include.alias, local.text);
        else if (local?.kind === "function") {
          // With the functions it calls: each once, however many includes need it. Included under
          // another name (`mappingKey as mappingKey_2`), it is defined under that name.
          const nameOf = (fn: TopLevelItem) => (fn.name === include.name ? include.alias : fn.name);
          const fresh = topLevelItems(local.text).filter((fn) => fn.kind === "function" && !keptFunctions.has(nameOf(fn)));
          for (const fn of fresh) keptFunctions.add(nameOf(fn));
          const definition = (fn: TopLevelItem) =>
            nameOf(fn) === fn.name ? fn.text : fn.text.replace(new RegExp(`^(def\\s+(?:[\\w<>,[\\]]+\\s+)?)${fn.name}(\\s*\\()`), `$1${nameOf(fn)}$2`);
          if (fresh.length > 0) kept.push({ placement: "script", start: item.start, text: fresh.map((fn) => [...fn.comments, definition(fn)].join("\n")).join("\n\n") });
          // Its file's Groovy imports, at the top: each once, and not those the script has.
          const imports = fresh.length > 0 ? local.imports.filter((line) => !keptImports.has(line)) : [];
          for (const line of imports) keptImports.add(line);
          if (imports.length > 0) kept.push({ placement: "script", start: -1, text: imports.join("\n") });
          const plugins = fresh.length > 0 ? local.plugins.filter((plugin) => !keptIncludes.has(`${plugin.alias}\n${plugin.path}`) && !scriptPlugins.has(plugin.alias)) : [];
          for (const plugin of plugins) keptIncludes.add(`${plugin.alias}\n${plugin.path}`);
          for (const plugin of plugins) {
            kept.push({ placement: "script", start: item.start, text: `include { ${plugin.name === plugin.alias ? plugin.name : `${plugin.name} as ${plugin.alias}`} } from '${plugin.path}'` });
          }
        }
        else if (local?.kind === "workflow") {
          namedWorkflows.set(include.alias, local.item);
          workflowFiles.set(include.alias, local.file);
        } else if (component) includes.set(include.alias, { name: include.name, path: nfCoreMain(rootPath(scriptPath, include.path)) });
        else unread.push(include);
      }
      // Plugins and files that weren't imported with the script: the include stays, calls stay code.
      // Each once: several of the project's files include the same plugin functions.
      const unseen = unread.filter((include) => !keptIncludes.has(`${include.alias}\n${included[0].path}`));
      for (const include of unread) keptIncludes.add(`${include.alias}\n${included[0].path}`);
      if (unseen.length > 0) {
        const path = included[0].path;
        const names = unseen.map((include) => (include.alias === include.name ? include.name : `${include.name} as ${include.alias}`));
        keep(item, unseen.length === included.length ? item.text : `include { ${names.join("; ")} } from '${path}'`, "script");
        if (!path.startsWith("plugin/")) missingFiles.set(path, [...(missingFiles.get(path) ?? []), ...names]);
      }
    } else if (item.kind === "process") processes.set(item.name, item.text);
    else if (item.kind === "workflow") {
      if (item.name) namedWorkflows.set(item.name, item);
      else entry = item;
    } else if (item.kind === "config") {
      // N-WAVE's settings comment: read as settings.
    } else if (/^#!/.test(item.text) || /^nextflow\.enable\.dsl\b/.test(item.text)) {
      carried.push(...item.comments);
    } else if (item.kind === "function" && /^nwave[A-Z]/.test(item.name)) {
      // N-WAVE's helper functions: the export writes them when the code calls them.
    } else keep(item, item.text, item.kind === "output" ? "end" : undefined);
  }
  if (missingFiles.size > 0) {
    // The project's other files: a script alone can't show what they hold.
    const names = [...new Set([...missingFiles.values()].flat())];
    const paths = [...missingFiles.keys()];
    const local = paths.some((path) => path.startsWith("."));
    warnings.push(
      `${names.join(", ")} ${names.length === 1 ? "is" : "are"} included from ${paths.join(", ")}, which ${paths.length === 1 ? "wasn't" : "weren't"} imported with the script; ${names.length === 1 ? "its call stays" : "their calls stay"} as code.${local ? ` To see ${names.length === 1 ? "its" : "their"} steps, import the whole project folder (or a .zip of it) instead of the script alone.` : ""}`,
    );
  }
  if (!entry && namedWorkflows.size > 0) {
    warnings.push("The script has no entry workflow (`workflow { … }`), so it has no steps to connect: it may be a module or subworkflow file meant to be included.");
  }

  const nodes: Node<NodeData>[] = [];
  const edges: Edge[] = [];
  const definitions: NodeDefinition[] = [];
  /** Channel variables and the node port each comes from. */
  const sources = new Map<string, Source>();
  /** Steps by the name the script calls them. */
  const steps = new Map<string, Node<NodeData>>();
  const usedParams = new Set(["outdir", "inputdir"]);

  const keys = new Map<string, string>();
  /** The group (subworkflow) the statement being read is written in, as expandWorkflows marks it. */
  let currentMark: string | null = null;
  /** The group of each node made from a marked statement. */
  const nodeMarks = new Map<string, string>();
  const addNode = (key: string, type: string, data: Partial<NodeData>, label: string): Node<NodeData> => {
    const placed = layout.get(key);
    // A channel set in several places (`if` arms) is a node in each: each with an id of its own.
    let id = nodeId(key);
    for (let count = 2; keys.has(id); count += 1) id = `${nodeId(key)}-${count}`;
    const node: Node<NodeData> = {
      id,
      type,
      position: placed ? { x: placed.x, y: placed.y } : { x: 0, y: 0 },
      data: { ...data, label: placed?.label ?? label } as NodeData,
    };
    nodes.push(node);
    keys.set(node.id, key);
    if (currentMark) nodeMarks.set(node.id, currentMark);
    else nodeMarks.delete(node.id);
    return node;
  };

  /** A value input's argument that is a channel of the workflow, by `nodeId|input`. */
  const valueSources = new Map<string, Source[]>();
  /** Of those, the ones connected however many places set them (code made for the argument). */
  const connectedValues = new Set<string>();
  /** A value input's argument that an if/else arm sets in a way that can't be connected. */
  const setInArms = new Set<string>();
  const connect = (from: Source, to: Node<NodeData>, targetHandle: string, order: number) => {
    edges.push({
      id: `e-${from.nodeId}.${from.port}-${to.id}.${targetHandle}-${edges.length}`,
      source: from.nodeId,
      sourceHandle: from.port,
      target: to.id,
      targetHandle,
      // The code makes this connection: the pipeline's authors chose it (connectionHints).
      data: {
        fromCode: true,
      ...(order > 0 || from.when || from.via || from.mixed
        ? {
              ...(order > 0 ? { order } : {}),
              ...(from.when ? { when: from.when } : {}),
              ...(from.when && from.whenAfter?.length ? { whenAfter: from.whenAfter } : {}),
              ...(from.via ? { via: from.via } : {}),
              ...(from.mixed ? { mixed: from.mixed } : {}),
          }
        : {}),
      },
    });
  };

  const entrySections = entry ? workflowSections(blockBody(entry.text)) : null;
  const isStepName = (name: string) => processes.has(name) || includes.has(name) || namedWorkflows.has(name);
  const sections = entrySections && { ...entrySections, main: joinOutputReferences(hoistStepCalls(joinOutputReferences(stepVariables(bracedStepCalls(entrySections.main, isStepName), isStepName)), isStepName)) };
  // Pipes through the workflow's steps, as the calls they make (`a | A | B` → `A(a)`, `B(A.out)`).
  const statements: Statement[] = gatherCollectors(
    (sections ? splitWorkflowStatements(sections.main) : []).flatMap((statement) => {
      const calls = expandPipe(statement.text, isStepName);
      return calls
        ? calls.map((text, index) => ({
            ...statement,
            text,
            comments: index === 0 ? statement.comments : statement.comments.filter((comment) => GROUP_MARK_LINE.test(comment)),
            blankBefore: index === 0 ? statement.blankBefore : false,
          }))
        : [statement];
    }),
    // N-WAVE's own inputs stay as they are.
    (text) => {
      const empty = text.trim().match(/^ch_(\w+) = channel\.empty\(\)$/);
      if (empty) return stringList(params.get(empty[1]) ?? "") !== null;
      return /^ch_\w+ = channel\.(?:fromList\(params\.|fromPath\(params\.|of\(nwaveInputFile\()/.test(text.trim());
    },
  );
  for (const placement of ["publish", "onComplete", "onError"] as const) {
    const code = dedent(sections?.[placement] ?? "").trim();
    if (code) kept.push({ placement, start: entry?.start ?? 0, text: code });
  }

  // Which variables later statements read, and how (as a whole call argument or otherwise).
  const knownVariables = new Set(statements.flatMap((statement) => definedNames(statement.text)));
  const readsOf = statements.map((statement) => usedNames(statement.text, knownVariables));
  // What the workflow's other sections read (publish:, ...): channels the main code must keep.
  const sectionReads = usedNames(
    kept.filter((code) => code.placement !== "script").map((code) => code.text).join("\n"),
    knownVariables,
  );

  // Processes and includes that only named workflows call belong to those workflows.
  const mainText = entry ? blockBody(entry.text) : "";
  const calledIn = namesCalledIn;
  const calledInMain = calledIn(mainText);
  const ownedByWorkflows = new Set<string>();
  const workflowCalls = new Map<string, Set<string>>();
  for (const [name, item] of namedWorkflows) {
    const calls = calledIn(blockBody(item.text));
    workflowCalls.set(name, calls);
    for (const called of calls) if (!calledInMain.has(called)) ownedByWorkflows.add(called);
  }
  /**
   * A workflow from one of the project's files, with what it uses from its
   * file's includes: local processes and workflows written in, nf-core
   * includes with paths from the project root.
   */
  const fileWorkflowSource = (file: string, item: TopLevelItem, seen = new Set<string>()): string => {
    const calls = calledIn(blockBody(item.text));
    const parts: string[] = [];
    const items = topLevelItems(files[file] ?? "");
    for (const other of items) {
      if (includesOfItem(other).length > 0) {
        for (const include of includesOfItem(other)) {
          if (!calls.has(include.alias)) continue;
          const local = readLocalInclude(file, include.path, include.name);
          if (local?.kind === "process") parts.push(include.alias === include.name ? local.text : local.text.replace(/^process\s+\w+/, `process ${include.alias}`));
          else if (local?.kind === "function") parts.push(local.text);
          else if (local?.kind === "workflow" && !seen.has(local.file + local.item.name)) {
            seen.add(local.file + local.item.name);
            parts.push(fileWorkflowSource(local.file, local.item, seen));
          } else if (!local) {
            parts.unshift(`include { ${include.name}${include.alias === include.name ? "" : ` as ${include.alias}`} } from '${rootPath(file, include.path)}'`);
          }
        }
      } else if (other.kind === "process" && calls.has(other.name)) parts.push(other.text);
      else if (other.kind === "workflow" && other.name && other !== item && calls.has(other.name) && !seen.has(file + other.name)) {
        seen.add(file + other.name);
        parts.push(fileWorkflowSource(file, other, seen));
      }
    }
    // Functions the workflow calls (and those they call), from its file.
    parts.push(...functionsCalled(file, calls));
    return [...parts, [...item.comments, item.text].join("\n")].join("\n\n");
  };

  const localWorkflowSource = (name: string): string => {
    const item = namedWorkflows.get(name) as TopLevelItem;
    const file = workflowFiles.get(name);
    if (file) {
      const source = fileWorkflowSource(file, item);
      // Included under another name: the workflow is called that.
      return item.name === name ? source : source.replace(new RegExp(`(\\bworkflow\\s+)${item.name}\\b`), `$1${name}`);
    }
    const calls = workflowCalls.get(name) ?? new Set<string>();
    const usedIncludes = [...includes.entries()]
      .filter(([alias]) => calls.has(alias))
      .map(([alias, include]) => `include { ${include.name}${alias === include.name ? "" : ` as ${alias}`} } from '${include.path}'`);
    const usedProcesses = [...processes.entries()].filter(([process]) => calls.has(process)).map(([, text]) => text);
    // Workflows it calls (from other files or this one), with what they need.
    const usedWorkflows = [...namedWorkflows.keys()].filter((other) => other !== name && calls.has(other)).map(localWorkflowSource);
    return [usedIncludes.join("\n"), ...usedProcesses, ...usedWorkflows, [...item.comments, item.text].join("\n")].filter(Boolean).join("\n\n");
  };

  /** The node port a reference (`ch_x`, `STEP.out.reads`) reads, if known. */
  const resolveReference = (reference: string): Source | null => {
    const text = reference.trim();
    if (sources.has(text)) return sources.get(text) ?? null;
    const output = text.match(/^([A-Za-z_]\w*)\.out(?:\.([A-Za-z_]\w*)|\[(\d+)\])?$/);
    if (!output) return null;
    const step = steps.get(output[1]);
    if (!step) return null;
    const ports = step.data.outputs ?? [];
    const port = output[2]
      ? (ports.find((candidate) => candidate.name === output[2]) ??
        ports.find((candidate) => {
          const stored = step.data.customNodeDefinition as StoredCustomNode | undefined;
          return stored?.outputs.find((out) => out.name === candidate.name)?.emit === output[2];
        }))
      : ports[output[3] ? Number(output[3]) : 0];
    return port ? { nodeId: step.id, port: port.name } : null;
  };

  /** Variables a step's call is assigned to whole (`x = STEP(…)`): the step, by its name. */
  const callResults = new Map<string, string>();
  /** Variables only defined to adapt a channel to the step reading them (N-WAVE writes these). */
  const glue = new Map<string, string>();
  /** Filter's selected files: `ch_x = <files>.filter { file -> file.name == '…' }`. */
  const selectedFiles = new Map<string, string>();
  /** Reference file params and the channel each is read into. */
  const fileParams = new Map<string, string>();

  /** Channels a branch's arms each set (`ch_aligned`): the outputs of both. */
  const branchSources = new Map<string, Source[]>();
  /** Channels set to `channel.empty()` right before a branch that adds to them (the start isn't a node). */
  const emptiedNames = new Set<string>();
  /** Channels an arm sets through operators (`x = a.mix(b).collect()`): their sources aren't all of them. */
  const reshaped = new Set<string>();
  /** The code an arm set each of those by, last (`labels = a.mix(b).collect()`). */
  const reshapedCode = new Map<string, string>();

  /** Arguments that mix channels into one, counted for their keys. */
  let mixCount = 0;
  /** The node ports an argument reads; null when it does more than adapt them. */
  const resolveArgument = (argument: string): Source[] | null => {
    const text = argument.trim();
    if (glue.has(text)) return resolveArgument(glue.get(text) as string);
    // A reference, or a channel a branch set (from each arm), named as the script named it.
    const resolve = (piece: string): Source[] | null => {
      const name = stripGlue(piece).trim();
      const set = branchSources.get(name);
      if (set) return set.map((source) => ({ ...source, via: source.via ?? name }));
      const reference = resolveReference(name);
      return reference ? [reference] : null;
    };
    const tuple = tupleGlueParts(text);
    const pieces = tuple ? tuple.flatMap((part) => splitMix(part)) : splitMix(stripGlue(text));
    const parts = pieces.map(resolve);
    if (!parts.every((entry): entry is Source[] => entry !== null)) return null;
    const all = parts.flat();
    // Channels mixed into one (`a.mix(b)`) are one connection to the step that reads them, as the
    // script passes one channel.
    if (tuple || pieces.length < 2) return all;
    mixCount += 1;
    const mixed = `mix-${mixCount}`;
    return all.map((source) => ({ ...source, mixed }));
  };

  /** Channel names the import made up, for code given inline as a step's argument. */
  const madeUpNames = new Set<string>();
  /** The code given inline as a step's argument, by its node: the step's name. */
  const argumentOf = new Map<string, string>();
  // Channel operator nodes, one per group of statements.
  const outputlessKeys = new Set<string>();
  let unlabeled = 0;
  const operatorFor = (group: Statement[], label: string | null, later: Array<{ variables: string[] }>) => {
    const defines = new Set(group.flatMap((statement) => definedNames(statement.text)));
    const readLater = new Set(later.flatMap((reads) => reads.variables));
    const inputs = new Map<string, Source[]>();
    const inputName = (reference: string) => {
      const name = reference.replace(/\.out\.?/, "_").replace(/\W+/g, "_").replace(/_+$/, "").toLowerCase();
      return name || "in";
    };
    let code = group
      .map((statement) => [...statement.comments.slice(label && statement === group[0] ? labelCommentIndex(statement.comments) + 1 : 0), outdent(statement.text, statement.column)].join("\n"))
      .join("\n");
    // Inputs: channels from outside the group; outputs: what later code reads.
    // Names inside `"${x}"` are code too.
    const masked = () => maskSource(code, { keepInterpolations: true });
    const replaceAll = (pattern: RegExp, replace: (match: RegExpExecArray) => string | null) => {
      const current = masked();
      const pieces: Array<[number, number, string]> = [];
      for (const match of current.matchAll(pattern)) {
        const replacement = replace(match as RegExpExecArray);
        if (replacement !== null) pieces.push([match.index ?? 0, (match.index ?? 0) + match[0].length, replacement]);
      }
      for (const [start, end, replacement] of pieces.reverse()) code = code.slice(0, start) + replacement + code.slice(end);
    };
    // `x.fastq` where `x = STEP(…)`: STEP's output by name, `STEP.out.fastq`.
    replaceAll(/(?<![.\w$])([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)(?![\w$])(?!\s*[({])/g, (match) => {
      const step = callResults.get(match[1]);
      // Still that call's (not set again since).
      if (!step || defines.has(match[1]) || sources.get(match[1])?.nodeId !== steps.get(step)?.id) return null;
      if (!resolveReference(`${step}.out.${match[2]}`)) return null;
      return `${step}.out.${match[2]}`;
    });
    replaceAll(/(?<![.\w])([A-Za-z_]\w*)\.out(?:\.([A-Za-z_]\w*)|(\[\d+\]))?(?!\w)/g, (match) => {
      // STEP.out.reads, or STEP.out followed by an operator (`.view()`).
      const full = resolveReference(match[0]);
      // An output the step's node doesn't have (`.out.versions` of a module whose catalog version has
      // `versions_gunzip`) stays as written: it isn't an operator on the first output.
      const operator = /^\s*[({]/.test(masked().slice((match.index ?? 0) + match[0].length));
      if (!full && match[2] && !operator) return null;
      const reference = full ?? resolveReference(`${match[1]}.out`);
      if (!reference) return null;
      const name = inputName(full ? match[0] : `${match[1]}.out`);
      inputs.set(name, [reference]);
      return full ? `input.${name}` : `input.${name}${match[2] ? `.${match[2]}` : (match[3] ?? "")}`;
    });
    // Outputs: what later code reads, and channels named like N-WAVE's (`ch_…`).
    const isOutput = (name: string) => readLater.has(name) || name.startsWith("ch_");
    const isParameter = closureParameterAt(masked());
    // Set first inside an `if` (or a closure), the channel would be unset when the
    // code there doesn't run: the code sets it to what it was before, first.
    const startedInArms = new Set<string>();
    for (const name of defines) {
      // One whose `channel.empty()` start went with the code: it starts so, where an arm may not set it.
      const emptied = !sources.has(name) && !branchSources.has(name) && emptiedNames.has(name);
      if (!sources.has(name) && !branchSources.has(name) && !emptied) continue;
      const current = masked();
      // Set by `x = …`, or by a chain's `.set { x }` (`.tap { x }`): whichever comes first.
      const firstSets = [
        new RegExp(`(?:^|\\n)[ \\t]*(?:def\\s+)?${name}\\s*=(?!=)`).exec(current),
        new RegExp(`\\.\\s*(?:set|tap)\\s*\\{\\s*${name}\\s*\\}`).exec(current),
      ].filter((found): found is RegExpExecArray => found !== null);
      if (firstSets.length === 0) continue;
      const first = firstSets.reduce((left, right) => (right.index < left.index ? right : left));
      const opened = current.slice(0, first.index);
      if ((opened.match(/\{/g) ?? []).length <= (opened.match(/\}/g) ?? []).length) continue;
      // Set in an if with an else: each arm starts it from what it was, where it needs it. Before the
      // if, the channel coming in would be read where the script reads it only in an arm (it may be
      // set only when that arm runs).
      const arms = emptied ? null : ifElseArmsAround(current, first.index + first[0].search(/\S/));
      if (arms) {
        for (const arm of [...arms].reverse()) {
          if (!needsStart(current.slice(arm.open + 1, arm.close), name)) continue;
          const indent = current.slice(arm.open + 1, arm.close).match(/\n([ \t]*)\S/)?.[1] ?? "    ";
          code = `${code.slice(0, arm.open + 1)}\n${indent}${name} = ${STARTED_FROM}${name}${code.slice(arm.open + 1)}`;
        }
        startedInArms.add(name);
        continue;
      }
      code = `${name} = ${emptied ? "channel.empty()" : name}\n${code}`;
    }
    // A channel the code sets that already came from outside it (`v = v.mix(…)`,
    // `if (…) { v = v.map { … } }`): read where it is first set, or before, it is
    // the channel as it was before.
    const readsBefore = (() => {
      const current = masked();
      const before = new Map<string, (at: number) => boolean>();
      for (const name of defines) {
        if (!sources.has(name) && !branchSources.has(name) && !emptiedNames.has(name)) continue;
        const first = new RegExp(`(?:^|\\n)[ \\t]*(?:def\\s+)?${name}\\s*=(?!=)\\s*`).exec(current);
        if (!first) {
          // `x.map { … }.set { x }`: set where the chain ends; read before that, it is the channel coming in.
          const setAt = new RegExp(`\\.\\s*(?:set|tap)\\s*\\{\\s*${name}\\s*\\}`).exec(current);
          if (setAt) before.set(name, (at) => at < setAt.index);
          continue;
        }
        const set = first.index + first[0].search(/\w/);
        const end = first.index + first[0].length;
        // What the assignment reads (`x = f(x)`, `x = x.map { … }`) is the value before it: to where its statement ends.
        let stop = end;
        for (let depth = 0; stop < current.length; stop += 1) {
          const char = current[stop];
          if (char === "(" || char === "[" || char === "{") depth += 1;
          else if (char === ")" || char === "]" || char === "}") depth -= 1;
          else if (char === "\n" && depth <= 0) {
            const next = current.slice(stop + 1).match(/^[ \t]*(\S)/)?.[1] ?? "";
            const last = current.slice(end, stop).trimEnd().slice(-1);
            if (!/[.?:|&+*-]/.test(next) && !/[=+.,(|&?:*-]/.test(last)) break;
          }
        }
        before.set(name, (at) => at < set || (at >= end && at < stop));
      }
      return before;
    })();
    replaceAll(/(?<![.\w])([A-Za-z_]\w*)(?![\w(])/g, (match) => {
      const name = match[1];
      // `key: value` in a map or named argument, or a `branch` label: the key is not the variable.
      const at = match.index ?? 0;
      const current = masked();
      if (/^[ \t]*:(?!:)/.test(current.slice(at + name.length)) && /(?:[[(,]|^|\n)\s*$/.test(current.slice(0, at))) return null;
      // A closure's own parameter of that name.
      if (isParameter(name, at)) return null;
      if (defines.has(name) && !readsBefore.get(name)?.(at)) return isOutput(name) ? `output.${name}` : `local.${name}`;
      // A channel a branch set: from each arm (and from before it, where an arm left it).
      const references = branchSources.get(name)?.map((source) => ({ ...source, via: source.via ?? name })) ?? (sources.has(name) ? [sources.get(name) as Source] : []);
      // Code that adds to a channel nothing has added to yet (its `channel.empty()` start went with the branch).
      if (references.length === 0) return defines.has(name) && emptiedNames.has(name) ? "channel.empty()" : null;
      // Read before the block sets it again: the input is what it was before (ports have names of their own).
      const port = defines.has(name) ? `${name}_before` : name;
      inputs.set(port, references);
      return `input.${port}`;
    });
    // The arms' starts read the channel as it came in.
    for (const name of startedInArms) {
      const references = branchSources.get(name)?.map((source) => ({ ...source, via: source.via ?? name })) ?? (sources.has(name) ? [sources.get(name) as Source] : []);
      if (references.length === 0) continue;
      inputs.set(`${name}_before`, references);
      code = code.split(`${STARTED_FROM}${name}`).join(`input.${name}_before`);
    }
    const outputs = [...defines].filter(isOutput);
    // Named like the export names it in the layout line: its first output, else its label.
    if (outputs.length === 0 && label === null) unlabeled += 1;
    // Without a name of its own (a comment, a channel the script named), the
    // code names it: its operators; and what the first is given is its subtitle.
    const summary = summarizeChannelCode(code);
    // Code that makes no channel (checks, logging): named by its first comment, else by what it calls first.
    const described = outputs.length === 0 && label === null && !summary ? describeCode(code) : null;
    const key = outputs[0] ?? uniqueName(lowerSnake(label ?? summary?.label ?? described ?? `ch_channels_${unlabeled}`) || "channels", outputlessKeys);
    const named = label !== null || outputs.some((name) => !madeUpNames.has(name));
    const subtitle = !summary ? "Channel code" : named ? [summary.label, summary.subtitle].filter(Boolean).join(" · ") : summary.subtitle || "Channel code";
    const node = addNode(
      key,
      "channelOperator",
      {
        subtitle,
        channelOperatorTemplate: "custom",
        channelOperatorCode: code,
        inputs: [...inputs.keys()].map((name) => ({ name, label: name, isConnectable: true })),
        outputs: outputs.map((name) => ({ name, label: name, isConnectable: true })),
        channelNames: Object.fromEntries(outputs.map((name) => [name, name])),
        channelLocalsAsWritten: true,
      },
      label ?? (named ? undefined : summary?.label) ?? described ?? key,
    );
    for (const [name, references] of inputs) for (const reference of references) connect(reference, node, name, 0);
    for (const name of outputs) {
      sources.set(name, { nodeId: node.id, port: name });
      branchSources.delete(name);
    }
  };

  /**
   * A step argument that is channel code (`channel.fromPath('*.txt')`,
   * `ch.map { … }`): a channel operator that feeds the step.
   */
  const argumentOperator = (stepName: string, port: string, argument: string): Source[] | null => {
    const literal = settingValue(argument);
    if (typeof literal !== "string" || unquote(argument) !== null || /^\[[\s[\]:,]*\]$/.test(argument.trim())) return null;
    const variable = `ch_${stepName.toLowerCase()}_${port}`.replace(/\W+/g, "_");
    // A variable the script only names it by (`ch_x = f(y)`, then `STEP(ch_x)`, as an export writes it): what it is.
    let text = argument.trim();
    for (let steps = 0; steps < 16 && /^[A-Za-z_]\w*$/.test(text) && glue.has(text); steps += 1) text = String(glue.get(text)).trim();
    if (text === variable) return null;
    madeUpNames.add(variable);
    const before = nodes.length;
    operatorFor([{ text: `${variable} = ${text}`, comments: [], column: 0 }], null, [{ variables: [variable] }]);
    if (nodes.length === before) return null;
    const made = sources.get(variable) as Source;
    argumentOf.set(made.nodeId, stepName);
    return [made];
  };

  /** Whether an argument reads a channel of the workflow (a variable, a step's output): not `channel.value('x')`. */
  const readsWorkflowChannel = (argument: string): boolean => {
    const reads = usedNames(argument, new Set([...sources.keys(), ...glue.keys(), ...branchSources.keys()]));
    return reads.variables.length > 0 || reads.outputs.some((output) => steps.has(output.step));
  };

  /** Whether an argument is a channel (a channel variable, a step's output, channel code). */
  const readsChannel = (argument: string): boolean => {
    if (resolveArgument(argument)) return true;
    if (/(?<![.\w])[Cc]hannel\./.test(maskSource(argument))) return true;
    // A channel operator applied (`x.map { … }`, `x.first()`): only channels have them.
    if (CHANNEL_OPERATOR_CALL.test(maskSource(argument))) return true;
    const reads = usedNames(argument, new Set([...sources.keys(), ...glue.keys(), ...branchSources.keys()]));
    return reads.variables.length > 0 || reads.outputs.some((output) => steps.has(output.step));
  };

  // The values params are declared with, as settings.
  const paramValue = (name: string): string | undefined => params.get(name);

  /** Calls whose inputs couldn't all be read (a branch with one stays code). */
  let incompleteCalls = 0;
  const step = (name: string, args: string[], statementText: string, key = name): boolean => {
    const local = processes.get(name);
    const include = includes.get(name);
    const named = namedWorkflows.get(name);
    let node: Node<NodeData>;
    if (named) {
      const library = libraryWorkflowFor(name, named.text);
      if (library) {
        node = addNode(key, "process", JSON.parse(JSON.stringify(createNodeDefinitionFromCustomNode(library).defaults)), name);
      } else {
        // A workflow only this script has: its code, with the processes and includes only it uses.
        const source = localWorkflowSource(name);
        const channels = new Set(args.flatMap((argument, index) => (readsChannel(argument) ? [index] : [])));
        const parsed = takesByCall(parseCustomNodeSource(source), channels);
        const stored = createStoredCustomNode(
          { label: name, description: "Imported from a Nextflow script.", icon: "Workflow", source },
          parsed,
          { inputs: parsed.inputs, outputs: parsed.outputs },
        );
        const workflow: StoredCustomNode = { ...stored, id: `local-${name.toLowerCase()}`, processType: `local_${name.toLowerCase()}`, ...EMBEDDED_DATES };
        node = addNode(key, "process", JSON.parse(JSON.stringify(createNodeDefinitionFromCustomNode(workflow).defaults)), name);
      }
    } else if (local) {
      const channels = new Set(args.flatMap((argument, index) => (readsChannel(argument) ? [index] : [])));
      // N-WAVE builds a tuple from its files (glue code); hand-written code passes the tuples.
      const isTupleGlue = (argument: string) => tupleGlueParts(glue.get(argument.trim()) ?? argument) !== null;
      const wholeTuples = new Set([...channels].filter((index) => !isTupleGlue(args[index])));
      // A value as written (a list placeholder, a quoted name) where the process takes files.
      const givenValues = new Map(
        args.flatMap((argument, index) => (!channels.has(index) && isWrittenValue(argument, scriptValues) ? [[index, argument.trim()] as [number, string]] : [])),
      );
      const made = stepForProcess(name, local, channels, wholeTuples, givenValues);
      node = addNode(key, made.type, made.data, name);
    } else if (include) {
      const definition = nfCoreDefinitionFor(include.path);
      if (!definition) {
        // Not in the catalog: the include stays, and the call stays code.
        warnings.push(`${name} is included from ${include.path}, which isn't in N-WAVE's nf-core catalog; its call stays as code.`);
        kept.push({
          placement: "script",
          start: 0,
          text: `include { ${include.name === name ? name : `${include.name} as ${name}`} } from '${include.path}'`,
        });
        includes.delete(name);
        return false;
      }
      if (!definitions.some((known) => known.id === definition.id)) definitions.push(definition);
      const data: Partial<NodeData> = JSON.parse(JSON.stringify(definition.defaults ?? {}));
      node = addNode(key, definition.type, data, name);
      settingsLeft.count += applyNfCoreConfig(node, name, settingsFor, written.callPaths.get(name) ?? [name], (param) => params.has(param), options.configAsWritten === true);
      const copy = projectCopyOf(include.path, files);
      if (copy) projectCopies.set(node.id, { ...copy, name });
    } else {
      return false;
    }
    steps.set(name, node);
    const before = { nodes: nodes.length - 1, edges: edges.length };
    // The code calls the project's copy, which takes other inputs than the catalog's version, or
    // reads an output only the copy has (`STEP.out.bai`): the step runs the project's copy, as written.
    const copy = projectCopies.get(node.id);
    const readsOwnOnly =
      copy?.emits != null &&
      [...source.matchAll(new RegExp(`(?<![\\w.$])${name}\\s*\\.\\s*out\\s*\\.\\s*([A-Za-z_]\\w*)`, "g"))].some(
        (match) => (copy.emits as string[]).includes(match[1]) && !copy.catalogEmits.includes(match[1]),
      );
    const ownFirst =
      copy && include && !local && ((!copy.inputsMatch && copy.inputCount === args.length) || readsOwnOnly) ? readLocalInclude(scriptPath, include.path, include.name) : null;
    if ((ownFirst?.kind === "process" || ownFirst?.kind === "workflow") || !wireStep(node, args, name)) {
      // A module the project has its own copy of, called as that version is
      // (not as the catalog's): the process from the project's file.
      const own = include && !local ? readLocalInclude(scriptPath, include.path, include.name) : null;
      const undo = () => {
        const removed = new Set(nodes.splice(before.nodes).map((made) => made.id));
        edges.splice(before.edges);
        for (const id of removed) {
          keys.delete(id);
          projectCopies.delete(id);
        }
        for (const [variable, from] of sources) if (removed.has(from.nodeId)) sources.delete(variable);
        steps.delete(name);
        includes.delete(name);
      };
      if (own?.kind === "process") {
        undo();
        processes.set(name, own.text);
        return step(name, args, statementText, key);
      }
      if (own?.kind === "workflow") {
        // A subworkflow's own copy: one step with its code, as the project has it.
        undo();
        namedWorkflows.set(name, own.item);
        workflowFiles.set(name, own.file);
        return step(name, args, statementText, key);
      }
      incompleteCalls += 1;
      warnings.push(`The inputs of ${name} couldn't all be read: \`${statementText.replace(/\s+/g, " ").slice(0, 120)}\`.`);
    }
    return true;
  };

  /** Connect a step's arguments to its ports; settings from literal arguments. */
  const wireStep = (node: Node<NodeData>, args: string[], stepName: string): boolean => {
    let complete = true;
    const data = node.data;
    // nf-core modules: one argument per input group. (The node has its module's
    // id; its definition may not be registered yet, the import brings it.)
    const moduleId = String(data.nwaveNfCoreModuleId ?? "");
    const groups = (moduleId && !moduleId.includes("subworkflows") ? (catalogGroups(moduleId) ?? []) : []) as NfCoreModuleInputGroup[];
    if (groups.length > 0) {
      const values: Record<string, unknown> = { ...((data.nfcoreValues as Record<string, unknown>) ?? {}) };
      const expressions = new Set((data.nfcoreExpressions as string[] | undefined) ?? []);
      // The first input with files, passed as an empty placeholder.
      let emptyFirst = false;
      let connectedBefore = false;
      const whole = new Set<string>();
      [...groups]
        .sort((left, right) => left.argumentIndex - right.argumentIndex)
        .forEach((group, index) => {
          const argument = args[index];
          if (argument === undefined) return;
          const items = getGroupItems(group);
          const paths = items.filter((item) => item.kind === "path");
          const vals = items.filter((item) => item.kind === "val");
          // A placeholder for nothing connected: `[]`, `[[:], [], …]`. For the
          // first input with files, the step is called without it on purpose
          // (`BBMAP_BBSPLIT([[:], []], …)` only builds the index): the export calls it so too.
          if (/^\[[\s[\]:,]*\]$/.test(argument.trim()) && paths.length > 0) {
            if (!emptyFirst && !connectedBefore) emptyFirst = true;
            return;
          }
          if (paths.length > 0) connectedBefore = true;
          if (paths.length === 0) {
            const trimmed = argument.trim();
            const parts = /^\[[\s\S]*\]$/.test(trimmed) && !/^\[\s*:?\s*\]$/.test(trimmed) ? splitArguments(trimmed.slice(1, -1)) : null;
            if (items.some((item) => item.kind === "meta")) {
              if (parts && parts.length === items.length) {
                // `[[:], ids]`: each value its part.
                items.forEach((item, position) => {
                  if (item.kind === "val") setValue(values, expressions, item.name, parts[position]);
                });
                return;
              }
              // The whole tuple as one expression (a channel of them): written back as it is, as
              // its first value (`PRIDEPY_DOWNLOADFILE(ch_files)` for `tuple val(meta), val(name), val(accession)`).
              if (vals.length > 0) whole.add(vals[0].name);
            }
            const one = whole.has(vals[0]?.name ?? "") ? vals.slice(0, 1) : vals;
            for (const item of one) setValue(values, expressions, item.name, argument);
            // A variable: the channel it is, if the value can't be written as code (keepWritableExpressions).
            // (Not one made by operators, `x.mix(y).collect()`: followed to its sources, it would lose them.)
            const variable = argument.trim();
            const sources = one.length === 1 && /^[A-Za-z_]\w*$/.test(variable) && !glue.has(variable) && !reshaped.has(variable) ? resolveArgument(variable) : null;
            const itself = sources?.every((source) => source.via === variable || source.port === variable);
            // Channel code (`ch_reads.fastqdl` from a branch, `ch.map { … }.collect()`): connected through
            // a node with that code, as a file input is.
            // A variable an arm set by channel code (`labels = a.mix(b).collect()`) where this arm reads it: that code.
            const armCode = one.length === 1 && reshaped.has(variable) && reshapedCode.has(variable) && currentSources(variable).every((source) => !source.when) ? reshapedCode.get(variable) : undefined;
            const split =
              one.length === 1 && armCode !== undefined
                ? argumentOperator(stepName, vals[0].name, armCode)
                : one.length === 1 && !sources && !/^[A-Za-z_]\w*$/.test(variable) && !/^\s*["']/.test(variable) && readsWorkflowChannel(variable)
                  ? argumentOperator(stepName, vals[0].name, variable)
                  : null;
            if (split) {
              valueSources.set(`${node.id}|${vals[0].name}`, split);
              connectedValues.add(`${node.id}|${vals[0].name}`);
            } else if (sources && sources.length > 0 && itself) {
              valueSources.set(`${node.id}|${vals[0].name}`, sources);
              // A channel of whole tuples, one per sample, as a file input's: connected.
              if (whole.has(vals[0].name)) connectedValues.add(`${node.id}|${vals[0].name}`);
            }
            // Set in an if/else arm: read by its name, it would be one arm's value only.
            else if (branchSources.has(variable) || reshaped.has(variable)) setInArms.add(`${node.id}|${vals[0].name}`);
            return;
          }
          const read = resolveArgument(argument);
          // Code given as the argument (`UNTAR(prepare(ch))`): a node of its own, its channel given as it is.
          const resolved = read ?? (paths.length === 1 ? argumentOperator(stepName, paths[0].name, argument) : null);
          if (!resolved) {
            complete = false;
            return;
          }
          const edgesBefore = edges.length;
          resolved.forEach((from, position) => {
            const port = paths.length === 1 ? paths[0].name : paths[position]?.name;
            if (port) connect(from, node, port, paths.length === 1 ? position : 0);
          });
          // One channel given whole, as it is, to an input of one file (with its meta): the export passes
          // it on as written (what the script's code makes, N-WAVE can't tell).
          let given = argument.trim();
          for (let steps = 0; steps < 16 && /^[A-Za-z_]\w*$/.test(given) && glue.has(given); steps += 1) given = String(glue.get(given)).trim();
          const passedAsIs = read === null || /^[A-Za-z_][\w.]*$/.test(given.replace(/\.first\(\)$/, ""));
          if (paths.length === 1 && resolved.length === 1 && passedAsIs && edges.length === edgesBefore + 1) {
            const made = edges[edges.length - 1];
            // With `.first()` when the script took the first item (as an export writes it).
            made.data = { ...(made.data ?? {}), asWritten: /\.first\(\)$/.test(given) ? "first" : true };
          }
        });
      if (Object.keys(values).length > 0) node.data = { ...node.data, nfcoreValues: values };
      if (expressions.size > 0) node.data = { ...node.data, nfcoreExpressions: [...expressions] };
      if (emptyFirst) node.data = { ...node.data, nfcoreWithoutPrimary: true };
      if (whole.size > 0) node.data = { ...node.data, nfcoreWholeArguments: [...whole] };
      return complete;
    }
    // nf-core subworkflows: channel takes are ports, value takes settings.
    const takes = subworkflowTakes(String(data.nwaveNfCoreModuleId ?? ""));
    if (takes) {
      const values: Record<string, unknown> = { ...((data.nfcoreValues as Record<string, unknown>) ?? {}) };
      const expressions = new Set((data.nfcoreExpressions as string[] | undefined) ?? []);
      takes.forEach((take, index) => {
        const argument = args[index];
        if (argument === undefined) return;
        if (take.kind === "value") {
          setValue(values, expressions, take.name, argument);
          return;
        }
        // Its placeholder: nothing connected.
        if (normalize(argument) === normalize(String(take.defaultValue)) || /^channel\.(value|empty)\(/i.test(argument.trim())) return;
        const resolved = resolveArgument(argument) ?? argumentOperator(stepName, take.name, argument);
        if (!resolved) {
          complete = false;
          return;
        }
        resolved.forEach((from, position) => {
          connect(from, node, take.name, position);
        });
      });
      if (Object.keys(values).length > 0) node.data = { ...node.data, nfcoreValues: values };
      if (expressions.size > 0) node.data = { ...node.data, nfcoreExpressions: [...expressions] };
      return complete;
    }
    const stored = data.customNodeDefinition as StoredCustomNode | undefined;
    if (stored) {
      const values: Record<string, unknown> = { ...((data.customNodeValues as Record<string, unknown>) ?? {}) };
      // `x.collect()` (or a channel set to one): all of x's files to one task, as the step's input collects.
      const collected = new Set<string>();
      const collects = (text: string, seen = new Set<string>()): boolean => {
        const trimmed = text.trim();
        if (/\.collect\(\)$/.test(trimmed)) return true;
        const next = glue.get(trimmed);
        return next !== undefined && !seen.has(trimmed) && collects(next, seen.add(trimmed));
      };
      (stored.arguments ?? []).forEach((argument, index) => {
        const text = args[index];
        if (text === undefined) return;
        if (argument.kind === "val") {
          const literal = settingValue(text);
          const isLiteral = typeof literal !== "string" || unquote(text) !== null;
          if (!isLiteral && stored.id.startsWith("local-")) {
            // `params.word`, `channel.value(…)`: written back as it is.
            const input = stored.inputs.find((candidate) => candidate.name === argument.name);
            if (input) input.settingType = "expression";
            values[argument.name] = text.trim();
            return;
          }
          // `true`, `3`: a step of the project's own files gets a setting of
          // that type, or the export would write the text 'true' (which
          // Groovy reads as true, also for 'false').
          const input = stored.id.startsWith("local-")
            ? stored.inputs.find((candidate) => candidate.name === argument.name)
            : undefined;
          if (input && typeof literal !== "string" && (input.settingType ?? "text") === "text") {
            input.settingType =
              typeof literal === "boolean" ? "boolean" : Number.isInteger(literal) ? "integer" : "float";
          }
          values[argument.name] = String(literal);
          return;
        }
        const resolved =
          resolveArgument(text.replace(/\.collect\(\)$/, "")) ??
          (argument.kind === "path" ? argumentOperator(stepName, argument.name, text) : null);
        if (!resolved) {
          complete = false;
          return;
        }
        if (argument.kind === "path" && collects(text)) collected.add(argument.name);
        const pathFields = argument.fields.filter((field) => field.kind === "path");
        resolved.forEach((from, position) => {
          const port = argument.kind === "path" ? argument.name : pathFields[position]?.name;
          if (port) connect(from, node, port, argument.kind === "path" ? position : 0);
        });
      });
      node.data = {
        ...node.data,
        ...(collected.size > 0 && {
          customNodeDefinition: {
            ...stored,
            inputs: stored.inputs.map((input) => (collected.has(input.name) ? { ...input, collect: true } : input)),
          },
        }),
        customNodeValues: values,
        customNodeValueInputs: stored.inputs.filter((input) => input.kind === "val"),
      };
      return complete;
    }
    // Subworkflow takes, N-WAVE steps: arguments in input order.
    const inputs = (data.inputs ?? []) as PortData[];
    args.forEach((argument, index) => {
      const port = inputs[index]?.name ?? inputs[0]?.name;
      if (!port) return;
      const resolved = resolveArgument(argument) ?? argumentOperator(stepName, port, argument);
      if (!resolved) {
        // Value takes of a subworkflow: settings.
        if (index > 0 || inputs.length === 0) return;
        complete = false;
        return;
      }
      resolved.forEach((from, position) => {
        connect(from, node, port, position);
      });
    });
    return complete;
  };

  // Input nodes N-WAVE writes.
  const recognizeInput = (statement: Statement): boolean => {
    const text = statement.text.trim();
    const fileInput = text.match(
      /^(ch_\w+) = channel\.fromList\(params\.(\w+)\)\s*\.map \{ name -> file\("\$\{params\.inputdir\}\/\$\{name\}", checkIfExists: true\) \}$/,
    );
    const emptyInput = text.match(/^(ch_\w+) = channel\.empty\(\)$/);
    if (fileInput || (emptyInput && stringList(paramValue(emptyInput[1].slice(3)) ?? "") !== null)) {
      const variable = (fileInput ?? emptyInput)?.[1] as string;
      const param = fileInput ? fileInput[2] : variable.slice(3);
      const files = stringList(paramValue(param) ?? "[]") ?? [];
      usedParams.add(param);
      const node = addNode(
        variable,
        "fileInput",
        {
          ...definitionDefaults("fileInput"),
          ...inputFilesFor(files),
        },
        param === "files" ? "File Input" : param,
      );
      sources.set(variable, { nodeId: node.id, port: FILE_INPUT_OUTPUT });
      return true;
    }
    const sheet = isNwaveSamplesheet(text) ? text.match(/^(ch_\w+) = channel\.fromPath\(params\.(\w+), checkIfExists: true\)\s*\.splitCsv\(/) : null;
    if (sheet) {
      const reads = [...(text.match(/def reads = \[(.*?)\]\.findAll/)?.[1] ?? "").matchAll(/row\['([^']*)'\]/g)].map((match) => match[1]);
      const id = text.match(/\[id: row\['([^']*)'\]/)?.[1] ?? "sample";
      const fileName = (unquote((paramValue(sheet[2]) ?? "").replace(/^"\$\{params\.inputdir\}\//, "'").replace(/"$/, "'")) ?? "samplesheet.csv");
      usedParams.add(sheet[2]);
      const node = addNode(
        sheet[1],
        "samplesheet",
        {
          ...definitionDefaults("samplesheet"),
          samplesheet: inputs[fileName] && !inputs[fileName].encoding ? inputs[fileName].content : "",
          subtitle: inputs[fileName] ? "Samplesheet from the project" : "Upload the samplesheet again",
          samplesheetFileName: fileName,
          samplesheetMapping: { idColumn: id, read1Column: reads[0] ?? "fastq_1", read2Column: reads[1] ?? "" },
        },
        sheet[2] === "samplesheet" ? "Samplesheet" : sheet[2],
      );
      sources.set(sheet[1], { nodeId: node.id, port: "samples" });
      return true;
    }
    const reference = text.match(/^(ch_\w+) = channel\.of\(nwaveInputFile\(params\.(\w+)\)\)$/);
    if (reference && params.has(reference[2])) {
      fileParams.set(reference[2], reference[1]);
      return true;
    }
    return false;
  };

  // Glue: variables only read as whole step arguments, holding only adapting code.
  statements.forEach((statement, index) => {
    const defined = definedNames(statement.text);
    if (defined.length !== 1) return;
    const value = statement.text.replace(/^\s*[A-Za-z_]\w*\s*=\s*/, "");
    const laterUses = readsOf.slice(index + 1).filter((reads) => reads.variables.includes(defined[0]));
    if (laterUses.length === 0) return;
    const asArgument = statements.slice(index + 1).every((later) => {
      if (!usedNames(later.text, new Set(defined)).variables.length) return true;
      const call = callOf(later.text);
      return Boolean(call) && splitArguments(call?.args ?? "").includes(defined[0]);
    });
    const glueLike =
      tupleGlueParts(value) !== null ||
      (stripGlue(value) !== value.trim() && splitMix(stripGlue(value)).every((part) => /^[A-Za-z_]\w*(\.out(\.\w+)?)?$/.test(stripGlue(part)))) ||
      /\.filter \{ file -> file\.name == '/.test(value);
    if (asArgument && glueLike && !/\.filter \{ file -> file\.name == '/.test(value)) glue.set(defined[0], value);
    if (asArgument && /\.filter \{ file -> file\.name == '/.test(value)) selectedFiles.set(defined[0], value);
  });

  // A Parameters node holds the params the steps read, reference files as its outputs.
  const parametersPending = () => {
    const parameters: WorkflowParameter[] = [];
    for (const [name, value] of params) {
      if (usedParams.has(name) || name.includes(".")) continue;
      const file = fileParams.has(name);
      const item = paramItems.get(name);
      if (!file && item && !isLiteral(value)) {
        // Set from code (`"${projectDir}/data"`, `null`, a list): kept as written.
        keep(item, item.text, "script");
        continue;
      }
      const setting = settingValue(value);
      parameters.push({
        name,
        type: file ? "file" : typeof setting === "boolean" ? "boolean" : typeof setting === "number" ? "number" : "text",
        value: String(setting),
      });
    }
    return parameters;
  };

  // Inputs first: steps read them.
  for (const statement of statements) recognizeInput(statement);
  const parameterList = parametersPending();
  if (parameterList.length > 0) {
    const node = addNode(
      "params",
      "parameters",
      {
        ...definitionDefaults("parameters"),
        parameters: parameterList,
        subtitle: `${parameterList.length} parameter${parameterList.length === 1 ? "" : "s"}`,
        outputs: parameterList
          .filter((parameter) => parameter.type === "file")
          .map((parameter) => ({ name: parameter.name, label: parameter.name, isConnectable: true })),
      },
      "Parameters",
    );
    for (const [param, variable] of fileParams) sources.set(variable, { nodeId: node.id, port: param });
  }
  // Branches (if / else if / else, and switch read as one): a Branch node,
  // each arm's steps, channel code and nested branches in it. A block that
  // can't be one (a loop in it, a step called twice in an arm, no step called
  // anywhere in it) stays code, as it is.
  const stepNames = (name: string) => processes.has(name) || includes.has(name) || namedWorkflows.has(name);
  const LOOP = /^(?:for|while)\s*\(/;
  /** Every name the workflow assigns, at any depth (for what code reads). */
  const assignedAnywhere = new Set([...maskSource(mainText).matchAll(/^\s*([A-Za-z_]\w*)\s*=(?!=)/gm)].map((match) => match[1]));
  for (const name of knownVariables) assignedAnywhere.add(name);
  /** A loop among a branch's statements, at any depth of branches (one in an operator's closure isn't). */
  const loopInBranch = (text: string): boolean => {
    const chain = readConditionalChain(text);
    return [...(chain?.bodies ?? []), chain?.elseBody ?? ""].some((body) =>
      splitWorkflowStatements(body).some((entry) => {
        const trimmed = entry.text.trim();
        return LOOP.test(trimmed) || (readConditionalChain(trimmed) !== null && loopInBranch(trimmed));
      }),
    );
  };
  const branchChain = (text: string): ConditionalChain | null => {
    const chain = readConditionalChain(text);
    if (!chain) return null;
    let calls = 0;
    const armOk = (body: string): boolean => {
      const called = new Set<string>();
      return splitWorkflowStatements(body).every((entry) => {
        const trimmed = entry.text.trim();
        if (LOOP.test(trimmed)) return false;
        if (readConditionalChain(trimmed)) {
          // A nested branch; an if of code alone stays code in the arm.
          if (branchChain(trimmed)) calls += 1;
          return !loopInBranch(trimmed);
        }
        const call = callOf(trimmed);
        if (call && stepNames(call.name)) {
          if (called.has(call.name)) return false;
          called.add(call.name);
          calls += 1;
        }
        return true;
      });
    };
    return [...chain.bodies, chain.elseBody ?? ""].every(armOk) && calls > 0 ? chain : null;
  };
  /** `v = v.mix(a, b)`: the arm adds to v. */
  const addsTo = (text: string): { name: string; args: string[] } | null => {
    const match = text.match(/^([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\s*\.mix\(([\s\S]*)\)$/);
    return match && match[1] === match[2] ? { name: match[1], args: splitArguments(match[3]) } : null;
  };
  /** The channels a branch's arms set (at any depth), and those its code reads otherwise. */
  const branchUse = (chain: ConditionalChain) => {
    const writes = new Set<string>();
    const reads = new Set<string>();
    const scan = (body: string) => {
      for (const entry of splitWorkflowStatements(body)) {
        const trimmed = entry.text.trim();
        const nested = readConditionalChain(trimmed);
        if (nested) {
          [...nested.bodies, nested.elseBody ?? ""].forEach(scan);
          continue;
        }
        const adds = addsTo(trimmed);
        const defined = definedNames(trimmed);
        for (const name of defined) writes.add(name);
        const right = adds ? adds.args.join(", ") : defined.length > 0 ? trimmed.replace(/^[^=]*=/, "") : trimmed;
        for (const name of usedNames(right, assignedAnywhere).variables) reads.add(name);
      }
    };
    [...chain.bodies, chain.elseBody ?? ""].forEach(scan);
    return { writes, reads };
  };
  /** `v = channel.empty()` right before a branch that sets v without reading it: the branch's. */
  const emptiedForBranch = (list: Statement[], index: number, name: string): boolean => {
    const touches = new RegExp(`(?<![.\\w])${name}(?!\\w)`);
    const next = list.slice(index + 1).find((later) => touches.test(maskSource(later.text)));
    const chain = next ? branchChain(next.text.trim()) : null;
    if (!chain) return false;
    const use = branchUse(chain);
    return use.writes.has(name) && !use.reads.has(name);
  };
  const sameSources = (left: Source[], right: Source[]) =>
    left.length === right.length &&
    left.every((source, index) => source.nodeId === right[index].nodeId && source.port === right[index].port && source.when?.id === right[index].when?.id && source.when?.arm === right[index].when?.arm && JSON.stringify(source.whenAfter ?? []) === JSON.stringify(right[index].whenAfter ?? []));
  const currentSources = (name: string): Source[] =>
    branchSources.get(name) ?? (sources.has(name) ? [sources.get(name) as Source] : []);

  // A step's call: its node (another one when an arm calls a step another arm already did).
  const callStep = (call: NonNullable<ReturnType<typeof callOf>>, text: string, statement: Statement): boolean => {
    const args = splitArguments(call.args).map((argument) => {
      const selected = selectedFiles.get(argument.trim());
      return selected ? selected : argument;
    });
    let key = call.name;
    for (let count = 2; [...keys.values()].includes(key); count += 1) key = `${call.name}_${count}`;
    if (!step(call.name, args, text, key)) return false;
    const node = steps.get(call.name) as Node<NodeData>;
    for (const argument of args) {
      const filter = argument.match(/\.filter \{ file -> ((?:file\.name == '(?:[^'\\]|\\.)*'(?: \|\| )?)+) \}$/);
      if (filter && node.data.operatorType === "filter") {
        const names = [...filter[1].matchAll(/file\.name == '((?:[^'\\]|\\.)*)'/g)].map((match) => match[1].replace(/\\(.)/g, "$1"));
        node.data = { ...node.data, selectedFilterFiles: names.map((name) => ({ name, size: 0, content: "" })) };
      }
    }
    call.assignedEach.forEach((name, index) => {
      const port = node.data.outputs?.[index]?.name;
      if (!port) return;
      sources.set(name, { nodeId: node.id, port });
      branchSources.delete(name);
    });
    if (call.assigned && call.picked !== undefined) {
      // The output taken: read as `STEP.out.reads` when written back.
      const outputs = node.data.outputs ?? [];
      const port = typeof call.picked === "number" ? outputs[call.picked]?.name : outputs.find((output) => output.name === call.picked)?.name;
      if (port) {
        sources.set(call.assigned, { nodeId: node.id, port });
        branchSources.delete(call.assigned);
      }
    } else if (call.assigned) {
      sources.set(call.assigned, { nodeId: node.id, port: node.data.outputs?.[0]?.name ?? "out" });
      branchSources.delete(call.assigned);
      callResults.set(call.assigned, call.name);
      // `samples_ch = RNASEQ(…)`: written back so, for code that reads the name.
      node.data = { ...node.data, scriptAssigned: call.assigned };
    }
    if (statement.comments.length > 0) node.data = { ...node.data, scriptComments: statement.comments };
    return true;
  };

  let branchCount = 0;
  type Reads = ReturnType<typeof usedNames>;
  /**
   * The statements of the workflow, or of an arm (`membership`): inputs,
   * steps, branches and channel code, in order. Nodes made for an arm's
   * statements are in that arm.
   */
  const walk = (list: Statement[], membership: { id: string; arm: string } | null, readsAfter: Reads[]) => {
    // In an arm, its own `def`s are variables too: later statements of the arm read them.
    const known = membership ? new Set([...assignedAnywhere, ...list.flatMap((statement) => definedNames(statement.text))]) : assignedAnywhere;
    const listReads = membership ? list.map((statement) => usedNames(statement.text, known)) : readsOf;
    let block: Statement[] = [];
    let blockLabel: string | null = null;
    let blockEnd = 0;
    let blockMark: string | null = null;
    const markBefore = currentMark;
    const adopt = (from: number) => {
      if (!membership) return;
      for (const node of nodes.slice(from)) if (!node.data.branch) node.data = { ...node.data, branch: membership };
    };
    const flushBlock = () => {
      if (block.length === 0) return;
      const mark = nodes.length;
      const statementMark = currentMark;
      currentMark = blockMark;
      operatorFor(block, blockLabel, [...listReads.slice(blockEnd + 1), ...readsAfter, sectionReads]);
      currentMark = statementMark;
      adopt(mark);
      block = [];
      blockLabel = null;
    };
    list.forEach((read, index) => {
      // The group mark: which subworkflow wrote the statement (none: the workflow's own, or its arm's).
      const own = read.comments.map((comment) => comment.match(GROUP_MARK_LINE)?.[1]).filter(Boolean).at(-1) ?? null;
      const statement = own ? { ...read, comments: read.comments.filter((comment) => !GROUP_MARK_LINE.test(comment)) } : read;
      if (block.length > 0 && blockMark !== own) flushBlock();
      currentMark = own;
      const text = statement.text.trim();
      if (!membership && recognizeInputDry(text)) return;
      const chain = branchChain(text);
      if (chain) {
        flushBlock();
        const mark = nodes.length;
        const made = tryBranch(statement, chain, membership, [...listReads.slice(index + 1), ...readsAfter]);
        currentMark = own;
        if (made) {
          adopt(mark);
          return;
        }
      }
      const emptied = text.match(/^([A-Za-z_]\w*)\s*=\s*[Cc]hannel\.empty\(\)$/);
      if (emptied && emptiedForBranch(list, index, emptied[1])) {
        emptiedNames.add(emptied[1]);
        return;
      }
      // `(small, large) = SPLIT.out`: each name is one of the step's outputs, in order.
      const outputsTaken = maskSource(text).match(/^\(\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)+)\s*\)\s*=\s*([A-Za-z_]\w*)\.out\s*$/);
      const taken = outputsTaken ? steps.get(outputsTaken[2]) : undefined;
      if (outputsTaken && taken) {
        flushBlock();
        outputsTaken[1].split(",").forEach((name, index) => {
          const port = taken.data.outputs?.[index]?.name;
          if (!port) return;
          sources.set(name.trim(), { nodeId: taken.id, port });
          branchSources.delete(name.trim());
        });
        return;
      }
      const defined = definedNames(text);
      if (!membership && defined.length === 1 && (glue.has(defined[0]) || selectedFiles.has(defined[0]))) return;
      if (membership) {
        // In an arm: `v = v.mix(…)` adds to v; `v = A.out` (or a channel from outside) names it.
        const adds = addsTo(text);
        const added = adds ? adds.args.map((argument) => resolveArgument(argument)) : null;
        if (adds && added?.every((entry) => entry !== null)) {
          flushBlock();
          // All of it is that channel now: steps reading it read it by that name.
          branchSources.set(adds.name, [...currentSources(adds.name), ...(added as Source[][]).flat()].map((source) => ({ ...source, via: adds.name, mixed: undefined })));
          sources.delete(adds.name);
          return;
        }
        const named = text.match(/^([A-Za-z_]\w*)\s*=\s*([\s\S]+)$/);
        const from = named && !callOf(text) ? resolveArgument(named[2]) : null;
        if (named && from) {
          flushBlock();
          branchSources.set(named[1], from.map((source) => ({ ...source, via: named[1], mixed: undefined })));
          if (!/^[A-Za-z_][\w.]*$/.test(named[2].trim())) {
            reshaped.add(named[1]);
            reshapedCode.set(named[1], named[2].trim());
          } else reshapedCode.delete(named[1]);
          sources.delete(named[1]);
          return;
        }
      }
      const call = callOf(text);
      if (call && stepNames(call.name)) {
        flushBlock();
        const mark = nodes.length;
        const made = callStep(call, text, statement);
        adopt(mark);
        if (made) return;
      }
      // Channel code: one node per block (a comment or a blank line starts one),
      // named after its first comment.
      const label = commentLabel(statement.comments);
      if (label !== null || statement.blankBefore || block.length === 0) {
        flushBlock();
        // A bare `//` line names nothing: the node is named after its channel.
        blockLabel = label || null;
      }
      if (block.length === 0) blockMark = own;
      block.push(statement);
      blockEnd = index;
    });
    flushBlock();
    currentMark = markBefore;
  };

  /**
   * A branch, or nothing when a step in it can't be read whole (its inputs):
   * then the block stays code, as it is, rather than lose what it passes.
   */
  const tryBranch = (statement: Statement, chain: ConditionalChain, parent: { id: string; arm: string } | null, readsAfter: Reads[]): boolean => {
    const saved = {
      nodes: nodes.length,
      edges: edges.length,
      definitions: definitions.length,
      warnings: warnings.length,
      kept: kept.length,
      incomplete: incompleteCalls,
      branchCount,
      keys: new Map(keys),
      steps: new Map(steps),
      sources: new Map(sources),
      branchSources: new Map(branchSources),
      includes: new Map(includes),
    };
    branchFrom(statement, chain, parent, readsAfter);
    if (incompleteCalls === saved.incomplete) return true;
    nodes.length = saved.nodes;
    edges.length = saved.edges;
    definitions.length = saved.definitions;
    warnings.length = saved.warnings;
    kept.length = saved.kept;
    incompleteCalls = saved.incomplete;
    branchCount = saved.branchCount;
    for (const [target, original] of [
      [keys, saved.keys],
      [steps, saved.steps],
      [sources, saved.sources],
      [branchSources, saved.branchSources],
      [includes, saved.includes],
    ] as Array<[Map<string, unknown>, Map<string, unknown>]>) {
      target.clear();
      for (const [key, value] of original) target.set(key, value);
    }
    return false;
  };

  const branchFrom = (statement: Statement, chain: ConditionalChain, parent: { id: string; arm: string } | null, readsAfter: Reads[]) => {
    branchCount += 1;
    const comments = statement.comments.filter((comment) => !GROUP_MARK_LINE.test(comment));
    // The variables its conditions read, as the code before it set them last (`if (gtdb.extension …)`,
    // after `gtdb = file(gtdb)`): the export reads the same, whatever name it gives them.
    const conditionSources: Record<string, { nodeId: string; port: string }> = {};
    for (const match of maskSource(chain.conditions.join("\n")).matchAll(/(?<![\w.$])([A-Za-z_]\w*)(?![\w$])(?!\s*\()/g)) {
      const source = sources.get(match[1]);
      if (source && !branchSources.has(match[1])) conditionSources[match[1]] = { nodeId: source.nodeId, port: source.port };
    }
    const node = addNode(
      `branch_${branchCount}`,
      "branch",
      {
        ...definitionDefaults("branch"),
        conditions: chain.conditions,
        ...(Object.keys(conditionSources).length > 0 ? { conditionSources } : {}),
        ...(parent ? { branch: parent } : {}),
        ...(comments.length > 0 ? { scriptComments: comments } : {}),
      },
      chain.switchOn ? `Switch on ${chain.switchOn}` : "If",
    );
    if (chain.switchOn) {
      warnings.push(`The switch on ${chain.switchOn} is written as if / else if: Nextflow's strict syntax has no switch.`);
    }
    const arms = [...chain.bodies.map((body, index) => ({ arm: armOf(index), body })), { arm: "else", body: chain.elseBody ?? "" }];
    const before = new Map(sources);
    const beforeMulti = new Map(branchSources);
    const firstNode = nodes.length;
    const changed = new Map<string, Map<string, Source[]>>();
    for (const { arm, body } of arms) {
      sources.clear();
      for (const [name, source] of before) sources.set(name, source);
      branchSources.clear();
      for (const [name, list] of beforeMulti) branchSources.set(name, list);
      walk(body.trim() ? gatherCollectors(splitWorkflowStatements(body)) : [], { id: node.id, arm }, readsAfter);
      for (const name of new Set([...sources.keys(), ...branchSources.keys(), ...before.keys(), ...beforeMulti.keys()])) {
        const now = currentSources(name);
        const was = beforeMulti.get(name) ?? (before.has(name) ? [before.get(name) as Source] : []);
        if (!sameSources(now, was)) changed.set(name, (changed.get(name) ?? new Map()).set(arm, now));
      }
    }
    sources.clear();
    for (const [name, source] of before) sources.set(name, source);
    branchSources.clear();
    for (const [name, list] of beforeMulti) branchSources.set(name, list);
    // After the branch: each channel an arm changed, from the arm that ran.
    const inside = new Set(nodes.slice(firstNode).map((made) => made.id));
    // A value that holds in an arm of an earlier if block: in this block's arm too.
    const only = (source: Source, arm: string): Source =>
      inside.has(source.nodeId) ? source : source.when ? { ...source, whenAfter: [...(source.whenAfter ?? []), { id: node.id, arm }] } : { ...source, when: { id: node.id, arm } };
    for (const [name, byArm] of changed) {
      const was = beforeMulti.get(name) ?? (before.has(name) ? [before.get(name) as Source] : []);
      const isAdd = (list: Source[]) => list.length >= was.length && sameSources(list.slice(0, was.length), was);
      const anySet = [...byArm.values()].some((list) => !isAdd(list));
      const result: Source[] = anySet ? [] : [...was];
      for (const { arm } of arms) {
        const now = byArm.get(arm);
        if (!anySet) {
          for (const source of (now ?? was).slice(was.length)) result.push(only(source, arm));
          continue;
        }
        for (const source of now ?? was) result.push(only(source, arm));
      }
      if (result.length === 1 && !result[0].when) {
        sources.set(name, result[0]);
        branchSources.delete(name);
      } else {
        branchSources.set(name, result);
        sources.delete(name);
      }
    }
  };

  // Inputs are recognized; walk again for the rest (in order).
  walk(statements, null, [sectionReads]);

  // Loops: Nextflow's strict syntax has no for or while loops in a workflow; they stay code.
  const loops = [...maskSource(mainText).matchAll(/(?:^|[\s;{])(for|while)\s*\(/g)].map((match) => match[1]);
  if (loops.length > 0) {
    warnings.push(
      `The workflow has ${[...new Set(loops)].map((loop) => `a ${loop} loop`).join(" and ")}: it stays code as written, but Nextflow's strict syntax (nextflow lint, and Nextflow from 26.04) rejects loops in a workflow. Write it with channels instead (channel.of(…), .map, .combine, or an each input).`,
    );
  }
  if (/\.recurse\s*\(/.test(maskSource(mainText))) {
    warnings.push("The workflow repeats a step with .recurse() (Nextflow's preview recursion): it stays code as written.");
  }

  // Steps the workflow doesn't call (or a script without a workflow) still show.
  for (const [name, text] of processes) {
    if (steps.has(name) || ownedByWorkflows.has(name)) continue;
    const made = stepForProcess(name, text);
    // Code calls it (`ch | FOO`, inside an `if`) or nothing does: export writes its definition, not a call.
    steps.set(name, addNode(name, made.type, { ...made.data, definitionOnly: true }, name));
  }

  // nf-core components only code calls (inside an `if`, `ch | FASTQC`): their includes stay.
  const usedInMain = new Set([...maskSource(mainText, { keepInterpolations: true }).matchAll(/(?<![.\w$])([A-Za-z_]\w*)\b/g)].map((match) => match[1]));
  for (const [alias, include] of includes) {
    if (steps.has(alias) || !usedInMain.has(alias)) continue;
    kept.push({
      placement: "script",
      start: 0,
      text: `include { ${include.name === alias ? alias : `${include.name} as ${alias}`} } from '${include.path}'`,
    });
  }

  // Code kept as written: one node for each place it goes.
  for (const placement of Object.keys(CODE_PLACEMENTS) as CodePlacement[]) {
    // Blocks apart by a blank line, one-line params together.
    const oneLineParam = (text: string) => /^params\.[\w.]+\s*=[^\n]*$/.test(text);
    const code = kept
      .filter((entry) => entry.placement === placement)
      .sort((a, b) => a.start - b.start)
      .map((entry) => entry.text)
      .reduce((all, text, index, texts) => {
        if (index === 0) return text;
        return `${all}${oneLineParam(text) && oneLineParam(texts[index - 1]) ? "\n" : "\n\n"}${text}`;
      }, "");
    if (!code) continue;
    addNode(
      CODE_PLACEMENTS[placement].key,
      "channelOperator",
      {
        subtitle: "Code kept as written",
        channelOperatorTemplate: "custom",
        channelOperatorCode: code,
        inputs: [],
        outputs: [],
        placement,
      },
      CODE_PLACEMENTS[placement].label,
    );
  }

  notes.forEach((note, index) => {
    addNode(`note_${index + 1}`, "note", { ...definitionDefaults("note"), noteText: note.text }, note.label);
  });

  // Steps keep the names the script gave them when their label wouldn't give the same.
  const derived = processNamesFor(nodes);
  for (const [name, node] of steps) {
    if (derived.get(node.id) !== name) node.data = { ...node.data, scriptName: name };
  }

  // The marks of the if blocks subworkflows wrote stay out of the code kept as written.
  for (const node of nodes) {
    const code = node.data.channelOperatorCode;
    if (typeof code === "string" && code.includes(GROUP_MARK)) {
      node.data = { ...node.data, channelOperatorCode: code.replace(GROUP_MARK_LINES, "") };
    }
    const comments = node.data.scriptComments;
    if (Array.isArray(comments) && comments.some((comment) => GROUP_MARK_LINE.test(String(comment)))) {
      node.data = { ...node.data, scriptComments: comments.filter((comment) => !GROUP_MARK_LINE.test(String(comment))) };
    }
  }

  // What each group emits, by the name its workflow gives it: on the node (or branch) that makes the
  // channel, so the export names the emit so again.
  if (options.groupSubworkflows !== false) {
    const byIdHere = new Map(nodes.map((node) => [node.id, node]));
    for (const [group, emits] of [...written.groupEmits, ...inlined.groupEmits]) {
      for (const { name, expression } of emits) {
        const variable = expression.trim();
        if (!/^[A-Za-z_]\w*$/.test(variable)) continue;
        const found = currentSources(variable);
        const via = found.length > 1 || found.some((source) => source.via === variable);
        // Set by a branch's arms: on the outermost branch around all that set it.
        const branchesAround = (id: string): string[] => {
          const chain: string[] = [];
          for (let at = byIdHere.get(id), steps = 0; at && steps < 64; steps += 1) {
            const outer = (at.data.branch as { id?: unknown } | undefined)?.id;
            if (typeof outer !== "string") break;
            chain.unshift(outer);
            at = byIdHere.get(outer);
          }
          return chain;
        };
        const chains = found.map((source) => (source.when ? [...branchesAround(source.when.id), source.when.id] : branchesAround(source.nodeId)));
        const common = chains.length > 0 ? chains[0].filter((id) => chains.every((chain) => chain.includes(id))) : [];
        const holder = via ? byIdHere.get(common[0] ?? "") : found.length === 1 ? byIdHere.get(found[0].nodeId) : undefined;
        if (!holder) continue;
        const key = via ? variable : found[0].port;
        const before = (holder.data.emitNames ?? {}) as Record<string, Record<string, string>>;
        holder.data = { ...holder.data, emitNames: { ...before, [group]: { ...(before[group] ?? {}), [key]: name } } };
      }
    }
  }

  // Code the script doesn't name (`ch_channels_3`) is numbered in the order it is read, which an
  // export may change: the layout line's, in the order of the code, take their places in turn, group by group.
  const unnamed = /^ch_channels_\d+$/;
  const spareEntries = [...layout].filter(([name]) => unnamed.test(name));
  if (spareEntries.length > 0) {
    const spareNodes = nodes.filter((node) => node.type === "channelOperator" && unnamed.test(keyOf(node)));
    for (const node of spareNodes) {
      const at = spareEntries.findIndex(([, entry]) => (entry.group ?? null) === (nodeMarks.get(node.id) ?? null));
      if (at < 0) continue;
      const [[name, entry]] = spareEntries.splice(at, 1);
      keys.set(node.id, name);
      node.position = { x: entry.x, y: entry.y };
      node.data = { ...node.data, label: entry.label ?? name };
    }
  }

  // Groups before the layout: a group's steps are placed together. A group in a group (a
  // subworkflow another one calls) has that one's around it; a branch is in the group whose code
  // writes its if block, or else in its outer branch's.
  const grouping = options.groupSubworkflows !== false;
  const parentsOfGroup = new Map<string, string[]>([...written.groupParents, ...inlined.groupParents]);
  const pathOf = (group: string | undefined) => (group ? [...(parentsOfGroup.get(group) ?? []), group] : []);
  const ownPath = (node: Node<NodeData>) => [...((node.data.groupParents as string[] | undefined) ?? []), ...(node.data.group ? [String(node.data.group)] : [])];
  const byIdNow = new Map(nodes.map((node) => [node.id, node]));
  for (const node of grouping ? nodes : []) {
    const placed = layout.get(keyOf(node));
    // The mark of the statement it came from; a script N-WAVE wrote says it in its layout line.
    const group =
      nodeMarks.get(node.id) ??
      inlined.groups.get(keyOf(node)) ??
      (node.type === "branch" ? (placed?.group && parentsOfGroup.has(placed.group) ? placed.group : undefined) : undefined) ??
      (nodeMarks.size === 0 && node.type !== "branch" ? (groupOfStep.get(keyOf(node)) ?? groupOfStep.get(argumentOf.get(node.id) ?? "")) : undefined);
    let path = pathOf(group);
    // In an arm: in the groups its branch is in, at least (its if block is written there).
    const outer = byIdNow.get(String((node.data.branch as { id?: unknown } | undefined)?.id ?? ""));
    const around = outer ? ownPath(outer) : [];
    if (!around.every((name, index) => path[index] === name)) path = around;
    node.data = withGroupPath(node.data as Record<string, unknown>, path) as NodeData;
  }
  // Each group in its color (#318): the one its layout line gives, else the next free one, saved.
  const groupColors = groupColorsOf(
    groupsOf(
      nodes.map((node) => {
        const color = layout.get(keyOf(node))?.color;
        return groupOf(node) && color !== undefined ? { ...node, data: { ...node.data, groupColor: color } } : node;
      }),
    ),
  );
  for (const node of nodes) {
    const group = groupOf(node);
    if (group) node.data = { ...node.data, groupColor: groupColors.get(group) ?? 0 };
  }
  // DSL1: steps pass channels by name (`from`, `into`), connected by those names.
  const dsl1Scripts = [source, ...Object.entries(options.files ?? {}).filter(([file]) => file.endsWith(".nf")).map(([, text]) => text)];
  const dsl1 = !entry && isDsl1(dsl1Scripts);
  if (dsl1) {
    const portNames = (node: Node<NodeData>, side: "inputs" | "outputs") => ((node.data[side] ?? []) as PortData[]).map((port) => port.name);
    const dsl1Steps = [...steps].flatMap(([name, node]) => {
      const text = processes.get(name);
      if (text === undefined) return [];
      node.data = { ...node.data, dsl1: true };
      return [{ id: node.id, ports: dsl1Ports(text, portNames(node, "inputs"), portNames(node, "outputs")) }];
    });
    for (const connection of dsl1Connections(dsl1Steps, dsl1Aliases(dsl1Scripts))) {
      const { channel, ...ends } = connection;
      edges.push({ id: `e-${ends.source}.${ends.sourceHandle}-${ends.target}.${ends.targetHandle}-${edges.length}`, ...ends, data: { fromCode: true, via: channel } });
    }
    warnings.push(
      "This is a DSL1 pipeline: its processes pass channels by name (from, into) and it has no workflow block. Its steps are connected by those names; the channels its code makes outside processes aren't drawn. Nextflow 22.12 and later don't run DSL1, so N-WAVE can't run or export it as it is: port it to DSL2 to run it.",
    );
  } else if (!entry) warnings.push("No workflow block was found, so connections could not be read.");
  if (layout.size === 0 || nodes.some((node) => !layout.has(keyOf(node)))) {
    autoLayoutBranches(nodes, edges, new Set(nodes.filter((node) => layout.has(keyOf(node))).map((node) => node.id)));
  }

  // A value that is a channel of the workflow: connected (a value input takes a channel too) when
  // an if/else sets it from several places, or when it can't be written as code here; else kept
  // as text with a note.
  const notWritable = new Map(keepWritableExpressions(nodes).map((entry) => [`${entry.node.id}|${entry.name}`, entry]));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const key of setInArms) {
    const node = byId.get(key.slice(0, key.lastIndexOf("|")));
    const name = key.slice(key.lastIndexOf("|") + 1);
    const expressions = (node?.data.nfcoreExpressions as string[] | undefined) ?? [];
    if (!node || !expressions.includes(name)) continue;
    const kept = expressions.filter((expression) => expression !== name);
    node.data = { ...node.data, nfcoreExpressions: kept };
    if (kept.length === 0) delete node.data.nfcoreExpressions;
    notWritable.set(key, { node, name, code: String((node.data.nfcoreValues as Record<string, unknown> | undefined)?.[name] ?? "") });
  }
  // A variable one node makes, read in another workflow (a take passed down): that node's channel.
  for (const [key, { code }] of notWritable) {
    if (valueSources.has(key) || setInArms.has(key) || !/^[A-Za-z_]\w*$/.test(code.trim())) continue;
    const makers = nodes.filter((node) => (node.data.outputs ?? []).some((output) => output.name === code.trim()));
    if (makers.length === 1) valueSources.set(key, [{ nodeId: makers[0].id, port: code.trim() }]);
  }
  for (const [key, all] of valueSources) {
    const [nodeId, name] = [key.slice(0, key.lastIndexOf("|")), key.slice(key.lastIndexOf("|") + 1)];
    const node = byId.get(nodeId);
    const sources = all.filter((source) => byId.has(source.nodeId));
    if (!node || sources.length === 0 || (sources.length === 1 && !notWritable.has(key) && !connectedValues.has(key))) continue;
    notWritable.delete(key);
    const inputs = node.data.inputs ?? [];
    const expressions = ((node.data.nfcoreExpressions as string[] | undefined) ?? []).filter((expression) => expression !== name);
    node.data = {
      ...node.data,
      inputs: inputs.some((input) => input.name === name) ? inputs : [...inputs, { name, label: name, isConnectable: true }],
      nfcoreExpressions: expressions,
    };
    if (expressions.length === 0) delete node.data.nfcoreExpressions;
    sources.forEach((source, position) => {
      // Connected already (channel code made for the argument, as a file input's is).
      if (edges.some((edge) => edge.source === source.nodeId && edge.sourceHandle === source.port && edge.target === node.id && edge.targetHandle === name)) return;
      connect(source, node, name, position);
    });
  }
  for (const { node, name, code } of notWritable.values()) {
    warnings.push(
      `${String(node.data.label)}'s setting ${name} is \`${code.slice(0, 80)}\` in the code: a variable set in several places, in an if/else or in another workflow, so it is kept as text. Check the setting.`,
    );
  }

  // A subworkflow's steps after an if block outside it that reads its output (its own `if` that
  // can't be in the group, say): they would read a channel set after the group's call. They stay
  // out of the group; the steps before stay in it.
  for (const group of grouping ? nestingOf(nodes).groups : []) {
    const out = new Set(loopingSteps(nodes, edges, group));
    if (out.size === 0) continue;
    const paths = nestingOf(nodes).paths;
    for (const node of nodes) {
      if (!out.has(node.id)) continue;
      const path = paths.get(node.id) ?? [];
      node.data = withGroupPath(node.data as Record<string, unknown>, path.slice(0, path.indexOf(group))) as NodeData;
    }
    warnings.push(
      `${out.size === 1 ? "A step" : `${out.size} steps`} of the subworkflow ${group} ${out.size === 1 ? "is" : "are"} outside its group: ${out.size === 1 ? "it comes" : "they come"} after code outside the group (an if block, say) that reads the group's output.`,
    );
  }

  // A step runs the project's own copy when it takes the same inputs and has every output the workflow
  // reads (a newer catalog version may name its outputs otherwise); else the catalog's version.
  const catalogInstead: string[] = [];
  const fitting = new Map<string, boolean>();
  const catalogDirs = new Set<string>();
  for (const [id, copy] of projectCopies) {
    const read = edges.filter((edge) => edge.source === id).map((edge) => edge.sourceHandle ?? "");
    const fits = copy.inputsMatch && copy.emits !== null && read.every((handle) => (copy.emits as string[]).includes(handle));
    fitting.set(id, fits);
    if (!fits) for (const dir of copy.catalogDirs) catalogDirs.add(dir);
  }
  // A copy that includes a component which runs the catalog's version (its own copy of
  // `bam_sort_stats_samtools` reads outputs the newer one lacks) runs the catalog's version too.
  for (let grew = true; grew; ) {
    grew = false;
    for (const [id, copy] of projectCopies) {
      if (!fitting.get(id) || !copy.catalogDirs.slice(1).some((dir) => catalogDirs.has(dir))) continue;
      fitting.set(id, false);
      for (const dir of copy.catalogDirs) catalogDirs.add(dir);
      grew = true;
    }
  }
  for (const node of nodes) {
    const copy = projectCopies.get(node.id);
    if (!copy) continue;
    // A folder another step needs from the catalog is the catalog's for every step that uses it.
    const fits = fitting.get(node.id) === true && !catalogDirs.has(copy.catalogDirs[0]);
    // A file with no process (or workflow) in it is no version of the component: the catalog's, without a word.
    const readable = copy.emits !== null;
    node.data = {
      ...node.data,
      nfcoreCopy: fits ? "project" : "catalog",
      nfcoreCopyDir: copy.catalogDirs[0],
      ...(fits && copy.includePath ? { nfcoreIncludePath: copy.includePath } : {}),
      ...(fits && copy.takeCount !== undefined ? { nfcoreTakeCount: copy.takeCount } : {}),
      ...(fitting.get(node.id) ? {} : { nfcoreCatalogDirs: copy.catalogDirs }),
      // The step's settings are the catalog version's; what runs is the project's copy.
      ...(!fits && readable && options.asWritten ? { nfcoreAsWritten: true } : {}),
    };
    if (!fits && readable) catalogInstead.push(copy.name);
  }
  if (catalogInstead.length > 0 && !options.asWritten) {
    const names = catalogInstead;
    warnings.push(
      `${names.length === 1 ? "The nf-core step" : `${names.length} nf-core steps`} ${names.slice(0, 8).join(", ")}${names.length > 8 ? ", …" : ""} ${names.length === 1 ? "runs" : "run"} N-WAVE's catalog version, not the project's own: the project's copy takes other inputs or lacks an output the workflow reads. The others run the project's own copies, the versions it pins.`,
    );
  }
  if (settingsLeft.count > 0 && !options.configAsWritten) {
    warnings.push(
      `${settingsLeft.count === 1 ? "A step setting" : `${settingsLeft.count} step settings`} of the project's config (ext.args, resources, …) ${settingsLeft.count === 1 ? "is an expression" : "are expressions"} N-WAVE doesn't take into the nodes: runs and the export leave ${settingsLeft.count === 1 ? "it" : "them"} out. The Project panel shows the config as imported.`,
    );
  }

  const channels: ImportedCanvas["channels"] = {};
  for (const [name, source] of sources) channels[name] = [{ nodeId: source.nodeId, port: source.port }];
  for (const [name, list] of branchSources) {
    channels[name] = list.map((source) => ({
      nodeId: source.nodeId,
      port: source.port,
      data: { ...(source.when ? { when: source.when } : {}), ...(source.when && source.whenAfter?.length ? { whenAfter: source.whenAfter } : {}), via: source.via ?? name },
    }));
  }
  // Groups N-WAVE wrote: in the script, or in a file of the project.
  const groupOrigins: ImportedCanvas["groupOrigins"] = Object.fromEntries(written.groupOrigins);
  for (const group of new Set(inlined.groups.values())) {
    if (groupOrigins[group]) continue;
    const defines = (text: string) => topLevelItems(text).some((item) => item.kind === "workflow" && item.name === group);
    const file = defines(original) ? scriptPath : Object.keys(files).find((path) => path.endsWith(".nf") && defines(files[path]));
    if (file) groupOrigins[group] = { file, name: group };
  }
  return { name: headerName, nodes, edges, definitions, warnings: [...new Set(warnings)], channels, groupOrigins };

  function keyOf(node: Node<NodeData>): string {
    return keys.get(node.id) ?? node.id;
  }

  function recognizeInputDry(text: string): boolean {
    const trimmed = text.trim();
    return (
      /^(ch_\w+) = channel\.fromList\(params\.(\w+)\)\s*\.map \{ name -> file\(/.test(trimmed) ||
      (/^(ch_\w+) = channel\.empty\(\)$/.test(trimmed) && stringList(paramValue(trimmed.slice(3, trimmed.indexOf(" "))) ?? "") !== null) ||
      (isNwaveSamplesheet(trimmed) && /^(ch_\w+) = channel\.fromPath\(params\.(\w+), checkIfExists: true\)\s*\.splitCsv\(/.test(trimmed)) ||
      (/^(ch_\w+) = channel\.of\(nwaveInputFile\(params\.(\w+)\)\)$/.test(trimmed) &&
        params.has(trimmed.match(/params\.(\w+)/)?.[1] ?? ""))
    );
  }
};

/** An nf-core subworkflow's takes (in call order), from the catalog; null for anything else. */
const subworkflowTakes = (id: string) =>
  id.startsWith("nf-core/subworkflows/") ? (subworkflows.find((entry) => entry.id === id)?.takes ?? null) : null;

/** An nf-core module's input groups (in call order), from the catalog. */
const catalogGroups = (moduleId: string): NfCoreModuleInputGroup[] | null =>
  ((modules.find((entry) => entry.id === moduleId) as unknown as { inputGroups?: NfCoreModuleInputGroup[] } | undefined)
    ?.inputGroups ?? null);

/** Settings N-WAVE writes into the config for an nf-core step (ext.args, prefix, publishing, resources). */
/** A project's own copy of an nf-core component a step is made from. */
interface ProjectCopy {
  /** It takes as many inputs as the catalog's version, which the step is made from. */
  inputsMatch: boolean;
  /** Its outputs' names (null if they can't be read). */
  emits: string[] | null;
  /** The folders the catalog's version needs, if the step runs it instead: its own, and for a subworkflow those of its components. */
  catalogDirs: string[];
  /** Where the script includes it from, when that isn't the folder's main.nf (`subworkflows/nf-core/x.nf`). */
  includePath?: string;
  /** How many inputs it takes, when that is the catalog's first ones (an older version, before one was added). */
  takeCount?: number;
  /** How many inputs it takes (null if they can't be read). */
  inputCount: number | null;
  /** The outputs of the catalog's version. */
  catalogEmits: string[];
}

/** The project's own copy of the nf-core component a step includes, or null when it has none. */
const projectCopyOf = (includePath: string, files: Record<string, string>): ProjectCopy | null => {
  const subworkflow = includePath.match(/(?:^|\/)subworkflows\/nf-core\/(.+?)(?:\/main(?:\.nf)?)?$/)?.[1];
  if (subworkflow) {
    const dir = `subworkflows/nf-core/${subworkflow}`;
    // In its folder, or a file of its own (`subworkflows/nf-core/bam_stats_samtools.nf`).
    const single = files[`${dir}/main.nf`] === undefined && files[`${dir}.nf`] !== undefined;
    const text = files[`${dir}/main.nf`] ?? files[`${dir}.nf`];
    const entry = subworkflows.find((candidate) => candidate.id === `nf-core/subworkflows/${subworkflow}`);
    if (text === undefined || !entry) return null;
    const own = workflowInterface(text);
    // An older version can take the catalog's first inputs only (one was added since): it still fits.
    const fewer = own !== null && own.takes.length < entry.takes.length && own.takes.every((take, index) => take === entry.takes[index].name);
    return {
      ...(single ? { includePath: `./${dir}` } : {}),
      ...(fewer ? { takeCount: own.takes.length } : {}),
      inputsMatch: own !== null && (own.takes.length === entry.takes.length || fewer),
      inputCount: own?.takes.length ?? null,
      catalogEmits: entry.emits.map((emit) => emit.name),
      emits: own?.emits ?? null,
      catalogDirs: [
        dir,
        ...entry.components.modules.map((module) => `modules/nf-core/${module}`),
        ...entry.components.subworkflows.map((nested) => `subworkflows/nf-core/${nested}`),
      ],
    };
  }
  const module = includePath.match(/(?:^|\/)modules\/nf-core\/(.+?)(?:\/main(?:\.nf)?)?$/)?.[1];
  const entry = module ? modules.find((candidate) => candidate.modulePath === module) : undefined;
  if (!entry) return null;
  const dir = `modules/nf-core/${entry.modulePath}`;
  const single = files[`${dir}/main.nf`] === undefined && files[`${dir}.nf`] !== undefined;
  const text = files[`${dir}/main.nf`] ?? files[`${dir}.nf`];
  if (text === undefined) return null;
  const declarations = (entry as { inputDeclarations?: string[] }).inputDeclarations;
  const own = processInterface(text);
  return {
    ...(single ? { includePath: `./${dir}` } : {}),
    inputsMatch: own !== null && (declarations === undefined || own.inputs === declarations.length),
    inputCount: own?.inputs ?? null,
    catalogEmits: (entry as { emits?: string[] }).emits ?? [],
    emits: own?.emits ?? null,
    catalogDirs: [dir],
  };
};

/** Whether a `withName:` selector picks a step, as Nextflow matches it: its name, or the calls that lead to it. */
const selectorMatches = (selector: string, names: string[]): boolean => {
  let pattern: RegExp;
  try {
    pattern = new RegExp(`^(?:${selector})$`);
  } catch {
    return false;
  }
  return names.some((name) => pattern.test(name));
};

/**
 * A setting's value as N-WAVE can write it back unchanged: a string, a
 * `{ "…" }` closure of one string, a number, a size or a duration. An
 * expression (a list joined, a condition, `task.attempt`) gives null: the
 * node can't hold it, and the Project panel shows the config as it is.
 */
const literalSetting = (raw: string, allowed: (dollar: string) => boolean): string | null => {
  const closure = raw.match(/^\{\s*"((?:[^"\\]|\\.)*)"\s*\}$/);
  const doubled = raw.match(/^"((?:[^"\\]|\\.)*)"$/);
  const text = closure?.[1] ?? doubled?.[1];
  if (text !== undefined) {
    const dollars = text.match(/\$\{[^}]*\}|\$\w+/g) ?? [];
    return dollars.every(allowed) ? text.replace(/\\(["\\])/g, "$1") : null;
  }
  const single = raw.match(/^'((?:[^'\\]|\\.)*)'$/);
  if (single) return single[1].replace(/\\(.)/g, "$1");
  if (/^\d+(\.\d+)?(\.[A-Za-z]+)?$/.test(raw)) return raw;
  return null;
};

/**
 * The project config's settings for an nf-core step: from every `withName:`
 * block that picks it (its name, or its call path through the project's
 * subworkflows), in order, the last one winning. Only what the node can
 * hold and write back as it was; returns how many settings were left out.
 */
const applyNfCoreConfig = (
  node: Node<NodeData>,
  name: string,
  blocks: Map<string, string[]>,
  callPath: string[],
  knownParam: (name: string) => boolean,
  /** The project's config is kept as written: the settings not taken into the node are shown on it. */
  keptAsWritten = false,
): number => {
  const names = [callPath[callPath.length - 1] ?? name, callPath.join(":")];
  const matched = [...blocks].filter(([selector]) => selectorMatches(selector, names)).flatMap(([, lines]) => lines);
  const lines = matched.length > 0 ? matched : (blocks.get(`${name}:.*`) ?? []);
  const text = lines.join("\n");
  let left = 0;
  const raw = (key: string): string | null =>
    [...text.matchAll(new RegExp(`^\\s*${key.replace(".", "\\.")}\\s*=\\s*(.+)$`, "gm"))].at(-1)?.[1].trim() ?? null;
  const value = (key: string, allowed: (dollar: string) => boolean = () => false): string | null => {
    const written = raw(key);
    if (written === null) return null;
    const literal = literalSetting(written, allowed);
    if (literal === null) {
      left += 1;
      asWritten.push(`${key} = ${written}`);
    }
    return literal;
  };
  /** Settings the node can't hold (closures, `task.attempt`): runs and the export use them as written. */
  const asWritten: string[] = [];
  const data: Record<string, unknown> = {};
  // `${params.x}` in the arguments is read when the task runs: only of a parameter the workflow sets.
  const args = value("ext.args", (dollar) => {
    const param = dollar.match(/^\$\{params\.([A-Za-z_]\w*)\}$/)?.[1];
    return param !== undefined && knownParam(param);
  });
  if (args !== null) data.nfcoreExtArgs = args;
  // The prefix is read per task: `${meta.id}` and the like.
  const prefix = value("ext.prefix", (dollar) => /^\$\{(meta|task)(\.[\w]+)+\}$/.test(dollar));
  if (prefix !== null) data.nfcoreExtPrefix = prefix;
  // A step that saves its outputs has a publishDir that isn't switched off.
  data.nfcorePublish = /publishDir\s*=/.test(text) && !/\benabled\s*:\s*false\b/.test(text);
  const cpus = value("cpus");
  const memory = value("memory");
  const time = value("time");
  const wholeCpus = cpus !== null && /^\d+$/.test(cpus) ? Number(cpus) : null;
  if (wholeCpus !== null || memory !== null || time !== null) {
    data.overrideResources = true;
    if (wholeCpus !== null) data.cpus = wholeCpus;
    if (memory !== null) data.memory = memory;
    if (time !== null) data.timeLimit = time;
  }
  const extra = lines.filter(
    (line) => line.trim() && !/^\s*(ext\.args|ext\.prefix|cpus|memory|time)\s*=/.test(line) && !/^\s*(publishDir = \[|path:|mode:|saveAs:|\])/.test(line),
  );
  if (extra.length > 0 && blocks.has(`${name}:.*`)) data.nfcoreProcessConfig = extra.join("\n");
  if (keptAsWritten && asWritten.length > 0) data.projectConfigSettings = asWritten;
  node.data = { ...node.data, ...data };
  return left;
};

export type { LayoutEntry };
