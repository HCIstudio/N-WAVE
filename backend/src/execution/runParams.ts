// The parameters every run is given (--outdir, --inputdir, …). A script with a
// `params { }` block declares its parameters, and Nextflow refuses a run that
// passes one neither the block nor the config declares.

import fs from "node:fs";
import path from "node:path";

/** Parameters a run passes, in the order they are passed. */
export const RUN_PARAMS = ["outdir", "inputdir", "max_cpus", "max_memory"] as const;
export type RunParam = (typeof RUN_PARAMS)[number];

/** Comments and the text of strings blanked, so braces and names in them don't count. */
const codeOnly = (source: string): string =>
  source.replace(
    /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match) => (match.startsWith("/") ? " " : '""')
  );

/** The body of a script's top-level `params { }` block; null when it has none. */
const paramsBlock = (script: string): string | null => {
  const code = codeOnly(script);
  const start = /^params\s*\{/m.exec(code);
  if (!start) return null;
  const from = start.index + start[0].length;
  let depth = 1;
  for (let at = from; at < code.length; at++) {
    if (code[at] === "{") depth++;
    else if (code[at] === "}" && --depth === 0) return code.slice(from, at);
  }
  return code.slice(from);
};

/**
 * The run's parameters this script takes: all of them, unless it has a
 * `params { }` block; then those the block or a config sets.
 */
export const acceptedRunParams = (script: string, configs: string[]): RunParam[] => {
  const block = paramsBlock(script);
  if (block === null) return [...RUN_PARAMS];
  const configCode = configs.map(codeOnly);
  return RUN_PARAMS.filter(
    (name) =>
      new RegExp(`^\\s*${name}\\b`, "m").test(block) ||
      configCode.some((config) => new RegExp(`(?:^|[\\s{;.])${name}\\s*=(?!=)`).test(config))
  );
};

/** The text of every config file in a run's workflow folder. */
export const readConfigs = (folder: string): string[] =>
  fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".config"))
    .map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8"));
