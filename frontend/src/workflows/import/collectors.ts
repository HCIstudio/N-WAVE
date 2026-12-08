// Channels collected a line at a time: `ch_versions = Channel.empty()`, then
// `ch_versions = ch_versions.mix(FASTQC.out.versions)` after each step. Each
// line would import as a node of its own; read together they are one
// `mix` of everything collected, written where the last line was.

import { closingBracket, definedNames, maskSource, type Statement, usedNames } from "./nextflowSource";

/** `v = v.mix(a, b)` or `v = v.concat(a)`: v, the operator and its arguments; null for anything else. */
const addsToItself = (text: string): { name: string; operator: string; args: string } | null => {
  const masked = maskSource(text);
  const head = masked.match(/^\s*([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\s*\.\s*(mix|concat)\s*\(/);
  if (!head || head[1] !== head[2]) return null;
  const open = head[0].length - 1;
  const close = closingBracket(masked, open);
  if (close < 0 || masked.slice(close + 1).trim()) return null;
  const args = text.slice(open + 1, close).trim();
  return args ? { name: head[1], operator: head[3], args } : null;
};

/** `a.b(c).d`: code another operator can follow without parentheses around it. */
const chainable = (code: string): boolean => {
  let flat = maskSource(code).trim();
  for (let before = ""; before !== flat; ) {
    before = flat;
    flat = flat.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g, "");
  }
  return /^[A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*$/.test(flat);
};

const indentOf = (column: number) => " ".repeat(column);

/**
 * An `if` (or `switch`) whose only use of v is adding to it, on lines of
 * their own: `v = v.mix(…)`.
 */
const onlyAddsTo = (text: string, name: string): boolean => {
  let masked = maskSource(text);
  if (!/^\s*(?:if|switch)\b/.test(masked)) return false;
  const adds = [...masked.matchAll(new RegExp(`^[ \\t]*${name}\\s*=\\s*${name}\\s*\\.\\s*mix\\s*\\(`, "gm"))];
  for (const add of adds) {
    const start = add.index ?? 0;
    const close = closingBracket(masked, start + add[0].length - 1);
    if (close < 0 || !/^[ \t]*(?:\n|$)/.test(masked.slice(close + 1))) return false;
    masked = masked.slice(0, start) + " ".repeat(close + 1 - start) + masked.slice(close + 1);
  }
  return adds.length > 0 && !new RegExp(`(?<![.\\w])${name}(?!\\w)`).test(masked);
};

/**
 * The first collector in the statements, written as one: the indexes of the
 * statements it replaces and the one statement, which goes where the last of
 * them was. A collector is a variable whose assignments after the first all
 * add to it (`v = v.mix(…)`, or all `v = v.concat(…)`), that nothing reads
 * before the last of them, and whose lines can move to the last one without
 * reading anything that changed. Its `if`s that only add to it (`mix`, in
 * any order) stay as they are; any other assignment keeps it as it is.
 */
const findCollector = (
  statements: Statement[],
  keep: (text: string) => boolean,
): { indexes: number[]; statement: Statement } | null => {
  const assigned = statements.map((statement) => definedNames(statement.text));
  const known = new Set(assigned.flat());
  const reads = statements.map((statement) => new Set(usedNames(statement.text, known).variables));
  for (const name of new Set(assigned.flat())) {
    const indexes = assigned.flatMap((names, index) => (names.includes(name) ? [index] : []));
    const first = indexes[0];
    const firstText = statements[first].text;
    if (keep(firstText)) continue;
    const adds = new Map<number, { operator: string; args: string }>();
    const conditional: number[] = [];
    let other = false;
    for (const index of indexes) {
      const add = addsToItself(statements[index].text);
      if (add?.name === name) adds.set(index, add);
      else if (onlyAddsTo(statements[index].text, name)) conditional.push(index);
      else if (index !== first) other = true;
    }
    if (other || adds.size < (adds.has(first) ? 2 : 1)) continue;
    const operators = new Set([...adds.values()].map((add) => add.operator));
    if (operators.size !== 1 || (conditional.length > 0 && !operators.has("mix"))) continue;
    const operator = [...operators][0];
    const added = [...adds.keys()];
    const last = added[added.length - 1];
    // The first line, `v = <base>`, goes in too unless an `if` adds to v before the last line.
    const assignment = maskSource(firstText).match(new RegExp(`^\\s*(?:def\\s+)?${name}\\s*=(?!=)\\s*`));
    if (!assignment) continue;
    const withBase = !adds.has(first) && !conditional.some((index) => index < last);
    if (!adds.has(first) && !withBase && added.length < 2) continue;
    const gathered = withBase ? [first, ...added] : added;
    // Nothing else reads v between, and nothing the lines read changes before the last one.
    const between = (index: number) => index > first && index < last && !indexes.includes(index);
    if (statements.some((_, index) => between(index) && reads[index].has(name))) continue;
    if ([...adds.values()].some((add) => usedNames(add.args, new Set([name])).variables.length > 0)) continue;
    const changed = (from: number) =>
      new Set(statements.flatMap((_, index) => (index > from && index <= last && !gathered.includes(index) ? assigned[index] : [])));
    if (gathered.some((index) => [...reads[index]].some((read) => read !== name && changed(index).has(read)))) continue;

    const at = statements[last];
    const inner = indentOf(at.column + 4);
    const base = withBase ? firstText.slice(assignment[0].length).trim() : name;
    const head = withBase ? firstText.slice(0, assignment[0].length).trimStart() : `${name} = `;
    // Each argument with the comments that were above its line, and a comma after all but the last.
    const lines = added.flatMap((index, position) => [
      ...(index === gathered[0] ? [] : statements[index].comments.map((comment) => `${inner}${comment.trim()}`)),
      `${inner}${(adds.get(index) as { args: string }).args}${position < added.length - 1 ? "," : ""}`,
    ]);
    const text = [`${head}${chainable(base) ? base : `(${base})`}.${operator}(`, ...lines, `${indentOf(at.column)})`].join("\n");
    const opening = statements[gathered[0]];
    return {
      indexes: gathered,
      statement: { text, column: at.column, comments: opening.comments, blankBefore: opening.blankBefore, collects: name },
    };
  }
  return null;
};

/**
 * The statements with each collector written as one statement, where its
 * last line was. `keep` names first lines to leave alone (N-WAVE's inputs).
 */
export const gatherCollectors = (statements: Statement[], keep: (text: string) => boolean = () => false): Statement[] => {
  let list = statements;
  for (let found = findCollector(list, keep); found; found = findCollector(list, keep)) {
    const { indexes, statement } = found;
    const last = indexes[indexes.length - 1];
    list = list.flatMap((entry, index) => (index === last ? [statement] : indexes.includes(index) ? [] : [entry]));
  }
  return list;
};
