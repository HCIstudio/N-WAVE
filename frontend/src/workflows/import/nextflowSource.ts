// Reading the structure of a Nextflow script: where its strings and comments
// are, which bracket closes which, its top-level parts (params, includes,
// processes, workflows, functions, other code) and the statements of a
// workflow. Not a full Groovy parser: enough to find every part reliably,
// with the code of each part kept exactly as written.

/**
 * The text with the contents of comments and strings blanked (spaces), so
 * brackets, keywords and names found in it are code. Same length and lines.
 * Quotes stay; `${...}` in double-quoted strings is blanked too, unless
 * `keepInterpolations` is set (for finding the names code reads).
 */
export const maskSource = (text: string, { keepInterpolations = false } = {}): string => {
  // Importing a pipeline masks the same statements many times over.
  const cache = keepInterpolations ? maskedWithInterpolations : masked;
  const known = cache.get(text);
  if (known !== undefined) return known;
  const result = maskText(text, keepInterpolations);
  if (cache.size >= MASK_CACHE_SIZE) cache.clear();
  cache.set(text, result);
  return result;
};

/**
 * Code without its comments (strings kept as written): what `maskSource` reads as a comment, so a
 * `//` or `/*` inside a string or a slashy string stays.
 */
export const withoutComments = (text: string): string => {
  const masked = maskSource(text);
  let out = "";
  let index = 0;
  while (index < text.length) {
    if (masked.startsWith("//", index)) {
      const end = masked.indexOf("\n", index);
      index = end === -1 ? text.length : end;
      continue;
    }
    if (masked.startsWith("/*", index)) {
      const end = masked.indexOf("*/", index + 2);
      const skipped = text.slice(index, end === -1 ? text.length : end + 2);
      out += skipped.replace(/[^\n]/g, "");
      index = end === -1 ? text.length : end + 2;
      continue;
    }
    out += text[index];
    index += 1;
  }
  return out;
};

const MASK_CACHE_SIZE = 5000;
const masked = new Map<string, string>();
const maskedWithInterpolations = new Map<string, string>();

const maskText = (text: string, keepInterpolations: boolean): string => {
  const out = text.split("");
  /** Code inside strings (`${x}`, `$x`), shown again when keepInterpolations is set. */
  const interpolations: Array<[number, number]> = [];
  // Comments keep their line breaks; strings don't, so a multi-line string
  // never looks like the end of a statement.
  const blank = (from: number, to: number, keepLines = true) => {
    for (let index = from; index < to; index += 1) if (!keepLines || out[index] !== "\n") out[index] = " ";
  };
  let index = 0;
  // The last code character before index (for telling `/` apart).
  let previous = "";

  const scanString = (start: number, quote: string): number => {
    // Returns the index after the closing quote.
    const triple = text.startsWith(quote.repeat(3), start);
    const close = triple ? quote.repeat(3) : quote;
    let position = start + close.length;
    const interpolates = quote === '"' || quote === "/";
    while (position < text.length) {
      const char = text[position];
      if (char === "\\" && quote !== "/") {
        position += 2;
        continue;
      }
      if (quote === "/" && char === "\\" && text[position + 1] === "/") {
        position += 2;
        continue;
      }
      if (!triple && quote !== "/" && char === "\n") return position; // unterminated: stop at line end
      if (interpolates && char === "$" && text[position + 1] === "{") {
        const end = scanCode(position + 2, "}");
        interpolations.push([position + 2, end - 1]);
        position = end;
        continue;
      }
      if (interpolates && quote !== "/" && char === "$" && /[A-Za-z_]/.test(text[position + 1] ?? "")) {
        const name = text.slice(position + 1).match(/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/)?.[0] ?? "";
        interpolations.push([position + 1, position + 1 + name.length]);
        position += 1 + name.length;
        continue;
      }
      if (text.startsWith(close, position)) return position + close.length;
      position += 1;
    }
    return position;
  };

  // Scan code until the matching `end` bracket (or the end); returns the index after it.
  const scanCode = (start: number, end: string | null): number => {
    let position = start;
    let depth = 0;
    while (position < text.length) {
      const char = text[position];
      const next = text[position + 1];
      if (char === "/" && next === "/") {
        const lineEnd = text.indexOf("\n", position);
        position = lineEnd === -1 ? text.length : lineEnd;
        continue;
      }
      if (char === "/" && next === "*") {
        const close = text.indexOf("*/", position + 2);
        position = close === -1 ? text.length : close + 2;
        continue;
      }
      if (char === "'" || char === '"') {
        position = scanString(position, char);
        previous = char;
        continue;
      }
      if (char === "$" && next === "/") {
        const close = text.indexOf("/$", position + 2);
        position = close === -1 ? text.length : close + 2;
        previous = "/";
        continue;
      }
      // A slashy string where no division can be: after an operator, `(` or `,`; one that starts
      // with a space (`/ +--x/`) only right after `(`, `,`, `[` or `=`, where `a / b` can't be.
      if (char === "/" && /^$|[(,=~!&|[{:?;+\-*%<>^\n]$/.test(previous) && (next !== " " || /^[(,=[]$/.test(previous)) && next !== "=") {
        position = scanString(position, "/");
        previous = "/";
        continue;
      }
      if (end && (char === "{" || char === "(" || char === "[")) depth += 1;
      if (end && (char === "}" || char === ")" || char === "]")) {
        if (depth === 0 && char === end) return position + 1;
        depth -= 1;
      }
      if (!/\s/.test(char)) previous = /\w/.test(char) ? (isKeywordEnd(text, position) ? "=" : "a") : char;
      else if (char === "\n" && previous !== "") previous = previous === "a" || previous === ")" || previous === "]" || previous === "}" ? "\n" : previous;
      position += 1;
    }
    return position;
  };

  // A word like `return` lets a regex follow it.
  const isKeywordEnd = (source: string, position: number): boolean => {
    if (/\w/.test(source[position + 1] ?? "")) return false;
    const word = source.slice(Math.max(0, position - 5), position + 1);
    return /(^|\W)return$/.test(word);
  };

  // Walk the whole text once, blanking what isn't code.
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (char === "/" && next === "/") {
      const lineEnd = text.indexOf("\n", index);
      const end = lineEnd === -1 ? text.length : lineEnd;
      blank(index + 2, end);
      index = end;
      continue;
    }
    if (char === "/" && next === "*") {
      const close = text.indexOf("*/", index + 2);
      const end = close === -1 ? text.length : close + 2;
      blank(index + 2, Math.max(index + 2, end - 2));
      index = end;
      continue;
    }
    if (char === "'" || char === '"') {
      const end = scanString(index, char);
      const quoteLength = text.startsWith(char.repeat(3), index) ? 3 : 1;
      blank(index + quoteLength, Math.max(index + quoteLength, end - quoteLength), false);
      index = end;
      previous = char;
      continue;
    }
    if (char === "$" && next === "/") {
      const close = text.indexOf("/$", index + 2);
      const end = close === -1 ? text.length : close + 2;
      blank(index + 2, Math.max(index + 2, end - 2), false);
      index = end;
      previous = "/";
      continue;
    }
    if (char === "/" && /^$|[(,=~!&|[{:?;+\-*%<>^\n]$/.test(previous) && (next !== " " || /^[(,=[]$/.test(previous)) && next !== "=") {
      const end = scanString(index, "/");
      blank(index + 1, Math.max(index + 1, end - 1), false);
      index = end;
      previous = "/";
      continue;
    }
    if (!/\s/.test(char)) previous = /\w/.test(char) ? (isKeywordEnd(text, index) ? "=" : "a") : char;
    else if (char === "\n") previous = previous === "" ? "" : "\n";
    index += 1;
  }
  if (keepInterpolations) {
    for (const [from, to] of interpolations) {
      const code = maskSource(text.slice(from, to), { keepInterpolations });
      for (let position = from; position < to; position += 1) out[position] = code[position - from];
    }
  }
  return out.join("");
};

/** The index of the bracket that closes the one at `open` (in masked text), or -1. */
export const closingBracket = (masked: string, open: number): number => {
  const pairs: Record<string, string> = { "{": "}", "(": ")", "[": "]" };
  const stack: string[] = [];
  for (let index = open; index < masked.length; index += 1) {
    const char = masked[index];
    if (pairs[char]) stack.push(pairs[char]);
    else if (char === "}" || char === ")" || char === "]") {
      if (stack.pop() !== char) return -1;
      if (stack.length === 0) return index;
    }
  }
  return -1;
};

export type TopLevelKind =
  | "params"
  | "include"
  | "process"
  | "workflow"
  | "function"
  | "config"
  | "enable"
  | "output"
  | "other";

export interface TopLevelItem {
  kind: TopLevelKind;
  /** Process, workflow (empty for the entry workflow) or function name; param name. */
  name: string;
  /** The code as written, without the comments before it. */
  text: string;
  /** The `//` and `/* *\/` comments right before it, as written. */
  comments: string[];
  start: number;
  end: number;
}

/** Where the statement starting at `start` (masked text, top level) ends. */
const statementEnd = (masked: string, start: number): number => {
  let index = start;
  let depth = 0;
  while (index < masked.length) {
    const char = masked[index];
    if (char === "{" || char === "(" || char === "[") depth += 1;
    else if (char === "}" || char === ")" || char === "]") depth = Math.max(0, depth - 1);
    else if ((char === "\n" || char === ";") && depth === 0) {
      const rest = masked.slice(index + 1);
      // The next line of code: past blank lines and lines with only a comment.
      const nextLine = rest.match(/^(?:[ \t\r]*(?:\/\/[^\n]*)?\n)*[ \t]*([^\n]*)/)?.[1] ?? "";
      const before = masked.slice(start, index).replace(/\/\/[^\n]*$/, "").trimEnd();
      // A line that goes on: `.map {…}`, an operator at the end of this one.
      if (char === "\n" && (/^(\.|\?|:|\+|\|\||&&|\||\*|-(?!>))/.test(nextLine) || /[=+.,(|&?:*-]$/.test(before))) {
        index += 1;
        continue;
      }
      return index;
    }
    index += 1;
  }
  return index;
};

/** The comments right before `start` (only blank lines between them and it). */
const leadingComments = (text: string, masked: string, from: number, start: number): { comments: string[]; at: number } => {
  const comments: string[] = [];
  let at = start;
  // Walk back over whitespace and comments.
  const region = text.slice(from, start);
  const maskedRegion = masked.slice(from, start);
  const pieces: Array<{ text: string; offset: number }> = [];
  const pattern = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
  for (const match of region.matchAll(pattern)) {
    // Only real comments (masked text keeps their slashes).
    if (maskedRegion.slice(match.index ?? 0, (match.index ?? 0) + 2) !== match[0].slice(0, 2)) continue;
    pieces.push({ text: match[0], offset: from + (match.index ?? 0) });
  }
  // Keep the run of comments that only whitespace separates from the item.
  let cursor = start;
  for (let index = pieces.length - 1; index >= 0; index -= 1) {
    const piece = pieces[index];
    const between = text.slice(piece.offset + piece.text.length, cursor);
    if (between.trim() !== "" || /\n\s*\n/.test(between)) break;
    comments.unshift(piece.text);
    cursor = piece.offset;
    at = piece.offset;
  }
  return { comments, at };
};

/** The parts of a script at its top level, in order. */
export const topLevelItems = (text: string): TopLevelItem[] => {
  const masked = maskSource(text);
  const items: TopLevelItem[] = [];
  let index = 0;
  let lastEnd = 0;
  while (index < masked.length) {
    // Skip whitespace and comments (masked comments are blank).
    const rest = masked.slice(index);
    const lead = rest.match(/^(\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)+/);
    if (lead) {
      index += lead[0].length;
      continue;
    }
    const start = index;
    const head = masked.slice(start, start + 400);
    let kind: TopLevelKind = "other";
    let name = "";
    let end: number;
    const block = (open: number) => {
      const close = closingBracket(masked, open);
      return close === -1 ? masked.length : close + 1;
    };
    const process = head.match(/^process\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/);
    const workflow = head.match(/^workflow(?:\s+([A-Za-z_][A-Za-z0-9_]*))?\s*\{/);
    const output = head.match(/^output\s*\{/);
    const include = head.match(/^include\s*\{/);
    const fn = head.match(/^def\s+(?:[A-Za-z_][\w<>,\s]*\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\([^)]*\)\s*\{/);
    const param = head.match(/^params\.([A-Za-z_][A-Za-z0-9_.]*)\s*=(?!=)/);
    if (process) {
      kind = "process";
      name = process[1];
      end = block(start + process[0].length - 1);
    } else if (workflow) {
      kind = "workflow";
      name = workflow[1] ?? "";
      end = block(start + workflow[0].length - 1);
    } else if (output) {
      kind = "output";
      end = block(start + output[0].length - 1);
    } else if (include) {
      kind = "include";
      end = statementEnd(masked, start);
    } else if (fn) {
      kind = "function";
      name = fn[1];
      end = block(start + fn[0].length - 1);
    } else if (param) {
      kind = "params";
      name = param[1];
      end = statementEnd(masked, start);
    } else if (/^nextflow\.(enable|preview)\./.test(head)) {
      kind = "enable";
      end = statementEnd(masked, start);
    } else {
      // `workflow.onComplete { … }` and the like run as they are.
      end = statementEnd(masked, start);
    }
    if (end <= start) end = start + 1;
    const { comments, at } = leadingComments(text, masked, lastEnd, start);
    items.push({ kind, name, text: text.slice(start, end).trim(), comments, start: at, end });
    index = end;
    lastEnd = end;
  }
  return items;
};

/** The N-WAVE config comment's content (`params { … } process { … }`), or "". */
export const embeddedConfig = (text: string): string => {
  const match = text.match(/\/\*\s*N-WAVE_NEXTFLOW_CONFIG\s*([\s\S]*?)\*\//);
  return match ? match[1].replace(/\*\\\//g, "*/").trim() : "";
};

export interface WorkflowSections {
  take: string;
  main: string;
  emit: string;
  publish: string;
  onComplete: string;
  onError: string;
}

/** take:, main:, emit:, publish:, onComplete: and onError: of a workflow block's body (main: is all when there are none). */
export const workflowSections = (body: string): WorkflowSections => {
  const masked = maskSource(body);
  const label = /(^|\n)[ \t]*(take|main|emit|publish|onComplete|onError)\s*:/g;
  const marks = [...masked.matchAll(label)].map((match) => ({
    name: match[2],
    start: (match.index ?? 0) + match[0].length,
    at: match.index ?? 0,
  }));
  if (marks.length === 0) return { take: "", main: body, emit: "", publish: "", onComplete: "", onError: "" };
  const part = (name: string) => {
    const index = marks.findIndex((mark) => mark.name === name);
    if (index === -1) return "";
    return body.slice(marks[index].start, marks[index + 1]?.at ?? body.length);
  };
  return {
    take: part("take"),
    main: part("main"),
    emit: part("emit"),
    publish: part("publish"),
    onComplete: part("onComplete"),
    onError: part("onError"),
  };
};

/** The body of a `name { … }` block (process, workflow), without the braces. */
export const blockBody = (blockText: string): string => {
  const masked = maskSource(blockText);
  const open = masked.indexOf("{");
  const close = open === -1 ? -1 : closingBracket(masked, open);
  return open === -1 ? "" : blockText.slice(open + 1, close === -1 ? blockText.length : close);
};

export interface Statement {
  /** The code as written (several lines for chains and blocks). */
  text: string;
  /** Its first line's indentation: later lines are indented from there. */
  column: number;
  /** A blank line separates it from the statement before. */
  blankBefore?: boolean;
  /** Comments right before it. */
  comments: string[];
  /** Where it starts in the code it was read from. */
  start?: number;
}

/** The comment that says which group (subworkflow) a statement is written in; the import reads and drops it. */
export const GROUP_MARK = "// N-WAVE group:";
const GROUP_MARK_ABOVE = /(?:^|\n)([ \t]*\/\/ N-WAVE group: [A-Za-z_]\w*[ \t]*)\n[ \t]*$/;

/**
 * Code with each of its own statements (an if block whole, not what is inside it) marked as in the
 * group: the nodes the import makes of them are in it, however they are named.
 */
export const withGroupMarks = (code: string, group: string | null): string => {
  if (!group) return code;
  let result = code;
  for (const statement of splitWorkflowStatements(code).reverse()) {
    const start = statement.start ?? -1;
    const lineStart = code.lastIndexOf("\n", start - 1) + 1;
    if (start < 0 || code.slice(lineStart, start).trim() !== "") continue;
    result = `${result.slice(0, lineStart)}${code.slice(lineStart, start)}${GROUP_MARK} ${group}\n${result.slice(lineStart)}`;
  }
  return result;
};

/**
 * The statements of a workflow's main: section, each with the comments
 * before it. `if`/`else` blocks stay whole, as one statement.
 */
export const splitWorkflowStatements = (main: string): Statement[] => {
  const masked = maskSource(main);
  const statements: Statement[] = [];
  let index = 0;
  let lastEnd = 0;
  while (index < masked.length) {
    const lead = masked.slice(index).match(/^(\s|;|\/\/[^\n]*|\/\*[\s\S]*?\*\/)+/);
    if (lead) {
      index += lead[0].length;
      continue;
    }
    const start = index;
    let end = statementEnd(masked, start);
    // `if (…) { … } else { … }`, `try { … } catch …`: the whole chain.
    if (/^(if|for|while|try)\b/.test(masked.slice(start, start + 6))) {
      let cursor = start;
      for (;;) {
        const open = masked.indexOf("{", cursor);
        if (open === -1) break;
        const close = closingBracket(masked, open);
        if (close === -1) {
          cursor = masked.length;
          break;
        }
        cursor = close + 1;
        const after = masked.slice(cursor).match(/^\s*(else\s+if\b[^{]*|else|catch\s*\([^)]*\)|finally)\s*\{/);
        if (!after) break;
        cursor += after[0].length - 1;
      }
      end = Math.max(end, cursor);
    }
    if (end <= start) end = start + 1;
    const { comments } = leadingComments(main, masked, lastEnd, start);
    const text = main.slice(start, end).trim();
    const column = start - (main.lastIndexOf("\n", start - 1) + 1);
    // From the end of the last statement to this one (and its comments).
    const gapEnd = comments.length > 0 ? main.lastIndexOf(comments[0], start) : start;
    const blankBefore = /\n[ \t]*\n/.test(main.slice(lastEnd, gapEnd));
    if (text) statements.push({ text, comments, column, blankBefore, start });
    index = end;
    lastEnd = end;
  }
  return statements;
};

/** `include { A; B as C } from 'path'`: [process name, name in this script, path]. */
export const readIncludeItem = (text: string): Array<{ name: string; alias: string; path: string }> => {
  const match = text.match(/include\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/);
  if (!match) return [];
  return match[1]
    .split(/[;\n]/)
    .map((part) => part.trim().match(/^([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?$/))
    .filter((names): names is RegExpMatchArray => names !== null)
    .map((names) => ({ name: names[1], alias: names[2] ?? names[1], path: match[2] }));
};

/**
 * The includes a top-level item makes: an include's, or those in a block of script code
 * (`if (params.platform == 'illumina') { include { A as B } … } else { include { C as B } … }`),
 * the first of each name: the one the default parameters usually pick.
 */
export const includesOfItem = (item: TopLevelItem): Array<{ name: string; alias: string; path: string }> => {
  if (item.kind === "include") return readIncludeItem(item.text);
  if (item.kind !== "other" || !/\binclude\s*\{/.test(item.text)) return [];
  const seen = new Set<string>();
  return [...withoutComments(item.text).matchAll(/\binclude\s*\{[^}]*\}\s*from\s*['"][^'"]+['"]/g)]
    .flatMap((match) => readIncludeItem(match[0]))
    .filter((include) => !seen.has(include.alias) && Boolean(seen.add(include.alias)));
};

const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/g;

/** Variables a statement defines: `x = …`, `(a, b) = …`, `.set { x }`, `.tap { x }`. */
export const definedNames = (statement: string): string[] => {
  const masked = maskSource(statement);
  const names: string[] = [];
  const single = masked.match(/^\s*(?:def\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/);
  if (single) names.push(single[1]);
  const tuple = masked.match(/^\s*(?:def\s+)?\(([^)]*)\)\s*=(?!=)/);
  if (tuple) names.push(...tuple[1].split(",").map((name) => name.trim()).filter((name) => /^\w+$/.test(name)));
  for (const set of masked.matchAll(/\.(?:set|tap)\s*\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g)) names.push(set[1]);
  // `if (…) { ch = … } else { ch = … }`: what the branches assign (not `def`, which stays inside).
  if (/^\s*(if|try)\b/.test(masked)) {
    for (const assigned of masked.matchAll(/(?:^|\n|\{)\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/g)) names.push(assigned[1]);
  }
  return [...new Set(names)];
};

/**
 * Names a statement reads that `known` holds (channels defined before), and
 * the steps whose outputs it reads (`STEP.out`, `STEP.out.reads`).
 */
export const usedNames = (
  statement: string,
  known: Set<string>,
): { variables: string[]; outputs: Array<{ step: string; emit: string | null; text: string }> } => {
  const masked = maskSource(statement, { keepInterpolations: true });
  const variables = new Set<string>();
  const outputs: Array<{ step: string; emit: string | null; text: string }> = [];
  for (const match of masked.matchAll(/(?<![.\w])([A-Za-z_][A-Za-z0-9_]*)\.out(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\])?(?!\w)/g)) {
    outputs.push({ step: match[1], emit: match[2] ?? (match[3] !== undefined ? `[${match[3]}]` : null), text: match[0] });
  }
  for (const match of masked.matchAll(IDENTIFIER)) {
    const name = match[0];
    const before = masked[(match.index ?? 0) - 1] ?? "";
    if (before === "." || !known.has(name)) continue;
    variables.add(name);
  }
  return { variables: [...variables], outputs };
};

/**
 * A chain of conditions: `if (a) { … } else if (b) { … } else { … }`, or a
 * `switch` read as one (`case 'x':` is `subject == 'x'`, `default:` the else;
 * cases without code share the next one's). Null for anything else: a block
 * without braces, a case that falls through to code below it, code after it.
 */
export interface ConditionalChain {
  conditions: string[];
  /** One body per condition. */
  bodies: string[];
  elseBody: string | null;
  /** A switch: what it switched on. */
  switchOn?: string;
}

export const readConditionalChain = (text: string): ConditionalChain | null => readIfChain(text) ?? readSwitch(text);

const readIfChain = (text: string): ConditionalChain | null => {
  const masked = maskSource(text);
  const conditions: string[] = [];
  const bodies: string[] = [];
  let at = 0;
  const block = (from: number): { body: string; end: number } | null => {
    const start = masked.slice(from).match(/^\s*\{/);
    if (!start) return null;
    const brace = from + start[0].length - 1;
    const end = closingBracket(masked, brace);
    return end === -1 ? null : { body: text.slice(brace + 1, end), end: end + 1 };
  };
  for (;;) {
    const head = masked.slice(at).match(conditions.length === 0 ? /^\s*if\s*\(/ : /^\s*else\s+if\s*\(/);
    if (!head) break;
    const open = at + head[0].length - 1;
    const close = closingBracket(masked, open);
    if (close === -1) return null;
    const condition = text.slice(open + 1, close).replace(/\s+/g, " ").trim();
    const body = block(close + 1);
    if (!body || !condition) return null;
    conditions.push(condition);
    bodies.push(body.body);
    at = body.end;
  }
  if (conditions.length === 0) return null;
  const rest = masked.slice(at);
  if (/^\s*$/.test(rest)) return { conditions, bodies, elseBody: null };
  const keyword = rest.match(/^\s*else\b/);
  if (!keyword) return null;
  const otherwise = block(at + keyword[0].length);
  if (!otherwise || !/^\s*$/.test(masked.slice(otherwise.end))) return null;
  return { conditions, bodies, elseBody: otherwise.body };
};

const readSwitch = (text: string): ConditionalChain | null => {
  const masked = maskSource(text);
  const head = masked.match(/^\s*switch\s*\(/);
  if (!head) return null;
  const open = head[0].length - 1;
  const close = closingBracket(masked, open);
  if (close === -1) return null;
  const subject = text.slice(open + 1, close).trim();
  const brace = masked.indexOf("{", close);
  if (brace === -1 || masked.slice(close + 1, brace).trim()) return null;
  const end = closingBracket(masked, brace);
  if (end === -1 || masked.slice(end + 1).trim()) return null;
  // The labels at the switch's own depth.
  const labels: Array<{ start: number; end: number; value: string | null }> = [];
  let depth = 0;
  for (let index = brace + 1; index < end; index += 1) {
    const char = masked[index];
    if (char === "{" || char === "(" || char === "[") depth += 1;
    else if (char === "}" || char === ")" || char === "]") depth -= 1;
    if (depth !== 0) continue;
    const label = masked.slice(index, index + 200).match(/^(case\s+([^:\n]+?)|default)\s*:/);
    if (label && /[\s;{]/.test(masked[index - 1] ?? " ")) {
      labels.push({ start: index, end: index + label[0].length, value: label[2] ? text.slice(index + 5, index + 5 + label[2].length).trim() : null });
      index += label[0].length - 1;
    }
  }
  if (labels.length === 0 || masked.slice(brace + 1, labels[0].start).trim()) return null;
  const conditions: string[] = [];
  const bodies: string[] = [];
  let elseBody: string | null = null;
  let values: string[] = [];
  for (const [position, label] of labels.entries()) {
    const code = text.slice(label.end, labels[position + 1]?.start ?? end);
    const last = position === labels.length - 1;
    if (label.value === null) {
      // default: the last label, its code the else.
      if (!last || values.length > 0) return null;
      elseBody = code.replace(/\bbreak\s*;?\s*$/, "");
      continue;
    }
    values.push(label.value);
    if (!code.trim()) continue;
    const ends = /\bbreak\s*;?\s*$/.test(code.trim());
    // Code that falls through into the next case isn't a chain of conditions.
    if (!ends && !last) return null;
    conditions.push(values.map((value) => `${subject} == ${value}`).join(" || "));
    bodies.push(code.replace(/\bbreak\s*;?\s*$/, ""));
    values = [];
  }
  if (values.length > 0 || conditions.length === 0) return null;
  return { conditions, bodies, elseBody, switchOn: subject };
};

/** The parts of a pipe, `a | B | view` → a, B, view (not `||`, and only at the top level). */
const pipeParts = (text: string): string[] | null => {
  const masked = maskSource(text);
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < masked.length; index += 1) {
    const char = masked[index];
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    else if (char === "|" && depth === 0) {
      if (masked[index + 1] === "|" || masked[index - 1] === "|") return null;
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    } else if (char === "&" && depth === 0) return null;
  }
  if (parts.length === 0) return null;
  parts.push(text.slice(start).trim());
  return parts.every(Boolean) ? parts : null;
};

/**
 * A statement that pipes channels through the workflow's steps, written as
 * the calls it makes: `channel.of(1) | A | B | view` → `A(channel.of(1))`,
 * `B(A.out)`, `B.out.view()`. Other parts are channel operators applied in
 * between (`| map { … }` → `.map { … }`). Null when it pipes through no step
 * (a pipe of operators stays as written), or when it isn't a plain pipe.
 */
export const expandPipe = (statement: string, isStep: (name: string) => boolean): string[] | null => {
  const assignment = maskSource(statement).match(/^\s*(?:def\s+)?([A-Za-z_]\w*)\s*=(?!=)\s*/);
  const body = assignment ? statement.slice(assignment[0].length) : statement;
  const parts = pipeParts(body);
  if (!parts?.slice(1).some((part) => isStep(part))) return null;
  const calls: string[] = [];
  let current = parts[0];
  for (const part of parts.slice(1)) {
    if (isStep(part)) {
      calls.push(`${part}(${current})`);
      current = `${part}.out`;
    } else if (/^[A-Za-z_]\w*(\s*\(|\s*\{|$)/.test(part)) {
      // An operator: `view`, `view()`, `map { … }`, `collect()`.
      current = `${current}.${/^[A-Za-z_]\w*$/.test(part) ? `${part}()` : part}`;
    } else return null;
  }
  if (assignment) calls.push(`${assignment[1]} = ${current}`);
  else if (!/^[A-Za-z_]\w*\.out$/.test(current)) calls.push(current);
  return calls;
};

/**
 * Steps called with their argument in braces (`SAMTOOLS_INDEX { ch_bam }`: Groovy passes the block,
 * and Nextflow calls the step with what it gives) written as calls (`SAMTOOLS_INDEX(ch_bam)`). Only
 * a statement of its own, with one expression and no closure parameters in the braces.
 */
export const bracedStepCalls = (main: string, isStep: (name: string) => boolean): string => {
  const masked = maskSource(main);
  const pattern = /(^|\n)([ \t]*)([A-Za-z_]\w*)[ \t]*\{/g;
  let result = "";
  let last = 0;
  for (let match = pattern.exec(masked); match; match = pattern.exec(masked)) {
    if (!isStep(match[3])) continue;
    const open = match.index + match[0].length - 1;
    const close = closingBracket(masked, open);
    if (close === -1 || !/^[ \t;]*(?=\n|$)/.test(masked.slice(close + 1))) continue;
    const body = masked.slice(open + 1, close);
    // One expression: no closure parameters, no statements one after another.
    if (/->/.test(body) || body.trim() === "" || splitWorkflowStatements(main.slice(open + 1, close)).length !== 1) continue;
    result += `${main.slice(last, open).replace(/[ \t]+$/, "")}(${main.slice(open + 1, close).trim()})`;
    last = close + 1;
    pattern.lastIndex = last;
  }
  return result + main.slice(last);
};

/**
 * A variable that holds a step (`ch_out = STAR_ALIGN`, in each arm of an if/else) and is read only
 * for its outputs (`ch_out.out.bam`): each arm sets a variable per output read
 * (`ch_out_bam = STAR_ALIGN.out.bam`) and the code reads that, as Nextflow would. A `ch_out = null`
 * before goes.
 */
export const stepVariables = (main: string, isStep: (name: string) => boolean): string => {
  const masked = maskSource(main);
  const sets = new Map<string, Array<{ start: number; end: number; indent: string; step: string | null }>>();
  for (const match of masked.matchAll(/(^|\n)([ \t]*)(?:def[ \t]+)?([A-Za-z_]\w*)[ \t]*=[ \t]*([A-Za-z_]\w*)[ \t]*;?[ \t]*(?=\n|$)/g)) {
    const value = match[4];
    if (value !== "null" && !isStep(value)) continue;
    const start = (match.index ?? 0) + match[1].length;
    const list = sets.get(match[3]) ?? [];
    list.push({ start, end: start + match[0].length - match[1].length, indent: match[2], step: value === "null" ? null : value });
    sets.set(match[3], list);
  }
  const edits: Array<{ start: number; end: number; text: string }> = [];
  for (const [name, assignments] of sets) {
    if (!assignments.some((assignment) => assignment.step)) continue;
    const inside = (at: number) => assignments.some((assignment) => at >= assignment.start && at < assignment.end);
    const reads: Array<{ start: number; end: number; emit: string }> = [];
    let other = false;
    for (const match of masked.matchAll(new RegExp(`(?<![.\\w$])${name}(?![\\w$])`, "g"))) {
      const at = match.index ?? 0;
      if (inside(at)) continue;
      const read = masked.slice(at + name.length).match(/^\s*\.\s*out\s*\.\s*([A-Za-z_]\w*)(?![\w$(])/);
      if (!read) {
        other = true;
        break;
      }
      reads.push({ start: at, end: at + name.length + read[0].length, emit: read[1] });
    }
    // Read otherwise (passed on whole, `.out[0]`, set to something else elsewhere): as written.
    if (other || reads.length === 0) continue;
    const emits = [...new Set(reads.map((read) => read.emit))];
    for (const assignment of assignments) {
      const text = assignment.step ? emits.map((emit) => `${assignment.indent}${name}_${emit} = ${assignment.step}.out.${emit}`).join("\n") : "";
      // A `null` start goes with its line.
      edits.push(assignment.step ? { start: assignment.start, end: assignment.end, text } : { start: assignment.start, end: Math.min(main.length, assignment.end + 1), text });
    }
    for (const read of reads) edits.push({ start: read.start, end: read.end, text: `${name}_${read.emit}` });
  }
  let result = main;
  for (const edit of edits.sort((a, b) => b.start - a.start)) result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  return result;
};

/**
 * Steps called inside an expression (`ch_gtf = GUNZIP(gtf).gunzip.map { … }`,
 * `ch.mix(FASTQC(reads).zip)`) called on a line of their own first, and the
 * expression reading their output (`GUNZIP.out.gunzip.map { … }`), so the step
 * is a step and the rest channel code. A call that is its own statement
 * (`FASTQC(reads)`, `x = FASTQC(reads).zip`) stays as it is; so does one in a
 * closure (a step can't be called there).
 */
export const hoistStepCalls = (main: string, isStep: (name: string) => boolean): string => {
  const masked = maskSource(main);
  const edits: Array<{ start: number; at: number; close: number; name: string }> = [];
  const pattern = /(?<![.\w$|])([A-Za-z_]\w*)[ \t]*\(/g;
  for (let match = pattern.exec(masked); match; match = pattern.exec(masked)) {
    if (!isStep(match[1])) continue;
    const at = match.index;
    const open = at + match[0].length - 1;
    const close = closingBracket(masked, open);
    if (close === -1) break;
    pattern.lastIndex = close + 1;
    const lineStart = masked.lastIndexOf("\n", at - 1) + 1;
    const before = masked.slice(lineStart, at);
    const after = masked.slice(close + 1).match(/^[^\n]*/)?.[0] ?? "";
    // Its own statement: nothing but a name (or names) assigned before it, and at most one output picked after.
    const ownStatement =
      /^\s*(?:(?:def\s+)?(?:[A-Za-z_]\w*|\([\w\s,]*\))\s*=\s*)?$/.test(before) &&
      /^(?:\s*\.\s*(?:out\s*\.\s*)?[A-Za-z_]\w*|\s*\[\s*\d+\s*\])?\s*;?\s*$/.test(after) &&
      !/^[ \t]*[.?:|&+*-]/.test(masked.slice(close + 1 + after.length + 1).match(/^[^\n]*/)?.[0] ?? "");
    // Steps it is given (`ALIGN(TRIM(reads).reads)`) are looked at too.
    if (ownStatement) {
      pattern.lastIndex = open + 1;
      continue;
    }
    // The statement's first line: back over lines that go on from the one before.
    let start = lineStart;
    while (start > 0) {
      const previousStart = masked.lastIndexOf("\n", start - 2) + 1;
      const previous = masked.slice(previousStart, start - 1).trimEnd();
      const current = masked.slice(start).match(/^[ \t]*([^\n]*)/)?.[1] ?? "";
      if (/^(\.|\?|:|\+|\|\||&&|\||\*|-(?!>))/.test(current) || /[=+.,(|&?:*-]$/.test(previous)) start = previousStart;
      else break;
    }
    // Not inside a closure the statement opens, nor called only on a condition (`a ? STEP(x) : b`, `a && STEP(x)`).
    let braces = 0;
    for (let index = start; index < at; index += 1) braces += masked[index] === "{" ? 1 : masked[index] === "}" ? -1 : 0;
    let end = close + 1 + after.length;
    while (/^\n[ \t]*(\.|\?|:|\+|\|\||&&|\*|-(?!>))/.test(masked.slice(end, end + 200))) {
      const next = masked.indexOf("\n", end + 1);
      end = next === -1 ? masked.length : next;
    }
    if (braces > 0 || /\?|&&|\|\|/.test(masked.slice(start, end))) continue;
    edits.push({ start, at, close, name: match[1] });
  }
  // Statement by statement from the end, so the earlier places still hold: each call
  // becomes its output, then the calls go before the statement, in its order.
  let code = main;
  const starts = [...new Set(edits.map((edit) => edit.start))].sort((left, right) => right - left);
  for (const start of starts) {
    const own = edits.filter((edit) => edit.start === start);
    const indent = main.slice(start).match(/^[ \t]*/)?.[0] ?? "";
    // The statement's group mark (expandWorkflows) goes with each of its parts.
    const mark = main.slice(0, start + indent.length).match(GROUP_MARK_ABOVE)?.[1];
    const before = own.map((edit, index) => `${mark && index > 0 ? `${mark}\n` : ""}${indent}${main.slice(edit.at, edit.close + 1)}\n`).join("") + (mark ? `${mark}\n` : "");
    for (const edit of [...own].reverse()) code = `${code.slice(0, edit.at)}${edit.name}.out${code.slice(edit.close + 1)}`;
    code = `${code.slice(0, start)}${before}${code.slice(start)}`;
  }
  return code;
};

/**
 * A step's outputs read across lines (`STEP\n    .out\n    .bam`) as one
 * reference (`STEP.out.bam`), so they read like any other.
 */
export const joinOutputReferences = (code: string): string => {
  const masked = maskSource(code);
  const pattern = /(?<![.\w$])([A-Za-z_]\w*)\s*\.\s*out(?:\s*\.\s*([A-Za-z_]\w*))?(?![\w$])/g;
  let result = "";
  let last = 0;
  for (const match of masked.matchAll(pattern)) {
    if (!/\s/.test(match[0])) continue;
    const at = match.index ?? 0;
    result += `${code.slice(last, at)}${match[1]}.out${match[2] ? `.${match[2]}` : ""}`;
    last = at + match[0].length;
  }
  return result + code.slice(last);
};

/**
 * Whether a name at a place in code is a closure's own parameter there
 * (`intervals` in `ch.map { meta, intervals -> [intervals] }`), not the
 * variable of that name outside. Takes the code masked (maskSource).
 */
const closureScopes = (masked: string): Array<{ start: number; end: number; names: Set<string> }> => {
  const scopes: Array<{ start: number; end: number; names: Set<string> }> = [];
  const open = /\{\s*((?:[A-Za-z_][\w.<>[\]]*\s+)?[A-Za-z_]\w*(?:\s*,\s*(?:[A-Za-z_][\w.<>[\]]*\s+)?[A-Za-z_]\w*)*)\s*->/g;
  for (const match of masked.matchAll(open)) {
    const start = match.index ?? 0;
    const close = closingBracket(masked, start);
    const names = new Set(match[1].split(",").map((part) => part.trim().split(/\s+/).pop() as string));
    scopes.push({ start, end: close === -1 ? masked.length : close, names });
  }
  return scopes;
};

export const closureParameterAt = (masked: string): ((name: string, at: number) => boolean) => {
  const scopes = closureScopes(masked);
  return (name, at) => scopes.some((scope) => scope.start < at && at < scope.end && scope.names.has(name));
};

/** The names closures in some code take (`meta`, `tbi` in `{ meta, tbi -> … }`). */
export const closureParameterNames = (code: string): Set<string> =>
  new Set(closureScopes(maskSource(code)).flatMap((scope) => [...scope.names]));
