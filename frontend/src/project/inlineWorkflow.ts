// A subworkflow ungrouped on the canvas, in the code as written (#410): its code in place
// of its call, in the workflow that called it. Its takes are what the call passed, the
// caller's `NAME.out.x` is what it emitted, and its own names that the caller has too
// are told apart. Null wherever that can't be done safely, and the caller is written
// from the canvas instead.

import { blockBody, maskSource, splitWorkflowStatements, withoutComments, workflowSections } from "../workflows/import/nextflowSource";

/** The arguments of the first call `name(...)` from `from` on, with where the call's brackets are. */
export const callAt = (code: string, masked: string, from: number): { open: number; close: number; args: string[] } | null => {
  const open = masked.indexOf("(", from);
  if (open === -1) return null;
  const args: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let index = open; index < masked.length; index += 1) {
    const char = masked[index];
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) {
      depth -= 1;
      if (depth === 0) {
        // A comma after the last argument adds none.
        if (code.slice(start, index).trim() !== "") args.push(code.slice(start, index).trim());
        return { open, close: index, args };
      }
    } else if (char === "," && depth === 1) {
      args.push(code.slice(start, index).trim());
      start = index + 1;
    }
  }
  return null;
};

const IDENTIFIER = /^[A-Za-z_]\w*$/;
/** `name`, `A.out.b`, `params.x`: passed or emitted as it is. */
const REFERENCE = /^[A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*$/;

const lowerSnake = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Code with strings and comments blanked, but the code in a double-quoted string's interpolations
 * (`"${outdir}/x"`, `"$outdir"`) kept: it reads names too.
 */
const codeOnly = (code: string): string => {
  const masked = maskSource(code).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (comment) => " ".repeat(comment.length));
  const out = masked.split("");
  // Strings by their quotes (their contents are blank in the masked code).
  let index = 0;
  while (index < masked.length) {
    const triple = ['"""', "'''"].find((mark) => masked.startsWith(mark, index));
    const quote = triple ?? (masked[index] === '"' || masked[index] === "'" ? masked[index] : "");
    if (!quote) {
      index += 1;
      continue;
    }
    const from = index + quote.length;
    const close = masked.indexOf(quote, from);
    if (close === -1) break;
    if (quote.startsWith('"')) {
      const text = code.slice(from, close);
      for (const match of text.matchAll(/\$\{([^}]*)\}|\$([A-Za-z_]\w*)/g)) {
        const inner = match[1] ?? match[2];
        const at = from + (match.index ?? 0) + (match[1] !== undefined ? 2 : 1);
        for (let k = 0; k < inner.length; k += 1) out[at + k] = inner[k];
      }
    }
    index = close + quote.length;
  }
  return out.join("");
};

/** The code with each name of `renames` replaced, outside strings (but in their interpolations) and comments; not after a `.`. */
const renamedNames = (code: string, renames: Map<string, string>): string => {
  if (renames.size === 0) return code;
  const masked = codeOnly(code);
  let out = "";
  let last = 0;
  for (const match of masked.matchAll(/(?<![\w.$])[A-Za-z_]\w*(?![\w$])/g)) {
    const to = renames.get(match[0]);
    if (to === undefined) continue;
    out += code.slice(last, match.index) + to;
    last = (match.index ?? 0) + match[0].length;
  }
  return out + code.slice(last);
};

/** The names code sets: `x = …`, `(a, b) = …`, `.set { x }`, `def x`. */
const setNames = (code: string): Set<string> => {
  const masked = maskSource(withoutComments(code));
  const names = new Set<string>();
  for (const match of masked.matchAll(/(?<![\w.$=!<>])([A-Za-z_]\w*)\s*=(?!=)/g)) names.add(match[1]);
  for (const match of masked.matchAll(/\(\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)+)\s*\)\s*=(?!=)/g)) for (const name of match[1].split(",")) names.add(name.trim());
  for (const match of masked.matchAll(/\.\s*(?:set|tap)\s*\{\s*([A-Za-z_]\w*)\s*\}/g)) names.add(match[1]);
  for (const match of masked.matchAll(/\bdef\s+([A-Za-z_]\w*)/g)) names.add(match[1]);
  return names;
};

/** The names closures in the code give their parameters. */
const closureNames = (code: string): Set<string> =>
  new Set(
    [...maskSource(code).matchAll(/\{\s*((?:[A-Za-z_]\w*\s*,\s*)*[A-Za-z_]\w*)\s*->/g)].flatMap((match) => match[1].split(",").map((name) => name.trim())),
  );

/** The steps code calls (`NAME(`, `NAME.out`). */
const stepsCalled = (code: string): Set<string> =>
  new Set([...maskSource(withoutComments(code)).matchAll(/(?<![\w.$])([A-Z][A-Z0-9_]*)\s*\(/g)].map((match) => match[1]));

/**
 * The caller's code with its one call of `name` (a statement of its own) replaced by the code of
 * `callee` (the subworkflow's text as written); null when that can't be done safely.
 */
export const inlinedCall = (caller: string, callee: string, name: string): string | null => {
  const sections = workflowSections(blockBody(callee));
  if (withoutComments(`${sections.publish}${sections.onComplete}${sections.onError}`).trim() !== "") return null;
  const takes = withoutComments(sections.take)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!takes.every((take) => IDENTIFIER.test(take))) return null;
  const emits: Array<{ name: string; expression: string }> = [];
  for (const statement of splitWorkflowStatements(sections.emit)) {
    const match = withoutComments(statement.text).trim().match(/^([A-Za-z_]\w*)\s*(?:=(?!=)\s*([\s\S]+))?$/);
    if (!match) return null;
    emits.push({ name: match[1], expression: (match[2] ?? match[1]).trim() });
  }

  // The call: once, a statement of its own.
  const masked = maskSource(caller).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (comment) => " ".repeat(comment.length));
  const calls = [...masked.matchAll(new RegExp(`(?<![\\w.$])${name}\\s*\\(`, "g"))];
  if (calls.length !== 1) return null;
  const at = calls[0].index ?? 0;
  const lineStart = caller.lastIndexOf("\n", at - 1) + 1;
  // A statement of its own, or what it emits set: `(a, b) = NAME(…)`, `x = NAME(…)` (one emit).
  const head = masked.slice(lineStart, at).match(/^([ \t]*)(?:\(\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*\)\s*=|([A-Za-z_]\w*)\s*=)?\s*$/);
  if (!head) return null;
  const indent = head[1];
  let assigned = head[2] ? head[2].split(",").map((part) => part.trim()) : head[3] ? [head[3]] : [];
  const call = callAt(caller, masked, at);
  if (!call || call.args.length !== takes.length) return null;
  // Its one emit set by a chained `.set { x }` (on this line or the next) is `x = NAME(…)`; another chain stays as written.
  let end = call.close + 1;
  const chained = /^\s*\.\s*set\s*\{\s*([A-Za-z_]\w*)\s*\}/.exec(masked.slice(end));
  if (chained && assigned.length === 0 && emits.length === 1) {
    assigned = [chained[1]];
    end += chained[0].length;
  } else if (/^\s*\./.test(masked.slice(end))) return null;
  const lineEnd = caller.indexOf("\n", end) === -1 ? caller.length : caller.indexOf("\n", end);
  if (masked.slice(end, lineEnd).trim() !== "") return null;
  // Elsewhere only its outputs, by name.
  if (assigned.length > 0 && assigned.length !== emits.length) return null;
  const emitted = new Set(emits.map((emit) => emit.name));
  const outputs = new RegExp(`(?<![\\w.$])${name}\\s*\\.\\s*out\\s*\\.\\s*([A-Za-z_]\\w*)(?![\\w$])`, "g");
  const used = new Set<string>();
  for (const match of masked.matchAll(outputs)) {
    if (!emitted.has(match[1])) return null;
    used.add(match[1]);
  }
  const mentions = [...masked.matchAll(new RegExp(`(?<![\\w.$])${name}(?![\\w$])`, "g"))].length;
  if (mentions !== 1 + [...masked.matchAll(outputs)].length) return null;

  const main = sections.main;
  // A step it calls that the caller calls too would be called twice.
  const callerSteps = stepsCalled(caller.slice(0, lineStart) + caller.slice(lineEnd));
  if ([...stepsCalled(main)].some((step) => callerSteps.has(step))) return null;

  // Its own names apart from the caller's.
  // Names, not properties (`params.index`, `A.out.stats`).
  const namesOf = (code: string) => maskSource(withoutComments(code)).match(/(?<![\w.$])[A-Za-z_]\w*/g) ?? [];
  const callerNames = new Set(namesOf(caller));
  const suffix = lowerSnake(name);
  const taken = new Set([...callerNames, ...namesOf(sections.main)]);
  const fresh = (base: string) => {
    let candidate = `${base}_${suffix}`;
    for (let n = 2; taken.has(candidate); n += 1) candidate = `${base}_${suffix}_${n}`;
    taken.add(candidate);
    return candidate;
  };
  const locals = setNames(main);
  // Where a name can't be replaced safely: as a closure's parameter, as a named argument.
  const closures = closureNames(main);
  const unclear = (local: string): boolean => {
    // (In a string only its interpolations read it: `"${name}"`, `"$name"`; those are renamed too.)
    const code = withoutComments(main);
    if (closures.has(local)) return true;
    return new RegExp(`(?<![\\w.$?])${escaped(local)}\\s*:(?!:)`).test(maskSource(code));
  };
  const renames = new Map<string, string>();
  for (const local of locals) if (callerNames.has(local) && !takes.includes(local)) renames.set(local, fresh(local));
  const prelude: string[] = [];
  takes.forEach((take, index) => {
    const arg = call.args[index];
    if (arg === take && !locals.has(take)) return;
    if (REFERENCE.test(arg) && !locals.has(take) && !unclear(take)) {
      renames.set(take, arg.replace(/\s+/g, ""));
      return;
    }
    const as = callerNames.has(take) ? fresh(take) : take;
    if (as !== take) renames.set(take, as);
    prelude.push(`${as} = ${arg}`);
  });
  if ([...renames.keys()].some(unclear)) return null;

  // Its code, indented where the call was.
  const lines = main.replace(/^\s*\n/, "").replace(/\s+$/, "").split("\n");
  const base = Math.min(...lines.filter((line) => line.trim() !== "").map((line) => line.match(/^[ \t]*/)?.[0].length ?? 0));
  const body = renamedNames(lines.map((line) => (line.trim() === "" ? "" : indent + line.slice(base))).join("\n"), renames);
  // Its emits the caller reads: written in place where they are a name, else set after its code.
  const emitted_: string[] = [];
  const readAs = new Map<string, string>();
  for (const emit of emits) {
    if (!used.has(emit.name)) continue;
    const expression = renamedNames(emit.expression, renames);
    if (REFERENCE.test(expression)) {
      readAs.set(emit.name, expression.replace(/\s+/g, ""));
      continue;
    }
    const variable = taken.has(emit.name) ? fresh(emit.name) : emit.name;
    taken.add(variable);
    emitted_.push(`${indent}${variable} = ${expression.replace(/\n/g, `\n${indent}`)}`);
    readAs.set(emit.name, variable);
  }
  // What the call's statement set: the emits, in their order.
  const set = assigned.flatMap((variable, index) => {
    const expression = renamedNames(emits[index].expression, renames).replace(/\n/g, `\n${indent}`);
    return expression === variable ? [] : [`${indent}${variable} = ${expression}`];
  });
  const block = [...prelude.map((line) => `${indent}${line}`), body, ...emitted_, ...set].join("\n");
  let result = caller.slice(0, lineStart) + block + caller.slice(lineEnd);
  // The caller's reads of its outputs.
  const resultMasked = maskSource(result).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (comment) => " ".repeat(comment.length));
  let out = "";
  let last = 0;
  for (const match of resultMasked.matchAll(outputs)) {
    out += result.slice(last, match.index) + (readAs.get(match[1]) as string);
    last = (match.index ?? 0) + match[0].length;
  }
  result = out + result.slice(last);
  return result;
};
