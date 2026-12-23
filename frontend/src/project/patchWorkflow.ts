/**
 * An edited workflow written as a change of the code as written: the statements N-WAVE would write
 * differently after the edit are taken out of, or put into, the original workflow, and nothing else.
 *
 * `before` and `now` are what the generator writes for the workflow from the canvas as imported and
 * as it is now. Their difference is the edit. Each statement of `before` is matched with the
 * statement of the original it was made from (by the names they use), and names the generator gave
 * (a take named after the caller's channel) are put back as the original has them.
 */
import { blockBody, maskSource, type Statement, splitWorkflowStatements, withoutComments, workflowSections } from "../workflows/import/nextflowSource";

const normalized = (code: string): string => withoutComments(code).replace(/\s+/g, " ").trim();

/**
 * The identifiers of code, in order, outside strings and comments (`a.b` gives `a`, `b`); a
 * parameter is one (`params.outdir`): where the code reads a take, N-WAVE reads the parameter passed.
 */
const identifiers = (code: string): string[] => {
  const local = closureParameters(code);
  return (maskSource(code).match(/params\s*\.\s*[A-Za-z_]\w*|[A-Za-z_]\w*/g) ?? []).map((token) => token.replace(/\s+/g, "")).filter((token) => !local.has(token));
};

/** The names closures in the code give their parameters (`{ meta, reads -> ... }`): theirs alone. */
const closureParameters = (code: string): Set<string> =>
  new Set(
    [...maskSource(code).matchAll(/\{\s*((?:[A-Za-z_]\w*\s*,\s*)*[A-Za-z_]\w*)\s*->/g)].flatMap((match) => match[1].split(",").map((name) => name.trim())),
  );

/**
 * How alike two statements are (0 to 1): shared identifiers over all, letter case aside; two that
 * start alike (the same step called, the same channel set) are alike at least half.
 */
const similarity = (leftTokens: string[], rightTokens: string[]): number => {
  // `params.x` and a take `x` passed from it are alike.
  const left = leftTokens.map((token) => token.toLowerCase().replace(/^params\./, ""));
  const right = rightTokens.map((token) => token.toLowerCase().replace(/^params\./, ""));
  const value = dice(left, right);
  // A step called again is `STEP_2` in the generated code.
  const head = (token: string | undefined) => token?.replace(/_\d+$/, "");
  return left[0] !== undefined && head(left[0]) === head(right[0]) ? 0.5 + value / 2 : value;
};

/** Code with its comments as spaces (strings as written). */
const blankComments = (code: string): string => {
  const masked = maskSource(code);
  const out = code.split("");
  for (const match of masked.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g)) {
    for (let index = match.index ?? 0; index < (match.index ?? 0) + match[0].length; index += 1) if (out[index] !== "\n") out[index] = " ";
  }
  return out.join("");
};

/** How many edits make one word the other. */
const editDistance = (left: string, right: string): number => {
  let previous = Array.from({ length: right.length + 1 }, (_value, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1));
    previous = current;
  }
  return previous[right.length];
};

/**
 * How alike two lists of names are, from 0 to 1: `params.x` is like `x`, and a name like one spelled
 * a little otherwise (`skip_nanplot`, `skip_nanoplot`) or with more to it (`fasta_fai`, `fasta_fai_in`).
 */
const alikeNames = (left: string[], right: string[]): number => {
  const plain = (tokens: string[]) => tokens.map((token) => token.toLowerCase().replace(/^params\./, ""));
  const rest = plain(right);
  let shared = 0;
  for (const token of plain(left)) {
    const at = rest.findIndex(
      (other) =>
        other === token ||
        (Math.min(other.length, token.length) >= 6 && (editDistance(other, token) <= 1 || other.startsWith(`${token}_`) || token.startsWith(`${other}_`))),
    );
    if (at === -1) continue;
    shared += 1;
    rest.splice(at, 1);
  }
  return left.length + right.length === 0 ? 1 : (2 * shared) / (left.length + right.length);
};

/** How many names two lists share, from 0 to 1. */
const dice = (left: string[], right: string[]): number =>
  left.length === 0 && right.length === 0 ? 1 : (2 * sharedCount(left, right)) / (left.length + right.length);

const sharedCount = (left: string[], right: string[]): number => {
  const counts = new Map<string, number>();
  for (const token of left) counts.set(token, (counts.get(token) ?? 0) + 1);
  let shared = 0;
  for (const token of right) {
    const count = counts.get(token) ?? 0;
    if (count > 0) {
      shared += 1;
      counts.set(token, count - 1);
    }
  }
  return shared;
};

/** The longest common subsequence of two lists, as pairs of indexes. */
const commonPairs = (left: string[], right: string[]): Array<[number, number]> => {
  const table = Array.from({ length: left.length + 1 }, () => new Array<number>(right.length + 1).fill(0));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      table[i][j] = left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const pairs: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < left.length && j < right.length; ) {
    if (left[i] === right[j]) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) i += 1;
    else j += 1;
  }
  return pairs;
};

/** Each generated statement's original statement, in order (the best alignment by likeness). */
const alignment = (
  generated: string[][],
  original: string[][],
  least = 0.5,
  alike: (i: number, j: number) => number = (i, j) => similarity(generated[i], original[j]),
): Map<number, number> => {
  const rows = generated.length;
  const cols = original.length;
  const score = Array.from({ length: rows + 1 }, () => new Array<number>(cols + 1).fill(0));
  const like = (i: number, j: number) => {
    const value = alike(i, j);
    return value >= least ? value : -1;
  };
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      const pair = like(i, j);
      score[i][j] = Math.max(score[i + 1][j], score[i][j + 1], pair > 0 ? pair + score[i + 1][j + 1] : 0);
    }
  }
  const matched = new Map<number, number>();
  for (let i = 0, j = 0; i < rows && j < cols; ) {
    const pair = like(i, j);
    if (pair > 0 && Math.abs(score[i][j] - (pair + score[i + 1][j + 1])) < 1e-9) {
      matched.set(i, j);
      i += 1;
      j += 1;
    } else if (score[i + 1][j] >= score[i][j + 1]) i += 1;
    else j += 1;
  }
  // Statements the generator writes in another order: each left over with its likest left over.
  const usedOriginal = new Set(matched.values());
  const pairs: Array<{ i: number; j: number; value: number }> = [];
  for (let i = 0; i < rows; i += 1) {
    if (matched.has(i)) continue;
    for (let j = 0; j < cols; j += 1) {
      if (usedOriginal.has(j)) continue;
      const value = alike(i, j);
      if (value >= Math.max(least, 0.6)) pairs.push({ i, j, value });
    }
  }
  for (const { i, j } of pairs.sort((a, b) => b.value - a.value)) {
    if (matched.has(i) || usedOriginal.has(j)) continue;
    matched.set(i, j);
    usedOriginal.add(j);
  }
  return matched;
};

/** Where the main: section starts in a workflow's text, and its statements (start from there). */
const mainOf = (text: string): { at: number; statements: Statement[] } | null => {
  const masked = maskSource(text);
  const open = masked.indexOf("{");
  if (open === -1) return null;
  const body = blockBody(text);
  const bodyStart = open + 1;
  const sections = workflowSections(body);
  const maskedBody = maskSource(body);
  const labelled = /(^|\n)[ \t]*(take|main|emit|publish|onComplete|onError)\s*:/.test(maskedBody);
  const label = /(^|\n)[ \t]*main\s*:/.exec(maskedBody);
  if (labelled && !label) return sections.main.trim() === "" ? { at: bodyStart, statements: [] } : null;
  const at = bodyStart + (label ? label.index + label[0].length : 0);
  return { at, statements: splitWorkflowStatements(sections.main) };
};

/** An `if` statement's branches: each one's head (`if (...)`, `else if (...)`, `else`) and where its body is. */
const branchesOf = (text: string): Array<{ head: string; start: number; end: number }> | null => {
  const masked = maskSource(text);
  if (!/^\s*if\s*\(/.test(masked)) return null;
  const branches: Array<{ head: string; start: number; end: number }> = [];
  let index = 0;
  for (;;) {
    // The body's `{`: the first one outside the condition's brackets.
    let open = -1;
    let depth = 0;
    for (let k = index; k < masked.length; k += 1) {
      const char = masked[k];
      if (char === "(" || char === "[") depth += 1;
      else if (char === ")" || char === "]") depth -= 1;
      else if (char === "{" && depth === 0) {
        open = k;
        break;
      }
    }
    if (open === -1) return null;
    const head = text.slice(index, open);
    if (!/^\s*(?:(?:else\s+)?if\s*\([\s\S]*\)|else)\s*$/.test(maskSource(head))) return null;
    let close = -1;
    depth = 0;
    for (let k = open; k < masked.length; k += 1) {
      if (masked[k] === "{") depth += 1;
      else if (masked[k] === "}") {
        depth -= 1;
        if (depth === 0) {
          close = k;
          break;
        }
      }
    }
    if (close === -1) return null;
    branches.push({ head, start: open + 1, end: close });
    index = close + 1;
    const rest = masked.slice(index);
    if (/^\s*else\b/.test(rest)) continue;
    return rest.trim() === "" ? branches : null;
  }
};

/** An `if` statement as written with the change made inside its branches (their conditions the same). */
const branchesPatched = (original: string, before: string, now: string, context: Context): string | null => {
  const own = branchesOf(original);
  const was = branchesOf(before);
  const is = branchesOf(now);
  if (!own || !was || !is || own.length > was.length || was.length < is.length) return null;
  // Branches the edit dropped that only set what nothing reads any more: the original keeps them.
  for (let k = is.length; k < was.length; k += 1) {
    if (!onlyDead(before.slice(was[k].start, was[k].end), context.dead)) return null;
  }
  // Branches N-WAVE adds (an `else` naming a channel the code as written names before the `if`):
  // only when the edit left them as they were.
  for (let k = own.length; k < is.length; k += 1) {
    if (normalized(before.slice(was[k].start, was[k].end)) !== normalized(now.slice(is[k].start, is[k].end))) return null;
  }
  let result = original;
  // From the last branch, so earlier positions hold.
  for (let k = Math.min(own.length, is.length) - 1; k >= 0; k -= 1) {
    if (normalized(was[k].head) !== normalized(is[k].head)) return null;
    const wasBody = before.slice(was[k].start, was[k].end);
    const isBody = now.slice(is[k].start, is[k].end);
    if (normalized(wasBody) === normalized(isBody)) continue;
    const body = result.slice(own[k].start, own[k].end);
    const patched = patchStatements(result, { at: own[k].start, statements: splitWorkflowStatements(body) }, splitWorkflowStatements(wasBody), splitWorkflowStatements(isBody), context);
    if (patched === null) return null;
    result = patched;
  }
  return result;
};

/** A workflow's take names, in order. */
const takesOf = (text: string): string[] =>
  withoutComments(workflowSections(blockBody(text)).take)
    .split("\n")
    .map((line) => line.trim().match(/^([A-Za-z_]\w*)/)?.[1])
    .filter((name): name is string => Boolean(name));

/** Code with names replaced (not fields: `x.name` keeps `name`), outside strings and comments. */
/**
 * The names an edit renamed, when renaming is all it did (a group renamed on the canvas): each name
 * one for one, the old one gone and the new one not there before.
 */
const renamedOnly = (before: string, now: string): Map<string, string> | null => {
  const was = maskSource(withoutComments(before)).match(/[A-Za-z_]\w*/g) ?? [];
  const is = maskSource(withoutComments(now)).match(/[A-Za-z_]\w*/g) ?? [];
  if (was.length !== is.length) return null;
  const names = new Map<string, string>();
  for (let index = 0; index < was.length; index += 1) {
    if (was[index] === is[index]) continue;
    if ((names.get(was[index]) ?? is[index]) !== is[index]) return null;
    names.set(was[index], is[index]);
  }
  if (names.size === 0) return null;
  const old = new Set(is);
  const fresh = new Set(was);
  for (const [from, to] of names) if (old.has(from) || fresh.has(to)) return null;
  // The rest is the same: a number, a string or a sign that changed too is another edit.
  const withNames = (code: string, inStrings: boolean) => {
    const masked = maskSource(code);
    return code.replace(/[A-Za-z_]\w*/g, (name, at: number) => (inStrings || masked.startsWith(name, at) ? (names.get(name) ?? name) : name));
  };
  const earlier = withoutComments(before);
  if (![false, true].some((inStrings) => normalized(withNames(earlier, inStrings)) === normalized(now))) return null;
  return names;
};

const renamed = (code: string, names: Map<string, string>): string => {
  if (names.size === 0) return code;
  const masked = maskSource(code);
  const local = closureParameters(code);
  let result = "";
  let last = 0;
  for (const match of masked.matchAll(/[A-Za-z_]\w*/g)) {
    const index = match.index ?? 0;
    const to = names.get(match[0]);
    if (!to || local.has(match[0]) || masked[index - 1] === "." || code.slice(index, index + match[0].length) !== match[0]) continue;
    result += code.slice(last, index) + to;
    last = index + match[0].length;
  }
  return result + code.slice(last);
};

/** Code's tokens with where they are: strings, numbers, names, and each other character (spaces and comments left out). */
const lexed = (code: string): Array<{ text: string; start: number; end: number }> => {
  const masked = maskSource(code);
  const tokens: Array<{ text: string; start: number; end: number }> = [];
  for (const match of code.matchAll(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|params\s*\.\s*[A-Za-z_]\w*|[A-Za-z_]\w*|\d+(?:\.\d+)?|\S/g)) {
    const start = match.index ?? 0;
    const quoted = match[0][0] === "'" || match[0][0] === '"';
    // Inside a comment (masked, not a string): not code.
    if (!quoted && masked[start] !== match[0][0]) continue;
    tokens.push({ text: match[0].replace(/\s+/g, ""), start, end: start + match[0].length });
  }
  return tokens;
};

/**
 * The original statement with the change between two generated versions of it made in place: each
 * run of tokens that changed is found once in the original and replaced (names as the original has
 * them). Null when a change can't be placed so.
 */
const editedInPlace = (original: string, before: string, now: string, names: Map<string, string>, takes: string[] = [], inline: Map<string, string> = new Map()): string | null =>
  (inline.size > 0 ? tokensEdited(original, before, now, names, takes, inline) : null) ?? tokensEdited(original, before, now, names, takes, new Map());

const tokensEdited = (original: string, before: string, now: string, names: Map<string, string>, takes: string[], inline: Map<string, string>): string | null => {
  const own = lexed(original);
  const ownTokens = new Set(own.map((token) => token.text));
  // A channel the generator names that the original writes inline: its code.
  const expanded = (tokens: Array<{ text: string }>, depth = 0): Array<{ text: string }> =>
    tokens.flatMap((token, n) => {
      // Not where it is set.
      const setHere = tokens[n + 1]?.text === "=" && tokens[n + 2]?.text !== "=";
      const code = depth < 4 && !setHere && !ownTokens.has(token.text) ? inline.get(token.text) : undefined;
      return code === undefined ? [token] : expanded(lexed(code), depth + 1);
    });
  // `params.x` where the code as written has a take `x` it is passed.
  const asWritten = (token: string) => {
    const name = names.get(token);
    if (name) return name;
    const param = token.startsWith("params.") ? token.slice("params.".length) : "";
    return param && !ownTokens.has(token) && takes.includes(param) ? param : token;
  };
  const left = expanded(lexed(before)).map((token) => asWritten(token.text));
  const right = expanded(lexed(now)).map((token) => asWritten(token.text));
  const pairs = [...commonPairs(left, right), [left.length, right.length] as [number, number]];
  /** Each change: the tokens `left[start, end)` become `to`. */
  const hunks: Array<{ start: number; end: number; to: string[] }> = [];
  let i = 0;
  let j = 0;
  for (const [a, b] of pairs) {
    if (a > i || b > j) hunks.push({ start: i, end: a, to: right.slice(j, b) });
    i = a + 1;
    j = b + 1;
  }
  if (hunks.length === 0) return original;
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const placesOf = (needle: string[]): number[] => {
    const places: number[] = [];
    for (let k = 0; k + needle.length <= own.length; k += 1) if (needle.every((token, n) => own[k + n].text === token)) places.push(k);
    return places;
  };
  for (const hunk of hunks) {
    // Where it is: its tokens, with as few around them as make them found once in the original
    // (`false` of `f(x, false, false)` is the first by the `, false )` after it).
    let found: { at: number; before: number } | null = null;
    for (let around = 0; around <= 8 && !found; around += 1) {
      for (let before = around; before >= 0 && !found; before -= 1) {
        const after = around - before;
        if (hunk.start - before < 0 || hunk.end + after > left.length) continue;
        const needle = left.slice(hunk.start - before, hunk.end + after);
        // An insertion is found by a token on either side.
        if (needle.length === 0 || (hunk.start === hunk.end && before === 0 && after === 0)) continue;
        const places = placesOf(needle);
        if (places.length === 1) found = { at: places[0], before };
      }
    }
    if (!found) return null;
    const first = found.at + found.before;
    const size = hunk.end - hunk.start;
    if (size > 0) edits.push({ start: own[first].start, end: own[first + size - 1].end, text: joinedTokens(hunk.to) });
    else {
      // Between the token before and the one after (whichever the needle has).
      const at = found.before > 0 ? own[first - 1].end : own[first].start;
      const text = joinedTokens(hunk.to);
      const spaced = found.before === 0 && /[\w,]$/.test(text) && /^[\w"']/.test(own[first].text);
      edits.push({ start: at, end: at, text: spaced ? `${text} ` : text });
    }
  }
  let result = original;
  for (const change of edits.sort((x, y) => y.start - x.start)) {
    // Code taken out from between two spaces leaves one.
    const end = change.text === "" && result[change.start - 1] === " " && result[change.end] === " " ? change.end + 1 : change.end;
    result = result.slice(0, change.start) + change.text + result.slice(end);
  }
  return result;
};

/** Tokens written back as code: a space between two that would run together, and after a comma. */
const joinedTokens = (tokens: string[]): string =>
  tokens.reduce((text, token) => {
    // A closure as Groovy code writes it: `.map { it -> x }`.
    if (token === "{" || token === "->") return text && !/[\s(]$/.test(text) ? `${text} ${token}` : text + token;
    if (token === "}") return /[\s{]$/.test(text) ? `${text.replace(/\s+$/, "")}${text.endsWith("{") ? "" : " "}}` : `${text} }`;
    if (/(?:\{|->)$/.test(text)) return `${text} ${token}`;
    if (text && /[\w'"]$/.test(text) && /^[\w'"]/.test(token)) return `${text} ${token}`;
    return text.endsWith(",") ? `${text} ${token}` : text + token;
  }, "");

/** A statement's lines indented as `indent` (later lines keep their indentation relative to the first). */
const indented = (statement: Statement, indent: string): string =>
  statement.text
    .split("\n")
    .map((line, index) => (index === 0 ? indent + line : indent + line.replace(new RegExp(`^[ \\t]{0,${statement.column}}`), "")))
    .join("\n");

/**
 * The original workflow with the edit made in it; null when the edit can't be placed (a removed
 * statement the original doesn't have, or a main: section that can't be read).
 */
/**
 * @param droppedEmits what workflows no longer emit on the canvas but still do as written (by the
 *   name they are called): uses of them dropping out of N-WAVE's code need no change to the original.
 */
export const patchWorkflow = (original: string, before: string, now: string, droppedEmits: Map<string, string[]> = new Map()): string | null => {
  const was = mainOf(before);
  const is = mainOf(now);
  const own = mainOf(original);
  if (!was || !is || !own) return null;
  const renaming = renamedOnly(before, now);
  if (renaming) {
    const text = renamed(original, renaming);
    return text === original ? null : text;
  }
  // Takes in the same order: the original's names for them.
  const generatedTakes = takesOf(before);
  const originalTakes = takesOf(original);
  const takeNames = generatedTakes.length === originalTakes.length ? generatedTakes.map((take, index): [string, string] => [take, originalTakes[index]]) : [];
  // What the code reads after the edit: its names, the variables it sets left out where it sets them.
  const readNow = new Set(identifiers(maskSource(withoutComments(now)).replace(/(^|\n)([ \t]*)[A-Za-z_]\w*([ \t]*=(?!=))/g, "$1$2$3")));
  const dead = new Set([...maskSource(withoutComments(was ? before.slice(was.at) : "")).matchAll(/(?:^|\n)[ \t]*([A-Za-z_]\w*)[ \t]*=(?!=)/g)].map((match) => match[1]).filter((name) => !readNow.has(name)));
  const outputRenames = new Map<string, string>();
  const emitText = workflowSections(blockBody(original)).emit;
  const patched = patchStatements(original, own, was.statements, is.statements, { takeNames, originalTakes, droppedEmits, dead, emitText, outputRenames });
  const emitsRenamed = patched === null ? null : withEmitOutputsRenamed(patched, outputRenames);
  const kept = emitsRenamed === null ? null : withoutGone(emitsRenamed, before, now);
  const result = kept === null ? null : withEmits(kept, before, now, takeNames);
  return result === null || channelsUnread(result, original, now) || channelsUnset(result, original) ? null : result;
};

/**
 * Whether the patched code names a channel that nothing in it reads, while the edited canvas's code
 * reads it: the edit would be lost without a word (its step still reads what it read).
 */
const channelsUnread = (patched: string, original: string, now: string): boolean => {
  const reads = (code: string) => {
    const masked = maskSource(withoutComments(code), { keepInterpolations: true });
    return new Set([...masked.matchAll(/(?<![\w.$])([A-Za-z_]\w*)(?![\w$])(?!\s*=(?!=))/g)].map((match) => match[1]));
  };
  const sets = [...maskSource(withoutComments(patched)).matchAll(/(?:^|\n)[ \t]*([A-Za-z_]\w*)[ \t]*=(?!=)/g)].map((match) => match[1]);
  // (Closures' parameters too, unlike `identifiers`: an emit may have the name of one.)
  const known = new Set(maskSource(withoutComments(original)).match(/[A-Za-z_]\w*/g) ?? []);
  const inPatched = reads(patched);
  const inNow = reads(now);
  return sets.some((name) => !known.has(name) && !inPatched.has(name) && inNow.has(name));
};

/** Whether the patched code still reads a name whose setting (in the original) it no longer has: Nextflow would refuse it. */
const channelsUnset = (patched: string, original: string): boolean => {
  const setIn = (code: string) =>
    new Set([...maskSource(withoutComments(code)).matchAll(/(?:^|\n)[ \t]*(?:def[ \t]+)?([A-Za-z_]\w*)[ \t]*=(?!=)|\.\s*set\s*\{\s*([A-Za-z_]\w*)\s*\}/g)].map((match) => match[1] ?? match[2]));
  // The emits' names are set there, not read.
  const main = (code: string) => {
    const { emit } = workflowSections(blockBody(code));
    return emit ? code.replace(emit, "") : code;
  };
  const [before, now] = [setIn(main(original)), setIn(main(patched))];
  const masked = maskSource(withoutComments(patched), { keepInterpolations: true });
  const read = new Set([...masked.matchAll(/(?<![\w.$])([A-Za-z_]\w*)(?![\w$])(?!\s*(?:=(?!=)|:|->))/g)].map((match) => match[1]));
  return [...before].some((name) => !now.has(name) && read.has(name));
};

const OUTPUT_REFERENCE = /(?<![\w.])([A-Z][A-Z0-9_]*)\s*\.\s*out(?:\s*\.\s*([A-Za-z_]\w*))?(?![\w$])/g;
const outputKey = (step: string, output: string | undefined) => (output === undefined ? `${step}.out` : `${step}.out.${output}`);

/** Code with the outputs of `renames` (`A.out.x` → `G.out.y`) replaced, outside strings and comments. */
const withOutputsReplaced = (text: string, renames: Map<string, string>): string => {
  if (renames.size === 0) return text;
  let out = "";
  let last = 0;
  for (const match of maskSource(blankComments(text)).matchAll(OUTPUT_REFERENCE)) {
    const to = renames.get(outputKey(match[1], match[2]));
    if (to === undefined) continue;
    out += text.slice(last, match.index) + to;
    last = (match.index ?? 0) + match[0].length;
  }
  return out + text.slice(last);
};

/** The workflow with the outputs read from elsewhere now replaced in its emit section. */
const withEmitOutputsRenamed = (code: string, renames: Map<string, string>): string => {
  if (renames.size === 0) return code;
  const emitAt = maskSource(code).search(/\n[ \t]*emit\s*:/);
  return emitAt === -1 ? code : code.slice(0, emitAt) + withOutputsReplaced(code.slice(emitAt), renames);
};

/** A workflow's emits written `name = expression` on a line each, by name. */
const emitsOf = (text: string): Map<string, string> =>
  new Map(
    withoutComments(workflowSections(blockBody(text)).emit)
      .split("\n")
      .map((line) => line.trim().match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/))
      .filter((match): match is RegExpMatchArray => match !== null)
      .map((match) => [match[1], match[2].trim()]),
  );

/**
 * The code with each emit the edit changed (`quant = QUANT.out` now `quant = GROUP.out.quant`) changed
 * as written. An emit the original doesn't write on a line of its own (emits folded into one), or whose
 * new expression reads a variable the code doesn't have, stays as written.
 */
const withEmits = (code: string, before: string, now: string, takeNames: Array<[string, string]>): string => {
  const was = emitsOf(before);
  const is = emitsOf(now);
  const changed = [...is].filter(([name, expression]) => was.has(name) && normalized(was.get(name) as string) !== normalized(expression));
  if (changed.length === 0) return code;
  const emitAt = maskSource(code).search(/\n[ \t]*emit\s*:/);
  if (emitAt === -1) return code;
  const takes = new Map(takeNames);
  const mainText = maskSource(withoutComments(code.slice(0, emitAt)));
  let emits = code.slice(emitAt);
  for (const [name, expression] of changed) {
    // The generated takes by the original's names.
    const written = expression.replace(/(?<![\w.$])([a-z_]\w*)(?![\w$(])/g, (word) => takes.get(word) ?? word);
    const reads = [...maskSource(written).matchAll(/(?<![\w.$])([a-z_]\w*)(?![\w$(:])/g)].map((match) => match[1]);
    if (reads.some((variable) => !new RegExp(`(?<![\\w.$])${variable}\\s*=(?!=)`).test(mainText) && !takeNames.some(([, original]) => original === variable))) continue;
    const line = new RegExp(`^([ \\t]*${name}[ \\t]*=[ \\t]*)(.+)$`, "m");
    const found = emits.match(line);
    if (!found) continue;
    // A comment after it stays; an expression already so stays as it is.
    const rest = found[2];
    const comment = blankComments(rest).length === rest.length ? rest.slice(blankComments(rest).trimEnd().length) : "";
    if (normalized(rest) === normalized(written)) continue;
    emits = emits.replace(line, (_all, head: string) => `${head}${written}${comment}`);
  }
  return code.slice(0, emitAt) + emits;
};

/** Where the matching bracket of the one at `open` is. */
const closing = (masked: string, open: number): number => {
  let depth = 0;
  for (let index = open; index < masked.length; index += 1) {
    if ("([{".includes(masked[index])) depth += 1;
    else if (")]}".includes(masked[index])) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
};

/** The arguments between the brackets at `open` and `close`, without the spaces around them. */
const argumentsIn = (masked: string, open: number, close: number): Array<{ start: number; end: number }> => {
  const spans: Array<{ start: number; end: number }> = [];
  let depth = 0;
  let from = open + 1;
  const push = (to: number) => {
    const text = masked.slice(from, to);
    if (text.trim() === "") return;
    const start = from + (text.length - text.trimStart().length);
    spans.push({ start, end: to - (text.length - text.trimEnd().length) });
  };
  for (let index = open + 1; index < close; index += 1) {
    if ("([{".includes(masked[index])) depth += 1;
    else if (")]}".includes(masked[index])) depth -= 1;
    else if (masked[index] === "," && depth === 0) {
      push(index);
      from = index + 1;
    }
  }
  push(close);
  return spans;
};

/**
 * The workflow without what it takes from steps the edit took out (still in the code as written,
 * which may use more than the canvas shows): mixed in, it goes; emitted or named, it is empty. Null
 * when a use is of another kind.
 */
const withoutGone = (code: string, before: string, now: string): string | null => {
  const called = (text: string) => new Set([...maskSource(withoutComments(text)).matchAll(/(?<![\w.])([A-Z][A-Z0-9_]*)\s*\(/g)].map((match) => match[1]));
  const stillThere = new Set(identifiers(now));
  const stillCalled = called(now);
  const gone = [...called(before)].filter((name) => !stillCalled.has(name) && !stillThere.has(name) && !called(code).has(name));
  if (gone.length === 0) return code;
  const use = new RegExp(`(?<![\\w.])(?:${gone.join("|")})\\s*\\.\\s*out\\b`);
  let result = code;
  // Strings and comments as spaces.
  const spaced = (text: string) =>
    maskSource(text)
      .replace(/\/\/[^\n]*/g, (comment) => " ".repeat(comment.length))
      .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
  for (let round = 0; round < 1000; round += 1) {
    const masked = spaced(result);
    const found = use.exec(masked);
    if (!found) break;
    const start = found.index;
    // The whole expression: `STEP.out.versions.first()`, up to a `.mix(`/`.concat(` after it.
    let end = start;
    for (;;) {
      const rest = masked.slice(end);
      const name = /^\s*\.\s*([A-Za-z_]\w*)/.exec(rest) ?? (end === start ? /^([A-Za-z_]\w*)/.exec(rest) : null);
      if (name && end !== start && /^(?:mix|concat)$/.test(name[1]) && /^\s*\(/.test(rest.slice(name[0].length))) break;
      if (name) {
        end += name[0].length;
        continue;
      }
      if (rest[0] === "(" || rest[0] === "[" || (rest[0] === "{" && end !== start)) {
        const close = closing(masked, end);
        if (close === -1) return null;
        end = close + 1;
        continue;
      }
      break;
    }
    const after = masked.slice(end);
    const head = /^\s*\.\s*(?:mix|concat)\s*\(/.exec(after);
    if (head) {
      // `STEP.out.x.mix(a, b)`: `a.mix(b)`.
      const open = end + head[0].length - 1;
      const close = closing(masked, open);
      if (close === -1) return null;
      const args = argumentsIn(masked, open, close);
      const replacement =
        args.length === 0
          ? "channel.empty()"
          : args.length === 1
            ? result.slice(args[0].start, args[0].end)
            : result.slice(args[0].start, args[0].end) + result.slice(end, args[0].start) + result.slice(args[1].start, close + 1);
      result = result.slice(0, start) + replacement + result.slice(close + 1);
      continue;
    }
    const before_ = masked.slice(0, start).trimEnd();
    const previous = before_[before_.length - 1];
    if (previous === "(" || previous === ",") {
      // An argument of `.mix(...)`: it goes, and the `.mix()` with it when it was the only one.
      let depth = 0;
      let open = -1;
      for (let index = start - 1; index >= 0; index -= 1) {
        if (")]}".includes(masked[index])) depth += 1;
        else if ("([{".includes(masked[index])) {
          if (depth === 0) {
            open = index;
            break;
          }
          depth -= 1;
        }
      }
      const method = open === -1 ? null : /\.\s*(?:mix|concat)\s*$/.exec(masked.slice(0, open));
      if (open === -1 || masked[open] !== "(") return null;
      if (!method) {
        // An input of a step or of a subworkflow: it gets nothing.
        result = `${result.slice(0, start)}channel.empty()${result.slice(end)}`;
        continue;
      }
      const close = closing(masked, open);
      const args = argumentsIn(masked, open, close);
      const at = args.findIndex((arg) => arg.start <= start && start < arg.end);
      if (at === -1) return null;
      if (args.length === 1) result = result.slice(0, method.index) + result.slice(close + 1);
      else if (at < args.length - 1) result = result.slice(0, args[at].start) + result.slice(args[at + 1].start);
      else result = result.slice(0, args[at - 1].end) + result.slice(args[at].end);
      continue;
    }
    if (previous === "=" && /^[ \t]*(?:\n|$|\})/.test(after)) {
      // Emitted or named: empty.
      result = `${result.slice(0, start)}channel.empty()${result.slice(end)}`;
      continue;
    }
    return null;
  }
  if (use.test(maskSource(result))) return null;
  // `ch_versions = ch_versions`, left when all it mixed in went (not the head of a chain on the lines after).
  return result.replace(/\n[ \t]*([A-Za-z_]\w*)[ \t]*=[ \t]*\1[ \t]*(?=\n(?![ \t]*[.|?:]))/g, "");
};

interface Context {
  /** Generated take names with the original's names for them. */
  takeNames: Array<[string, string]>;
  originalTakes: string[];
  droppedEmits: Map<string, string[]>;
  /** The names the block around this one found (for a branch of an `if`). */
  names?: Map<string, string>;
  /** Variables set before the edit that nothing reads after it: setting them is dead code, which the original keeps. */
  dead?: Set<string>;
  /** Channels the generator names that the original writes inline where they are used, by their code. */
  inline?: Map<string, string>;
  /** The original's emit section: it reads outputs too. */
  emitText?: string;
  /** Outputs of steps no longer called, read from elsewhere now (as the original writes them): for the emits. */
  outputRenames?: Map<string, string>;
}

/** The variable a statement sets (`x = …`), if it sets one. */
const assignedName = (statement: Statement): string | undefined => withoutComments(statement.text).trim().match(/^([A-Za-z_]\w*)\s*=(?!=)/)?.[1];

/** The variable a statement sets by channel code only (not by calling a step: a removed step's call goes). */
const deadName = (statement: Statement, dead: Set<string> | undefined): string | undefined => {
  const name = assignedName(statement);
  if (name === undefined || !dead?.has(name)) return undefined;
  return /(?<![\w.])[A-Z][A-Z0-9_]*\s*\(/.test(maskSource(withoutComments(statement.text))) ? undefined : name;
};

/** Whether a block only sets variables nothing reads any more. */
const onlyDead = (body: string, dead: Set<string> | undefined): boolean => {
  const statements = splitWorkflowStatements(body);
  return statements.length > 0 && statements.every((statement) => deadName(statement, dead) !== undefined);
};

/**
 * The statements of a block in the original (from `own.at` in its text) with the change between two
 * generated versions of them made; null when a change can't be placed.
 */
const patchStatements = (
  original: string,
  own: { at: number; statements: Statement[] },
  wasStatements: Statement[],
  isStatements: Statement[],
  context: Context,
): string | null => {
  const { takeNames, originalTakes } = context;
  const was = { statements: wasStatements };
  const is = { statements: isStatements };
  const left = was.statements.map((statement) => normalized(statement.text));
  const right = is.statements.map((statement) => normalized(statement.text));
  const common = commonPairs(left, right);
  const keptBefore = new Set(common.map(([i]) => i));
  const keptNow = new Map(common.map(([i, j]) => [j, i]));

  const generatedTokens = was.statements.map((statement) => identifiers(statement.text));
  const originalTokens = own.statements.map((statement) => identifiers(statement.text));
  // An `if` block is like another by its conditions first.
  const conditions = (statement: Statement) => {
    const branches = branchesOf(statement.text);
    return branches ? identifiers(branches.map((branch) => branch.head).join(" ")).filter((token) => token !== "if" && token !== "else") : null;
  };
  const generatedConditions = was.statements.map(conditions);
  const originalConditions = own.statements.map(conditions);
  const matched = alignment(generatedTokens, originalTokens, 0.5, (i, j) => {
    const left = generatedConditions[i];
    const right = originalConditions[j];
    if (!left !== !right) return similarity(generatedTokens[i], originalTokens[j]) * 0.8;
    // A step's call is like a step's call, a channel named like a channel named.
    const call = (tokens: string[]) => /^[A-Z][A-Z0-9_]*$/.test(tokens[0] ?? "");
    if (!left || !right) return similarity(generatedTokens[i], originalTokens[j]) * (call(generatedTokens[i]) === call(originalTokens[j]) ? 1 : 0.7);
    // The same conditions, word for word: the same block, wherever the generator writes it.
    if (left.join(" ") === right.join(" ")) return 1 + similarity(generatedTokens[i], originalTokens[j]);
    return 0.6 * alikeNames(left, right) + 0.4 * similarity(generatedTokens[i], originalTokens[j]);
  });

  // Names the generator gave, as the original has them: from statements alike in all but names.
  const votes = new Map<string, Map<string, number>>();
  const vote = (token: string, to: string) => {
    // A step's name stands for a step's name, a channel's for a channel's.
    const step = (name: string) => /^[A-Z][A-Z0-9_]*$/.test(name);
    // (`out` is a step's outputs, `A.out.x`: no name of the code's, whatever the original reads in its place.)
    if (token === to || token.includes(".") || to.includes(".") || step(token) !== step(to) || token === "out" || to === "out") return;
    const counts = votes.get(token) ?? new Map<string, number>();
    counts.set(to, (counts.get(to) ?? 0) + 1);
    votes.set(token, counts);
  };
  for (const [i, j] of matched) {
    const from = generatedTokens[i];
    const to = originalTokens[j];
    // Between the names both have, names that differ one for one.
    const pairs = [...commonPairs(from, to), [from.length, to.length] as [number, number]];
    let lastFrom = 0;
    let lastTo = 0;
    const segments: Array<[number, number, number, number]> = [];
    for (const [a, b] of pairs) {
      segments.push([lastFrom, a, lastTo, b]);
      lastFrom = a + 1;
      lastTo = b + 1;
    }
    // What a statement sets stands for what the other sets only where the two are alike in all but names
    // (`ch_x = A.out.y.map {…}` is not `x = A.out.y`).
    const target = assignedName(was.statements[i]);
    const alikeButNames = segments.every(([a0, a1, b0, b1]) => a1 - a0 === b1 - b0);
    for (const [a0, a1, b0, b1] of segments) {
      if (a1 - a0 !== b1 - b0) continue;
      for (let k = 0; k < a1 - a0; k += 1) {
        if (!alikeButNames && a0 + k === 0 && from[0] === target) continue;
        vote(from[a0 + k], to[b0 + k]);
      }
    }
  }
  for (const [take, name] of takeNames) vote(take, name);
  const names = new Map<string, string>(context.names);
  for (const [from, counts] of votes) {
    const [best] = [...counts].sort((a, b) => b[1] - a[1]);
    if (best) names.set(from, best[0]);
  }

  // Channels the generator names (`ch_x = …`) that the original has no name for: written inline where used.
  const inline = new Map(context.inline);
  const setCount = new Map<string, number>();
  for (const statement of was.statements) {
    const name = assignedName(statement);
    if (name !== undefined) setCount.set(name, (setCount.get(name) ?? 0) + 1);
  }
  for (const statement of was.statements) {
    const assignment = withoutComments(statement.text).trim().match(/^([A-Za-z_]\w*)\s*=(?!=)\s*([\s\S]+)$/);
    // Set once, here (a channel set again, in an `if`, say, is not one code).
    if (!assignment || setCount.get(assignment[1]) !== 1 || context.inline?.has(assignment[1]) || originalTokens.some((tokens) => tokens.includes(assignment[1]))) continue;
    // Channel code only: a step's call is not written twice.
    if (/(?<![\w.])[A-Z][A-Z0-9_]*\s*\(/.test(maskSource(assignment[2]))) continue;
    inline.set(assignment[1], assignment[2].trim());
  }

  // A statement changed one for one (a setting, a name): changed where it is written, as written.
  const changedInPlace = new Map<number, string>();
  // Steps no longer called.
  const calledIn = (statements: Statement[]) =>
    new Set(statements.flatMap((statement) => [...maskSource(withoutComments(statement.text)).matchAll(/(?<![\w.])([A-Z][A-Z0-9_]*)\s*\(/g)].map((match) => match[1])));
  const stillCalled = calledIn(is.statements);
  const stillThere = new Set(is.statements.flatMap((statement) => identifiers(statement.text)));
  const gone = new Set([...calledIn(was.statements)].filter((name) => !stillCalled.has(name) && !stillThere.has(name)));
  /**
   * A statement the original writes otherwise (N-WAVE gathers what several of its statements do),
   * changed only by a step no longer called dropping out: the original's statements that mix in that
   * step's outputs go instead.
   */
  const onlyDropped = (i: number, k: number): boolean => {
    const left = identifiers(was.statements[i].text);
    const right = identifiers(is.statements[k].text);
    const counts = new Map<string, number>();
    for (const token of left) counts.set(token, (counts.get(token) ?? 0) + 1);
    for (const token of right) {
      const count = counts.get(token) ?? 0;
      // N-WAVE writes `channel.empty()` where an input is gone.
      if (count === 0 && !["channel", "Channel", "empty"].includes(token)) return false;
      counts.set(token, count - 1);
    }
    const left_ = [...counts].filter(([, count]) => count > 0).map(([token]) => token);
    const emits = new Set([...context.droppedEmits.values()].flat());
    const owners = new Set(context.droppedEmits.keys());
    // The outputs of steps that are gone.
    const outputs = new Set(
      [...maskSource(was.statements[i].text).matchAll(/(?<![\w.])([A-Z][A-Z0-9_]*)\s*\.\s*out\s*\.\s*([A-Za-z_]\w*)/g)]
        .filter((match) => gone.has(match[1]))
        .map((match) => match[2]),
    );
    if (!left_.every((token) => gone.has(token) || emits.has(token) || owners.has(token) || outputs.has(token) || ["out", "mix", "concat"].includes(token))) return false;
    return left_.some((token) => gone.has(token) || emits.has(token));
  };
  const aliases = new Map<number, Statement[]>();
  const aliasNames = new Set<string>();
  /**
   * `name = channel` changed, where the original has no such statement but writes the channel (or
   * a name of its own for it) where it is used: the changed statement goes before the first use,
   * and the uses take its name.
   */
  /**
   * A channel the original names too (`.set { name }`, say), with operators added to it: it is
   * named again after the statement that names it.
   */
  const reassigned = (name: string, before: string, after: string): boolean => {
    if (!after.startsWith(before) || !after.slice(before.length).trimStart().startsWith(".")) return false;
    const defines = new RegExp(`^\\s*${name}\\s*=(?!=)|\\.\\s*(?:set|tap)\\s*\\{\\s*${name}\\s*\\}`);
    const at = own.statements.findIndex((statement) => defines.test(maskSource(withoutComments(statement.text))));
    if (at === -1) return false;
    const statement = { text: `${name} = ${name}${after.slice(before.length).trim()}`, column: 0, comments: [] } as unknown as Statement;
    aliases.set(at + 1, [...(aliases.get(at + 1) ?? []), statement]);
    aliasNames.add(name);
    return true;
  };
  const inlinedAlias = (i: number, k: number): boolean => {
    const assignment = /^([A-Za-z_]\w*)\s*=(?!=)\s*([\s\S]+)$/;
    const was_ = withoutComments(was.statements[i].text).trim().match(assignment);
    const is_ = withoutComments(is.statements[k].text).trim().match(assignment);
    if (!was_ || !is_ || was_[1] !== is_[1]) return false;
    const name = was_[1];
    if (originalTokens.some((tokens) => tokens.includes(name))) return reassigned(name, was_[2].trim(), is_[2].trim());
    const uses = [...matched]
      .filter(([g]) => g !== i && generatedTokens[g].includes(name))
      .map(([, o]) => o)
      .sort((a, b) => a - b);
    if (uses.length === 0) return false;
    const inline = [names.get(name), renamed(was_[2], names).trim(), was_[2].trim()].filter((text): text is string => Boolean(text));
    // Where the original writes it: the same code, spaced as it may be, outside comments.
    const pattern = (text: string) => {
      const tokens = lexed(text).map((token) => token.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/^params\\\./, "params\\s*\\.\\s*"));
      return new RegExp(`(?<![\\w.])${tokens.join("\\s*")}(?![\\w])`, "g");
    };
    const written = inline.find((text) => uses.every((o) => pattern(text).test(blankComments(changedInPlace.get(o) ?? own.statements[o].text))));
    if (!written) return false;
    for (const o of uses) {
      const text = changedInPlace.get(o) ?? own.statements[o].text;
      let out = "";
      let last = 0;
      for (const match of blankComments(text).matchAll(pattern(written))) {
        out += text.slice(last, match.index) + name;
        last = (match.index ?? 0) + match[0].length;
      }
      changedInPlace.set(o, out + text.slice(last));
    }
    // The channel the generator names was itself the original's (a take named otherwise).
    const channel = renamed(was_[2], names).trim();
    if (/^[A-Za-z_]\w*$/.test(channel) && /^[A-Za-z_]\w*$/.test(written) && !originalTokens.some((tokens) => tokens.includes(channel)) && !originalTakes.includes(channel)) names.set(was_[2].trim(), written);
    const statement = { ...is.statements[k], text: `${name} = ${is_[2].trim()}` };
    aliases.set(uses[0], [...(aliases.get(uses[0]) ?? []), statement]);
    aliasNames.add(name);
    return true;
  };
  /**
   * Outputs of steps no longer called that are read from elsewhere now (steps grouped: `SORT.out.bam`
   * is `GROUP.out.bam`), by the reference as the original writes it.
   */
  const outputRenames = new Map<string, string>();
  /** The outputs of steps no longer called that a statement now reads from elsewhere, where its code is otherwise the same. */
  const renamesIn = (i: number, k: number): Map<string, string> | null => {
    const references = (text: string) => [...maskSource(withoutComments(text)).matchAll(OUTPUT_REFERENCE)];
    const shape = (text: string) => normalized(maskSource(withoutComments(text)).replace(OUTPUT_REFERENCE, "\0"));
    const wasText = was.statements[i].text;
    const isText = is.statements[k].text;
    if (shape(wasText) !== shape(isText)) return null;
    const from = references(wasText);
    const to = references(isText);
    if (from.length !== to.length) return null;
    const renames = new Map<string, string>();
    for (let n = 0; n < from.length; n += 1) {
      const before = outputKey(from[n][1], from[n][2]);
      const after = outputKey(to[n][1], to[n][2]);
      if (before === after) continue;
      if (!gone.has(from[n][1])) return null;
      const asWritten = outputKey(names.get(from[n][1]) ?? from[n][1], from[n][2]);
      if (renames.has(asWritten) && renames.get(asWritten) !== after) return null;
      renames.set(asWritten, after);
    }
    return renames.size > 0 ? renames : null;
  };
  /** Noted for the emits, which read outputs too. */
  const noteRenames = (renames: Map<string, string>) => {
    for (const [reference, to] of renames) if (!context.outputRenames?.has(reference)) context.outputRenames?.set(reference, to);
  };
  /** A statement the original writes otherwise, changed only by such outputs: they change where the original reads them. */
  const outputsRenamed = (i: number, k: number): boolean => {
    const renames = renamesIn(i, k);
    if (!renames) return false;
    // Each one read in the original (its main code or its emits).
    const readInOriginal = new Set(
      [...own.statements.map((statement) => statement.text), context.emitText ?? ""].flatMap((text) =>
        [...maskSource(withoutComments(text)).matchAll(OUTPUT_REFERENCE)].map((match) => outputKey(match[1], match[2])),
      ),
    );
    if (![...renames.keys()].every((reference) => readInOriginal.has(reference))) return false;
    for (const [reference, to] of renames) outputRenames.set(reference, to);
    noteRenames(renames);
    return true;
  };
  /** A statement as written with the outputs read from elsewhere now. */
  const withOutputsRenamed = (text: string): string => withOutputsReplaced(text, outputRenames);
  /**
   * A step's call with other arguments, where the original calls it inside a longer statement
   * (`STEP ( a, b ).csv.map { … }.set { x }`): those arguments change in that call, the only one of it.
   */
  const argumentsChanged = (i: number, k: number): boolean => {
    const callIn = (text: string) => {
      const masked = maskSource(blankComments(text));
      // (`x = STEP(a, b)` too, where only the arguments differ.)
      const match = masked.match(/^\s*(?:([A-Za-z_]\w*)\s*=\s*)?([A-Z][A-Z0-9_]*)\s*\(/);
      if (!match) return null;
      const open = match[0].length - 1;
      const close = closing(masked, open);
      if (close === -1 || masked.slice(close + 1).trim() !== "") return null;
      return { sets: match[1], step: match[2], args: argumentsIn(masked, open, close).map(({ start, end }) => text.slice(start, end)) };
    };
    const from = callIn(was.statements[i].text);
    const to = callIn(is.statements[k].text);
    if (!from || !to || from.step !== to.step || from.sets !== to.sets || from.args.length !== to.args.length) return false;
    const step = names.get(from.step) ?? from.step;
    const calls = own.statements.flatMap((statement, j) => {
      const text = changedInPlace.get(j) ?? statement.text;
      const masked = maskSource(blankComments(text));
      return [...masked.matchAll(new RegExp(`(?<![\\w.$])${step}\\s*\\(`, "g"))].map((match) => ({ j, text, masked, open: (match.index ?? 0) + match[0].length - 1 }));
    });
    if (calls.length !== 1) return false;
    const [call] = calls;
    const close = closing(call.masked, call.open);
    const written = close === -1 ? [] : argumentsIn(call.masked, call.open, close);
    if (written.length !== from.args.length) return false;
    // What the new arguments read has a name in the original.
    const known = new Set([...originalTokens.flat(), ...originalTakes]);
    let text = call.text;
    for (let at = written.length - 1; at >= 0; at -= 1) {
      if (normalized(from.args[at]) === normalized(to.args[at])) continue;
      const argument = renamed(to.args[at], names);
      const reads = [...maskSource(argument).matchAll(/(?<![\w.$])([a-z_]\w*)(?![\w$(:])/g)].map((match) => match[1]).filter((name) => !["params", "channel", "true", "false", "null"].includes(name));
      if (reads.some((name) => !known.has(name) && !closureParameters(argument).has(name))) return false;
      text = text.slice(0, written[at].start) + argument + text.slice(written[at].end);
    }
    changedInPlace.set(call.j, text);
    return true;
  };
  const pairedBefore = new Set<number>();
  const pairedNow = new Set<number>();
  let lastBefore = 0;
  let lastNow = 0;
  const target = (statement: Statement) => withoutComments(statement.text).trim().match(/^([A-Za-z_]\w*)\s*=(?!=)/)?.[1];
  const pair = (i: number, k: number): boolean => {
    const at = matched.get(i);
    if (at === undefined) {
      // A channel the generator names that the original writes inline where it is used.
      return inlinedAlias(i, k) || onlyDropped(i, k) || outputsRenamed(i, k) || argumentsChanged(i, k);
    }
    if (changedInPlace.has(at)) return false;
    const ownText = own.statements[at].text;
    const wasText = was.statements[i].text;
    const isText = is.statements[k].text;
    const text = branchesPatched(ownText, wasText, isText, { ...context, names, inline }) ?? editedInPlace(ownText, wasText, isText, names, originalTakes, inline);
    if (text === null) return argumentsChanged(i, k);
    changedInPlace.set(at, text);
    return true;
  };
  for (const [a, b] of [...common, [was.statements.length, is.statements.length] as [number, number]]) {
    // Between the statements kept: one for one where as many went as came, else by what they set or how alike they are.
    const pairs: Array<[number, number]> = [];
    if (a - lastBefore === b - lastNow) {
      for (let k = 0; k < a - lastBefore; k += 1) pairs.push([lastBefore + k, lastNow + k]);
    } else {
      let from = lastNow;
      for (let i = lastBefore; i < a; i += 1) {
        for (let k = from; k < b; k += 1) {
          const sameTarget = target(was.statements[i]) !== undefined && target(was.statements[i]) === target(is.statements[k]);
          if (!sameTarget && similarity(identifiers(was.statements[i].text), identifiers(is.statements[k].text)) < 0.6) continue;
          pairs.push([i, k]);
          from = k + 1;
          break;
        }
      }
    }
    for (const [i, k] of pairs) {
      const renames = renamesIn(i, k);
      if (renames) noteRenames(renames);
      if (!pair(i, k)) continue;
      pairedBefore.add(i);
      pairedNow.add(k);
    }
    lastBefore = a + 1;
    lastNow = b + 1;
  }

  // What goes out: the original statement of each generated statement the edit removes.
  const removed = new Set<number>();
  for (let i = 0; i < was.statements.length; i += 1) {
    if (keptBefore.has(i) || pairedBefore.has(i)) continue;
    // Setting what nothing reads any more: the original keeps it.
    if (deadName(was.statements[i], context.dead) !== undefined) continue;
    const j = matched.get(i);
    if (j === undefined) return null;
    removed.add(j);
  }
  // What mixes in only the outputs of steps no longer called.
  if (gone.size > 0) {
    const goneAsWritten = new Set([...gone].map((name) => names.get(name) ?? name));
    own.statements.forEach((statement, j) => {
      if (removed.has(j) || changedInPlace.has(j)) return;
      const mix = withoutComments(statement.text).trim().match(/^([A-Za-z_]\w*)\s*=\s*\1\s*\.\s*mix\s*\(([\s\S]*)\)$/);
      if (!mix) return;
      const steps = [...mix[2].matchAll(/(?<![\w.])([A-Z][A-Z0-9_]*)\s*\.\s*out\b/g)].map((match) => match[1]);
      // Not where those outputs are read from elsewhere now.
      if (withOutputsRenamed(statement.text) !== statement.text) return;
      if (steps.length > 0 && steps.every((step) => goneAsWritten.has(step))) removed.add(j);
    });
  }
  // A statement the generator only moved: the original's, as written, moves (not the generated code).
  const asWritten = new Set<Statement>();
  const movedAsWritten = (j: number): Statement | null => {
    const i = left.findIndex((text, at) => text === right[j] && !keptBefore.has(at) && !pairedBefore.has(at));
    const at = i === -1 ? undefined : matched.get(i);
    if (at === undefined || !removed.has(at)) return null;
    const statement = own.statements[at];
    asWritten.add(statement);
    return statement;
  };
  // What comes in: after the original statement of the last generated one kept before it.
  const inserted = new Map<number, Statement[]>();
  let anchor = -1;
  for (let j = 0; j < is.statements.length; j += 1) {
    const kept = keptNow.get(j);
    if (kept !== undefined) {
      const at = matched.get(kept);
      if (at !== undefined) anchor = at;
      continue;
    }
    if (pairedNow.has(j)) continue;
    // Not before the original statement that calls a step it reads (`STEP.out…`): where the
    // original calls a step in a statement that does more, the generator's call matches nothing.
    const reads = [...maskSource(withoutComments(is.statements[j].text)).matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*\.\s*out\b/g)].map((match) => match[1]);
    for (const step of reads) {
      const calling = own.statements.findIndex((statement) => new RegExp(`(?<![\\w.])${step}\\s*\\(`).test(maskSource(withoutComments(statement.text))));
      if (calling > anchor) anchor = calling;
    }
    inserted.set(anchor, [...(inserted.get(anchor) ?? []), movedAsWritten(j) ?? is.statements[j]]);
  }
  for (const [use, statements] of aliases) inserted.set(use - 1, [...(inserted.get(use - 1) ?? []), ...statements]);
  // The outputs read from elsewhere now, in the statements as written.
  own.statements.forEach((statement, j) => {
    if (removed.has(j)) return;
    const text = changedInPlace.get(j) ?? statement.text;
    const renamedText = withOutputsRenamed(text);
    if (renamedText !== text) changedInPlace.set(j, renamedText);
  });
  if (removed.size === 0 && inserted.size === 0 && changedInPlace.size === 0) return original;
  // Statements that come in right where a like one goes out take its place (past statements of the
  // original that the generated code doesn't have).
  const anchors = new Set(matched.values());
  for (const [at, statements] of [...inserted]) {
    let to = at + 1;
    while (to < own.statements.length && !removed.has(to) && !anchors.has(to) && !changedInPlace.has(to)) to += 1;
    if (!removed.has(to) || inserted.has(to)) continue;
    if (similarity(identifiers(statements[0].text), originalTokens[to]) < 0.5) continue;
    inserted.delete(at);
    inserted.set(to, statements);
  }

  // An `if` block as written is not traded for N-WAVE's: what changed in it couldn't be placed.
  const isBlock = (text: string) => /^\s*if\s*\(/.test(maskSource(withoutComments(text)));
  const blocksIn = [...inserted.values()].flat().some((statement) => isBlock(statement.text));
  if (blocksIn && [...removed].some((j) => isBlock(own.statements[j].text))) return null;
  const first = own.statements[0];
  const indent = " ".repeat(first?.column ?? 4);
  // The names of channels the edit brought in stay.
  for (const name of aliasNames) names.delete(name);
  const insertion = (statements: Statement[]) =>
    statements.map((statement) => (asWritten.has(statement) ? `${indent}${statement.text}` : renamed(indented(statement, indent), names))).join("\n");
  const ownMain = original.slice(own.at);
  /** Where a statement (with the comments right before it) starts and ends in the original's text. */
  const span = (statement: Statement): { start: number; end: number } => {
    const start = own.at + (statement.start ?? ownMain.indexOf(statement.text));
    let from = start;
    for (const comment of [...statement.comments].reverse()) {
      const at = original.lastIndexOf(comment, from - 1);
      if (at < own.at) break;
      from = at;
    }
    return { start: from, end: start + statement.text.length };
  };

  // From the end, so earlier positions hold.
  const edits: Array<{ at: number; end: number; text: string }> = [];
  own.statements.forEach((statement, j) => {
    const add = inserted.get(j);
    // A statement replaced keeps the comments above it.
    const { start: spanStart, end } = span(statement);
    const start = add ? own.at + (statement.start ?? ownMain.indexOf(statement.text)) : spanStart;
    if (removed.has(j)) {
      const lineStart = original.lastIndexOf("\n", start - 1) + 1;
      const lineEnd = original.indexOf("\n", end);
      const wholeLines = original.slice(lineStart, start).trim() === "" && original.slice(end, lineEnd === -1 ? original.length : lineEnd).trim() === "";
      const cut = wholeLines ? { at: lineStart, end: lineEnd === -1 ? original.length : lineEnd + 1 } : { at: start, end };
      edits.push({ ...cut, text: add ? `${insertion(add)}\n` : "" });
    } else {
      const changed = changedInPlace.get(j);
      if (changed !== undefined) {
        const at = own.at + (statement.start ?? ownMain.indexOf(statement.text));
        edits.push({ at, end: at + statement.text.length, text: changed });
      }
      if (add) edits.push({ at: end, end, text: `\n${insertion(add)}` });
    }
  });
  const head = inserted.get(-1);
  if (head) {
    const at = first ? original.lastIndexOf("\n", span(first).start - 1) + 1 : own.at;
    edits.push({ at, end: at, text: first ? `${insertion(head)}\n` : `\n${insertion(head)}\n` });
  }
  let result = original;
  for (const edit of edits.sort((a, b) => b.at - a.at)) result = result.slice(0, edit.at) + edit.text + result.slice(edit.end);
  return result;
};
