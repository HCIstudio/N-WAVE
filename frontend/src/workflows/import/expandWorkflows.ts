// Importing a pipeline whose workflow calls the project's own subworkflows
// (nf-core pipelines: main.nf → NFCORE_X → X → local subworkflows): each
// call is written out as the steps the subworkflow runs, so they import as
// nodes of their own instead of one step holding the whole pipeline. A
// subworkflow that calls no other one this way becomes a group (#221), so
// the canvas shows it as a box of its steps.
//
// It reads the workflow's code, not any pipeline's names: what the call
// passes goes where the subworkflow reads its takes, what it emits goes where
// the caller reads `NAME.out.x`, and names that would clash once everything
// is in one workflow are told apart (`ch_versions_align_star`, `FASTQC_2`).

import { lowerSnake } from "../../generators/core/naming";
import {
  blockBody,
  bracedStepCalls,
  stepVariables,
  closingBracket,
  GROUP_MARK,
  withGroupMarks,
  closureParameterAt,
  closureParameterNames,
  joinOutputReferences,
  maskSource,
  includesOfItem,
  readIncludeItem,
  splitWorkflowStatements,
  type TopLevelItem,
  topLevelItems,
  workflowSections,
} from "./nextflowSource";
import { directoryOf, normalizePath, relativePath } from "./projectPaths";

export { GROUP_MARK };

export interface ExpandOptions {
  files?: Record<string, string>;
  path?: string;
  /**
   * Whether a workflow stays one step (an nf-core subworkflow the catalog
   * knows, a workflow N-WAVE placed as one node): its include path (from
   * the project root, or as written for the script's own workflows).
   */
  keepsWhole?: (name: string, item: TopLevelItem, path: string | null) => boolean;
}

export interface ExpandedWorkflows {
  source: string;
  /** Each grouped step's name (the step's call, or the channel its code sets), with its group. */
  groups: Map<string, string>;
  /** Each group's groups around it, outermost first (a subworkflow another one calls). */
  groupParents: Map<string, string[]>;
  /** The subworkflows written out, by the name the code called them. */
  expanded: string[];
  /**
   * The calls that lead to each step of a written-out subworkflow, by its name in the one
   * workflow: the subworkflows as called, then the step (`RNASEQ:ALIGN_STAR:STAR_ALIGN`), the
   * name Nextflow matches a config's `withName:` against.
   */
  callPaths: Map<string, string[]>;
  /** What each group emits, as its workflow names it: the export names its emits so again. */
  groupEmits: Map<string, Array<{ name: string; expression: string }>>;
  /** Where each group's workflow is written: its file (from the project root) and its name there. */
  /** Each group's workflow as written: its file, its name there, and the name it is called by. */
  groupOrigins: Map<string, { file: string; name: string; call?: string }>;
}

const MAX_DEPTH = 12;
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replace a name where code reads it (also inside `"${…}"`), not in strings, comments or after a dot. */
const renameIn = (code: string, renames: Map<string, string>): string => {
  if (renames.size === 0) return code;
  const masked = maskSource(code, { keepInterpolations: true });
  const isParameter = closureParameterAt(masked);
  const pattern = new RegExp(`(?<![.\\w$])(${[...renames.keys()].map(escapeRegExp).join("|")})(?![\\w$])`, "g");
  let result = "";
  let last = 0;
  for (const match of masked.matchAll(pattern)) {
    const at = match.index ?? 0;
    // `key: value` in a map or named argument, or a `branch` label, is not the variable.
    if (/^[ \t]*:(?!:)/.test(masked.slice(at + match[0].length)) && /(?:[[(,]|^|\n)\s*$/.test(masked.slice(0, at))) continue;
    // A closure's own parameter of that name is not the variable.
    if (isParameter(match[1], at)) continue;
    result += code.slice(last, at) + (renames.get(match[1]) as string);
    last = at + match[0].length;
  }
  return result + code.slice(last);
};

/** A line marked as in the group, when there is one. */
const markedLine = (line: string, group: string | null, indent = ""): string => (group ? `${indent}${GROUP_MARK} ${group}\n${line}` : line);

/** The arguments of a call, split at its top-level commas (comments dropped). */
const splitArgs = (text: string): string[] => {
  const masked = maskSource(text);
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  const push = (end: number) => {
    const part = withoutComments(text.slice(start, end), masked.slice(start, end)).trim();
    if (part) parts.push(part);
  };
  for (let index = 0; index < masked.length; index += 1) {
    const char = masked[index];
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    else if (char === "," && depth === 0) {
      push(index);
      start = index + 1;
    }
  }
  push(masked.length);
  return parts;
};

/** Code without its comments (the masked text keeps their opening slashes). */
const withoutComments = (code: string, masked = maskSource(code)): string => {
  let out = "";
  for (let index = 0; index < code.length; index += 1) {
    if (masked.startsWith("//", index)) {
      const end = code.indexOf("\n", index);
      index = (end === -1 ? code.length : end) - 1;
    } else if (masked.startsWith("/*", index)) {
      const end = code.indexOf("*/", index + 2);
      index = (end === -1 ? code.length : end + 2) - 1;
    } else out += code[index];
  }
  return out;
};

/** A take's name: `ch_reads`, `ch_reads: Channel<Path>` (comments left out). */
const takeNames = (take: string): string[] =>
  withoutComments(take)
    .split("\n")
    .map((line) => line.trim().match(/^([A-Za-z_]\w*)\s*(?::.*)?$/)?.[1])
    .filter((name): name is string => Boolean(name));

/** What an emit: section emits, in order: `name = expression`, or a bare name. */
const emitEntries = (emit: string): Array<{ name: string; expression: string }> =>
  splitWorkflowStatements(emit).flatMap((statement) => {
    const text = withoutComments(statement.text).trim();
    const assigned = text.match(/^([A-Za-z_]\w*)\s*(?::[^=]*)?=(?!=)\s*([\s\S]+)$/);
    if (assigned) return [{ name: assigned[1], expression: assigned[2].trim() }];
    const bare = text.match(/^([A-Za-z_]\w*)$/);
    return bare ? [{ name: bare[1], expression: bare[1] }] : [];
  });

/** Variables code assigns: `x = …`, `def x = …`, `(a, b) = …`, `.set { x }`. */
const assignedNames = (code: string): Set<string> => {
  const masked = maskSource(code);
  const names = new Set<string>();
  for (const match of masked.matchAll(/(?:^|[\n;{(])\s*(?:def\s+)?([A-Za-z_]\w*)\s*=(?![=~])/g)) names.add(match[1]);
  for (const match of masked.matchAll(/(?:^|[\n;{])\s*(?:def\s+)?\(([^)]*)\)\s*=(?!=)/g)) {
    for (const name of match[1].split(",")) if (/^\s*[A-Za-z_]\w*\s*$/.test(name)) names.add(name.trim());
  }
  for (const match of masked.matchAll(/\.(?:set|tap)\s*\{\s*([A-Za-z_]\w*)\s*\}/g)) names.add(match[1]);
  return names;
};

/**
 * Variables top-level code makes for the whole script: `def x = …` outside any block, and `x = …`
 * anywhere (a global). A `def` inside a block (`if (…) { def logo = … }`) stays in that block.
 */
const scriptLevelNames = (code: string): Set<string> => {
  const masked = maskSource(code);
  const depthAt: number[] = [];
  let depth = 0;
  for (const char of masked) {
    depthAt.push(depth);
    if (char === "{") depth += 1;
    else if (char === "}") depth = Math.max(0, depth - 1);
  }
  const names = new Set<string>();
  for (const match of masked.matchAll(/(?:^|[\n;{(])[ \t]*(def\s+(?:[A-Za-z_][\w<>,]*\s+)?)?([A-Za-z_]\w*)\s*=(?![=~])/g)) {
    const at = (match.index ?? 0) + match[0].length;
    if (match[1] && (depthAt[at] ?? 0) > 0) continue;
    names.add(match[2]);
  }
  return names;
};

/** Names code calls: `FOO(…)`, `ch | FOO`, also inside a string (`"${helper()}"`). */
const calledNames = (code: string): Set<string> =>
  new Set(
    [...maskSource(code, { keepInterpolations: true }).matchAll(/(?<![.\w$])([A-Za-z_]\w*)\s*\(|\|\s*([A-Za-z_]\w*)/g)].map((match) => match[1] ?? match[2]),
  );

/** Every name the code mentions. */
const mentionedNames = (code: string): Set<string> =>
  new Set([...maskSource(code, { keepInterpolations: true }).matchAll(/(?<![.\w$])([A-Za-z_]\w*)/g)].map((match) => match[1]));

/** Something a name resolves to in a file: a workflow to write out, or a step (process, module, function). */
type Resolved =
  | { kind: "workflow"; item: TopLevelItem; file: string | null; path: string | null }
  | { kind: "step"; name: string; path: string | null };

/** A file's names, as its code calls them. */
type Scope = Map<string, Resolved>;

/** An argument simple enough to read in place of the take: a name, a step's output, a literal. */
const isSimple = (argument: string): boolean =>
  /^(?:[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*(?:\[\d+\])?|-?\d+(?:\.\d+)?|true|false|null|'[^'\\\n]*'|"[^"\\$\n]*"|\[\])$/.test(argument);

/** A value (`params.a || params.b`, `params.a && !(params.b) ? params.c : null`): read in place, in brackets. No calls. */
const isPlainValue = (argument: string): boolean => {
  if (!/^[\w.\s!&|=<>'"+\-*/?:()]+$/.test(argument) || argument.includes("\n") || /[\w$]\s*\(/.test(argument)) return false;
  let depth = 0;
  for (const character of argument) {
    depth += character === "(" ? 1 : character === ")" ? -1 : 0;
    if (depth < 0) return false;
  }
  return depth === 0;
};

/** `x = NAME(a).reads…`: `NAME(a)`, then `x = NAME.out.reads…`. */
const pickedCallsApart = (main: string, isWorkflow: (name: string) => boolean): string => {
  const masked = maskSource(main);
    // `x =\n    NAME (…)` too, as nf-core/ampliseq writes it.
  const pattern = /(^|\n)([ \t]*)((?:def[ \t]+)?[A-Za-z_]\w*[ \t]*=(?!=)\s*)([A-Za-z_]\w*)[ \t]*\(/g;
  const edits: Array<{ start: number; end: number; text: string }> = [];
  for (let match = pattern.exec(masked); match; match = pattern.exec(masked)) {
    if (!isWorkflow(match[4])) continue;
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = closingBracket(masked, open);
    if (close === -1) break;
    // An output by name, not a method (`.view()`, `.map { … }`).
    const picked = masked.slice(close + 1).match(/^[ \t]*\.[ \t]*(?!out\b)([A-Za-z_]\w*)(?![\w$])(?![ \t]*[({])/);
    if (!picked) continue;
    const start = (match.index ?? 0) + match[1].length;
    edits.push({
      start,
      end: close + 1 + picked[0].length,
      text: `${match[2]}${main.slice(masked.lastIndexOf(match[4], open), close + 1)}\n${match[2]}${match[3].trimEnd()} ${match[4]}.out.${picked[1]}`,
    });
  }
  let result = main;
  for (const edit of edits.reverse()) result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  return result;
};

/**
 * `x = NAME(a)`, then `x.reads`: `NAME(a)`, then `NAME.out.reads` (when x is set there only, and read
 * by its outputs' names only), so the call can be written out as any other.
 */
const resultCallsApart = (main: string, isWorkflow: (name: string) => boolean): string => {
  let result = main;
  for (let changed = true; changed; ) {
    changed = false;
    const masked = maskSource(result);
    const pattern = /(^|\n)([ \t]*)((?:def[ \t]+)?([A-Za-z_]\w*)[ \t]*=(?!=)\s*)([A-Za-z_]\w*)[ \t]*\(/g;
    for (let match = pattern.exec(masked); match; match = pattern.exec(masked)) {
      const [variable, name] = [match[4], match[5]];
      if (!isWorkflow(name) || variable === name) continue;
      const open = (match.index ?? 0) + match[0].length - 1;
      const close = closingBracket(masked, open);
      if (close === -1) break;
      const line = masked.slice(close + 1).match(/^[ \t;]*(?=\n|$)/);
      if (!line || /^\n[ \t]*(?:\.|\||\?|:)/.test(masked.slice(close + 1 + line[0].length))) continue;
      const uses = [...masked.matchAll(new RegExp(`(?<![.\\w$])${variable}(?![\\w$])`, "g"))];
      const start = (match.index ?? 0) + match[1].length + match[2].length;
      const reads = uses.filter((use) => (use.index ?? 0) > close);
      // Set here only (the one before the call is this one), each read an output by name.
      if (uses.length !== reads.length + 1) continue;
      const byName = (use: RegExpMatchArray) => /^[ \t]*\.[ \t]*(?!out\b)[A-Za-z_]\w*(?![\w$])(?![ \t]*[({])/.test(masked.slice((use.index ?? 0) + variable.length));
      if (reads.length === 0 || !reads.every(byName)) continue;
      let rest = result.slice(close + 1);
      const shift = close + 1;
      for (const use of [...reads].reverse()) {
        const at = (use.index ?? 0) - shift;
        rest = `${rest.slice(0, at)}${name}.out${rest.slice(at + variable.length)}`;
      }
      result = `${result.slice(0, start)}${result.slice(masked.lastIndexOf(name, open), close + 1)}${rest}`;
      changed = true;
      break;
    }
  }
  return result;
};

/** Code that reads no variable of the workflow: only parameters, Nextflow's globals and literals. */
const GLOBALS = new Set(["params", "workflow", "projectDir", "launchDir", "baseDir", "moduleDir", "nextflow", "true", "false", "null", "in", "instanceof", "as", "new", "file", "files"]);
const readsOnlyGlobals = (code: string): boolean => {
  const masked = maskSource(code);
  return [...masked.matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*/g)].every((match) => GLOBALS.has(match[0]));
};

export const expandWorkflows = (original: string, { files: projectFiles = {}, path = "main.nf", keepsWhole }: ExpandOptions = {}): ExpandedWorkflows => {
  const none: ExpandedWorkflows = {
    source: original,
    groups: new Map(),
    groupParents: new Map(),
    expanded: [],
    callPaths: new Map(),
    groupEmits: new Map(),
    groupOrigins: new Map(),
  };
  const groupEmits = new Map<string, Array<{ name: string; expression: string }>>();
  const groupOrigins = new Map<string, { file: string; name: string; call?: string }>();
  // `STEP\n.out\n.bam` read as `STEP.out.bam`, here and in the project's files.
  const source = joinOutputReferences(original);
  const joined = new Map<string, string>();
  const files = new Proxy(projectFiles, {
    get: (target, key: string) => {
      if (!(key in target)) return undefined;
      if (!joined.has(key)) joined.set(key, joinOutputReferences(target[key]));
      return joined.get(key);
    },
  });
  const scriptPath = normalizePath(path);
  const items = topLevelItems(source);
  const entry = items.find((item) => item.kind === "workflow" && !item.name);
  if (!entry) return none;

  /** A path from the script's folder, for an include `from` a file of the project. */
  const fromScript = (file: string, includePath: string): string =>
    includePath.startsWith(".") ? relativePath(directoryOf(scriptPath), normalizePath(`${directoryOf(file)}/${includePath}`)) : includePath;
  const fileFor = (from: string, includePath: string): string | null => {
    if (!includePath.startsWith(".")) return null;
    const base = normalizePath(`${directoryOf(from)}/${includePath}`);
    return [base, `${base}.nf`, `${base}/main.nf`].find((candidate) => candidate in files) ?? null;
  };

  const scopes = new Map<string, Scope>();
  /** What the names of a file (the script, or one of the project's) are. */
  const scopeOf = (file: string, text: string): Scope => {
    const known = scopes.get(file);
    if (known) return known;
    const scope: Scope = new Map();
    scopes.set(file, scope);
    const isScript = file === scriptPath;
    /** The file itself, from the script's folder. */
    const ownPath = relativePath(directoryOf(scriptPath), file);
    for (const item of topLevelItems(text)) {
      if (includesOfItem(item).length > 0) {
        for (const include of includesOfItem(item)) {
          if (scope.has(include.alias)) continue;
          const target = fileFor(file, include.path);
          const workflow = target
            ? topLevelItems(files[target]).find((other) => other.kind === "workflow" && other.name === include.name)
            : undefined;
          const path = isScript ? include.path : fromScript(file, include.path);
          if (workflow && target && !keepsWhole?.(include.alias, workflow, path)) {
            scope.set(include.alias, { kind: "workflow", item: workflow, file: target, path });
          } else {
            scope.set(include.alias, { kind: "step", name: include.name, path });
          }
        }
      } else if ((item.kind === "process" || item.kind === "function") && item.name) {
        scope.set(item.name, { kind: "step", name: item.name, path: isScript ? null : ownPath });
      } else if (item.kind === "workflow" && item.name) {
        const path = isScript ? null : ownPath;
        scope.set(
          item.name,
          keepsWhole?.(item.name, item, path) ? { kind: "step", name: item.name, path } : { kind: "workflow", item, file: isScript ? null : file, path },
        );
      }
    }
    return scope;
  };
  const scriptScope = scopeOf(scriptPath, source);
  if (![...scriptScope.values()].some((resolved) => resolved.kind === "workflow")) return none;

  // A file's own top-level code (variables, checks, includes inside an `if`, Groovy imports) runs when
  // it is included, and its workflows read what it sets. Writing one of them out brings that code into
  // the script, once per file: Groovy imports to the top, the rest where the includes are.
  const isTopLevelCode = (item: TopLevelItem) => item.kind === "other" && !/^#!/.test(item.text);
  const scriptTopLevel = items.filter(isTopLevelCode).map((item) => item.text).join("\n");
  /** Names the script's own top-level code declares, in blocks too, and those brought in. */
  const declared = assignedNames(scriptTopLevel);
  const groovyImports = new Set(items.filter((item) => isTopLevelCode(item) && /^import\s/.test(item.text)).map((item) => item.text));
  const broughtIn: string[] = [];
  /** Each brought-in file's variables, by their name there: their name in the script. */
  const carriedFiles = new Map<string, Map<string, string>>();
  const carryTopLevel = (file: string, scope: Scope): Map<string, string> => {
    const known = carriedFiles.get(file);
    if (known) return known;
    const own = topLevelItems(files[file]).filter(isTopLevelCode);
    const imports = own.filter((item) => /^import\s/.test(item.text));
    const statements = own.filter((item) => !/^import\s/.test(item.text));
    const text = statements.map((item) => item.text).join("\n");
    // Its names that the script has already get one of their own (`logo_atacseq`).
    const stem = file.replace(/\/main\.nf$/, "").replace(/\.nf$/, "").split("/").pop() ?? "";
    const suffix = lowerSnake(stem) || "file";
    const renames = new Map<string, string>();
    for (const name of assignedNames(text)) {
      const renamed = unique(name, new Set([...declared, ...variables]), suffix);
      declared.add(renamed);
      variables.add(renamed);
      if (renamed !== name) renames.set(name, renamed);
    }
    // Includes inside its code, from the script's folder.
    const code = renameIn(
      statements
        .map((item) => [...item.comments, item.text].join("\n"))
        .join("\n\n")
        .replace(/(\bfrom\s+)(['"])(\.[^'"\n]*)\2/g, (_, from: string, quote: string, path: string) => `${from}${quote}${fromScript(file, path)}${quote}`),
      renames,
    );
    for (const item of imports) groovyImports.add(item.text);
    if (code.trim()) broughtIn.push(code);
    // Functions its code calls, included from where the script is.
    for (const called of calledNames(code)) {
      const step = scope.get(called);
      if (step?.kind !== "step" || step.path === null || !/^[a-z]/.test(called) || includes.has(called)) continue;
      includes.set(called, `include { ${step.name === called ? called : `${step.name} as ${called}`} } from '${step.path}'`);
    }
    // The variables its workflows read: those for the whole file.
    const variablesOfFile = new Map([...scriptLevelNames(text)].map((name) => [name, renames.get(name) ?? name]));
    carriedFiles.set(file, variablesOfFile);
    return variablesOfFile;
  };

  const entryBody = blockBody(entry.text);
  const entryMain = workflowSections(entryBody).main;
  /** Variables in use once everything is in one workflow. */
  const variables = new Set([...assignedNames(entryMain)]);
  /** Steps called (by the name the code calls them). */
  const stepsCalled = new Set([...calledNames(entryMain)].filter((name) => scriptScope.get(name)?.kind === "step"));
  /** Includes the script needs for steps of the written-out subworkflows: by name in the script. */
  const includes = new Map<string, string>();
  const groupNames = new Set<string>();
  const groups = new Map<string, string>();
  /** Each group's own parent: the subworkflow that calls it. */
  const parentOf = new Map<string, string>();
  const expanded: string[] = [];
  const callPaths = new Map<string, string[]>();

  // Closures' parameters anywhere in the project: a variable of that name in
  // the one workflow would be declared again where they are (strict syntax).
  const parameters = new Set([source, ...Object.values(projectFiles)].flatMap((text) => [...closureParameterNames(text)]));
  const unique = (name: string, taken: Set<string>, suffix: string): string => {
    if (!taken.has(name) && !parameters.has(name)) return name;
    const tagged = `${name}_${suffix}`;
    if (!taken.has(tagged)) return tagged;
    let index = 2;
    while (taken.has(`${tagged}_${index}`)) index += 1;
    return `${tagged}_${index}`;
  };
  const uniqueStep = (name: string): string => {
    if (!stepsCalled.has(name) && !includes.has(name)) return name;
    let index = 2;
    while (stepsCalled.has(`${name}_${index}`) || includes.has(`${name}_${index}`)) index += 1;
    return `${name}_${index}`;
  };

  /** What reads written-out subworkflows' outputs (`NAME.out.x`, `NAME.out[0]`) reads what they emit. */
  const readOutputs = (code: string, emitted: Map<string, Array<{ name: string; expression: string }>>): string => {
    if (emitted.size === 0) return code;
    const masked = maskSource(code, { keepInterpolations: true });
    const names = [...emitted.keys()].map(escapeRegExp).join("|");
    const reference = new RegExp(`(?<![.\\w$])(${names})\\.out(?:\\.([A-Za-z_]\\w*)|\\[(\\d+)\\])?(?![\\w$])`, "g");
    let result = "";
    let last = 0;
    for (const match of masked.matchAll(reference)) {
      const emits = emitted.get(match[1]) ?? [];
      const at = match.index ?? 0;
      // All of them, read as one (`def out = NAME.out`, then `out.bam`): by name.
      if (!match[2] && !match[3] && emits.length > 1) {
        result += `${code.slice(last, at)}[${emits.map((emit) => `${emit.name}: ${emit.expression}`).join(", ")}]`;
        last = at + match[0].length;
        continue;
      }
      const emit = match[2] ? emits.find((candidate) => candidate.name === match[2]) : emits[match[3] ? Number(match[3]) : 0];
      if (!emit) continue;
      result += code.slice(last, at) + emit.expression;
      last = at + match[0].length;
    }
    return result + code.slice(last);
  };

  /**
   * A workflow's main: with its subworkflow calls written out (each call on
   * its own line: `NAME(…)`, `x = NAME(…)`). Returns the code, what the
   * written-out ones emit (for its emit: section) and whether any was.
   */
  const expandCalls = (
    main: string,
    scope: Scope,
    depth: number,
    trail: string[],
    group: string | null,
  ): { code: string; emitted: Map<string, Array<{ name: string; expression: string }>>; nested: boolean } => {
    const emitted = new Map<string, Array<{ name: string; expression: string }>>();
    if (depth >= MAX_DEPTH) return { code: main, emitted, nested: false };
    // A subworkflow whose output is picked where it is called (`x = NAME(a).reads.map { … }`) is
    // called on a line of its own first, and the expression reads its output.
    main = pickedCallsApart(main, (name) => scope.get(name)?.kind === "workflow" && !trail.includes(name));
    main = resultCallsApart(main, (name) => scope.get(name)?.kind === "workflow" && !trail.includes(name));
    const masked = maskSource(main);
    // `x = NAME(…)`, or its emits apart: `(a, b) = NAME(…)`.
    const pattern = /(^|\n)([ \t]*)(?:([A-Za-z_]\w*|\([ \t]*[A-Za-z_]\w*(?:[ \t]*,[ \t]*[A-Za-z_]\w*)+[ \t]*\))[ \t]*=[ \t]*)?([A-Za-z_]\w*)[ \t]*\(/g;
    const pieces: string[] = [];
    let last = 0;
    for (let match = pattern.exec(masked); match; match = pattern.exec(masked)) {
      const resolved = scope.get(match[4]);
      if (resolved?.kind !== "workflow" || trail.includes(match[4])) continue;
      const open = (match.index ?? 0) + match[0].length - 1;
      const close = closingBracket(masked, open);
      if (close === -1) continue;
      // Only a call on its own, nothing after it on the line.
      const line = masked.slice(close + 1).match(/^[ \t;]*(?=\n|$)/);
      if (!line) continue;
      // `NAME(…)` with `.set { x }` on the next line is `x = NAME(…)`; any other chain there goes on from the
      // call, and the call stays.
      const after = masked.slice(close + 1 + line[0].length);
      const setLine = after.match(/^\n[ \t]*\.[ \t]*set[ \t]*\{[ \t]*([A-Za-z_]\w*)[ \t]*\}[ \t;]*(?=\n|$)/);
      if (!setLine && /^\n[ \t]*(?:\.|\||\?|:)/.test(after)) continue;
      const target = match[3] ?? setLine?.[1];
      if (match[3] && setLine) continue;
      const rest = line[0] + (setLine?.[0] ?? "");
      const args = splitArgs(readOutputs(main.slice(open + 1, close), emitted));
      const written = writeOut(match[4], resolved, args, depth + 1, [...trail, match[4]], group);
      const targets = target?.startsWith("(") ? target.slice(1, -1).split(",").map((name) => name.trim()) : target ? [target] : [];
      if (!written || (targets.length > 0 && written.emits.length !== targets.length)) continue;
      let start = (match.index ?? 0) + match[1].length;
      // The comments right above the call describe it: its group says that now.
      const above = masked.slice(last, start).match(/(?:^|\n)(?:[ \t]*\/\/[^\n]*\n)+$/);
      if (above) start -= above[0].length - (above[0].startsWith("\n") ? 1 : 0);
      pieces.push(readOutputs(main.slice(last, start), emitted));
      pieces.push(match[2] + written.code + targets.map((name, index) => `\n${markedLine(`${match[2]}${name} = ${written.emits[index].expression}`, group, match[2])}`).join(""));
      emitted.set(match[4], written.emits);
      last = close + 1 + rest.length;
      pattern.lastIndex = last;
    }
    if (emitted.size === 0) return { code: main, emitted, nested: false };
    pieces.push(readOutputs(main.slice(last), emitted));
    return { code: pieces.join(""), emitted, nested: true };
  };

  /** A subworkflow's call written out: its steps, and what it emits. */
  const writeOut = (
    name: string,
    resolved: Resolved & { kind: "workflow" },
    args: string[],
    depth: number,
    trail: string[],
    callerGroup: string | null,
  ): { code: string; emits: Array<{ name: string; expression: string }> } | null => {
    const read = workflowSections(blockBody(resolved.item.text));
    const scopeOfCalls = resolved.file ? scopeOf(resolved.file, files[resolved.file]) : scriptScope;
    // `STEP { x }` is `STEP(x)`: renamed and written out as calls are.
    const isStepOfFile = (step: string) => scopeOfCalls.get(step) !== undefined;
    const sections = { ...read, main: stepVariables(bracedStepCalls(read.main, isStepOfFile), isStepOfFile) };
    if (sections.publish.trim() || sections.onComplete.trim() || sections.onError.trim()) return null;
    const takes = takeNames(sections.take);
    if (args.length !== takes.length) return null;
    const scope = resolved.file ? scopeOf(resolved.file, files[resolved.file]) : scriptScope;
    const fileNames = resolved.file && resolved.file !== scriptPath ? carryTopLevel(resolved.file, scope) : new Map<string, string>();
    let group = name;
    for (let index = 2; groupNames.has(group); index += 1) group = `${name}_${index}`;
    groupNames.add(group);
    const suffix = lowerSnake(group) || group.toLowerCase();

    // Names that would clash in one workflow: its variables and its steps.
    const main = sections.main;
    // What its file's top-level code declares keeps its name: the body sets that variable.
    const assigned = new Set([...assignedNames(main)].filter((variable) => !fileNames.has(variable)));
    const substituted = new Map<string, string>();
    const preamble: string[] = [];
    // Nextflow runs an event handler (`workflow.onComplete { … }`) of a named workflow where `params`
    // is null: a take it reads keeps a variable of its own, set before.
    const maskedMain = maskSource(main);
    const handlers = [...maskedMain.matchAll(/\bworkflow\s*\.\s*on(?:Complete|Error)\s*\{/g)].map((match) => {
      const open = (match.index ?? 0) + match[0].length - 1;
      return maskedMain.slice(open, closingBracket(maskedMain, open) + 1);
    });
    takes.forEach((take, index) => {
      const argument = args[index];
      const readInHandler = /\bparams\b/.test(argument) && handlers.some((handler) => new RegExp(`(?<![\\w.$])${take}(?![\\w$])`).test(handler));
      if (readInHandler) assigned.add(take);
      else if (!assigned.has(take) && isSimple(argument)) substituted.set(take, argument);
      else if (!assigned.has(take) && isPlainValue(argument)) substituted.set(take, `(${argument})`);
      else assigned.add(take);
    });
    const renames = new Map<string, string>();
    for (const variable of assigned) {
      const renamed = unique(variable, variables, suffix);
      variables.add(renamed);
      if (renamed !== variable) renames.set(variable, renamed);
    }
    const stepNames = new Map<string, string>();
    for (const called of calledNames(main)) {
      const step = scope.get(called);
      if (step?.kind !== "step" || stepNames.has(called)) continue;
      // The script's own processes and functions are there already; only a second call needs a new name.
      if (step.path === null && !stepsCalled.has(called)) {
        stepsCalled.add(called);
        continue;
      }
      if (step.path === null) continue;
      const known = includes.get(called);
      const line = (alias: string) => `include { ${step.name === alias ? alias : `${step.name} as ${alias}`} } from '${step.path}'`;
      // A function can be included once and called anywhere.
      const isFunction = /^[a-z]/.test(called);
      if (isFunction && known === line(called)) continue;
      const alias = isFunction && !known ? called : uniqueStep(called);
      includes.set(alias, line(alias));
      if (!isFunction) {
        stepsCalled.add(alias);
        callPaths.set(alias, [...trail, called]);
      }
      if (alias !== called) stepNames.set(called, alias);
    }
    const fileRenames = [...fileNames].filter(([variable, renamed]) => variable !== renamed);
    const allRenames = new Map([...renames, ...stepNames, ...fileRenames]);
    /** Takes set from what the call passes: the caller's code, in the caller's group. */
    const passed = new Set<string>();
    const ownAssigned = assignedNames(main);
    takes.forEach((take, index) => {
      if (substituted.has(take)) return;
      // A value from the parameters alone is set in the subworkflow, which reads it (another
      // workflow's variables aren't seen there); one from the caller's channels, where they are.
      // A take the subworkflow sets again (`ch_versions = ch_versions.mix(…)`) starts there too:
      // it is one channel with the code that adds to it.
      const inside = readsOnlyGlobals(args[index]) || ownAssigned.has(take);
      preamble.push(markedLine(`${renames.get(take) ?? take} = ${args[index]}`, inside ? group : callerGroup));
      if (!ownAssigned.has(take)) passed.add(renames.get(take) ?? take);
    });

    let body = renameIn(main, allRenames);
    body = renameIn(body, substituted);
    // Its own if blocks are written in its group (those inside them too); a branch around its call is not.
    body = withGroupMarks(body, group);
    const groupsBefore = [...groupNames];
    const inner = expandCalls(body, scope, depth, trail, group);
    for (const nested of groupNames) if (!groupsBefore.includes(nested) && !parentOf.has(nested)) parentOf.set(nested, group);
    body = inner.code;

    // What it emits, as the caller reads it.
    const emits = emitEntries(sections.emit).map((emit) => {
      let expression = renameIn(renameIn(emit.expression, allRenames), substituted);
      expression = readOutputs(expression, inner.emitted);
      if (isSimple(expression)) return { name: emit.name, expression };
      const variable = unique(`${suffix}_${lowerSnake(emit.name) || emit.name}`, variables, "out");
      variables.add(variable);
      body += `\n${markedLine(`${variable} = ${expression}`, group)}`;
      return { name: emit.name, expression: variable };
    });

    const code = [...preamble, body.replace(/^\s*\n/, "").replace(/\s+$/, "")].join("\n");
    expanded.push(name);
    if (!groupEmits.has(group)) groupEmits.set(group, emits);
    if (!groupOrigins.has(group)) groupOrigins.set(group, { file: resolved.file ?? scriptPath, name: resolved.item.name, call: name });
    // Each subworkflow a group: its steps, and those of the ones it calls in theirs.
    for (const called of calledNames(body)) if (stepsCalled.has(called) && !groups.has(called)) groups.set(called, group);
    for (const variable of assignedNames(code)) if (!groups.has(variable) && !passed.has(variable)) groups.set(variable, group);
    return { code, emits };
  };

  const result = expandCalls(entryMain, scriptScope, 0, [], null);
  if (!result.nested) return none;

  // The entry workflow with its calls written out, and what else reads their outputs (publish:, …).
  const mainAt = entryBody.indexOf(entryMain);
  const restStart = mainAt + entryMain.length;
  const newBody = entryBody.slice(0, mainAt) + result.code + readOutputs(entryBody.slice(restStart), result.emitted);
  const open = maskSource(entry.text).indexOf("{");
  const newEntry = `${entry.text.slice(0, open + 1)}${newBody}}`;

  // Includes and definitions the script no longer calls go; the steps' includes come in.
  const stillUsed = mentionedNames(newEntry);
  const edits: Array<{ start: number; end: number; text: string }> = [];
  for (const item of items) {
    if (item === entry) {
      edits.push({ start: item.start, end: item.end, text: [...item.comments, newEntry].join("\n") });
    } else if (item.kind === "workflow" && item.name && scriptScope.get(item.name)?.kind === "workflow" && expanded.includes(item.name)) {
      const calledElsewhere = items.some((other) => other !== item && other !== entry && other.kind === "workflow" && calledNames(other.text).has(item.name));
      if (!stillUsed.has(item.name) && !calledElsewhere) edits.push({ start: item.start, end: item.end, text: "" });
    } else if (item.kind === "include") {
      const kept = readIncludeItem(item.text).filter(
        (include) => !(scriptScope.get(include.alias)?.kind === "workflow" && expanded.includes(include.alias) && !stillUsed.has(include.alias)),
      );
      if (kept.length === readIncludeItem(item.text).length) continue;
      edits.push({
        start: item.start,
        end: item.end,
        text: kept.map((include) => `include { ${include.name === include.alias ? include.name : `${include.name} as ${include.alias}`} } from '${include.path}'`).join("\n"),
      });
    }
  }
  const firstInclude = items.find((item) => item.kind === "include") ?? entry;
  const scriptImports = new Set(items.filter((item) => isTopLevelCode(item) && /^import\s/.test(item.text)).map((item) => item.text));
  const newImports = [...groovyImports].filter((line) => !scriptImports.has(line));
  const added = [...[...includes.values()].join("\n").split("\n").filter(Boolean), ...(broughtIn.length > 0 ? ["", ...broughtIn, ""] : [])].join("\n");
  let rebuilt = source;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    const text = edit.start === firstInclude.start && added ? `${added}\n${edit.text}` : edit.text;
    rebuilt = rebuilt.slice(0, edit.start) + text + rebuilt.slice(edit.end);
  }
  if (!edits.some((edit) => edit.start === firstInclude.start) && added) {
    rebuilt = `${rebuilt.slice(0, firstInclude.start)}${added}\n${rebuilt.slice(firstInclude.start)}`;
  }
  if (newImports.length > 0) rebuilt = `${newImports.join("\n")}\n\n${rebuilt}`;
  const groupParents = new Map<string, string[]>();
  for (const group of groupNames) {
    const parents: string[] = [];
    for (let parent = parentOf.get(group); parent && !parents.includes(parent); parent = parentOf.get(parent)) parents.unshift(parent);
    groupParents.set(group, parents);
  }
  return { source: rebuilt.replace(/\n{3,}/g, "\n\n"), groups, groupParents, expanded, callPaths, groupEmits, groupOrigins };
};
