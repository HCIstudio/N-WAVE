// A project's own Nextflow configuration, as imported: nextflow.config and the
// files it includes (`includeConfig`), its parameters and its profiles.
// N-WAVE shows it; its runs and its export use the nextflow.config N-WAVE
// writes, which takes the step settings it found here into the nodes.

import { maskSource } from "../workflows/import/nextflowSource";

/** One `includeConfig` of a config file. */
export interface ConfigInclude {
  /** The files it can include, by path from the project folder (two for `a ? 'x' : 'y'`). */
  paths: string[];
  /** Under a profile: only `-profile <name>` reads it. */
  profile?: string;
  /** Chosen by a condition (a parameter, an environment variable), or put together when it runs. */
  conditional: boolean;
}

/** Where the brace at each place opens: the names of the blocks it is in (`profiles`, `test`). */
const blockNames = (masked: string, at: number): string[] => {
  const stack: string[] = [];
  for (let index = 0; index < at; index += 1) {
    if (masked[index] === "{") stack.push(masked.slice(Math.max(0, index - 80), index).match(/([A-Za-z_][\w.-]*)\s*$/)?.[1] ?? "");
    else if (masked[index] === "}") stack.pop();
  }
  return stack;
};

const join = (folder: string, path: string): string | null => {
  const parts = folder ? folder.split("/") : [];
  for (const part of path.replace(/^\.\//, "").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
};

const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** The `includeConfig` lines of a config file, with the project files each can include. */
export const configIncludes = (text: string, path: string, known: (path: string) => boolean): ConfigInclude[] => {
  const masked = maskSource(text);
  const includes: ConfigInclude[] = [];
  for (const match of masked.matchAll(/(^|[\s;{])includeConfig\b/gm)) {
    const start = (match.index ?? 0) + match[1].length;
    const lineEnd = text.indexOf("\n", start);
    const expression = text.slice(start + "includeConfig".length, lineEnd < 0 ? text.length : lineEnd).trim();
    // A plain path, maybe with the brace of a one-line block after it (`test { includeConfig 'x' }`).
    const literal = expression.match(/^(['"])([^'"$]+)\1[\s;}]*$/);
    const candidates = literal ? [literal[2]] : [...expression.matchAll(/(['"])([^'"$]+\.config)\1/g)].map((found) => found[2]);
    const paths = candidates
      .map((candidate) => join(folderOf(path), candidate))
      .filter((candidate): candidate is string => candidate !== null && known(candidate));
    const blocks = blockNames(masked, start);
    const profile = blocks[0] === "profiles" && blocks[1] ? blocks[1] : undefined;
    if (paths.length > 0 || !literal) includes.push({ paths, profile, conditional: !literal });
  }
  return includes;
};

/**
 * The configuration Nextflow reads for a plain run (no profile): nextflow.config
 * with each file it includes outside a profile put in place of its
 * `includeConfig`, as Nextflow does. Only includes of files of the project
 * by a plain path count; one chosen by a condition is left out.
 */
export const resolvedConfig = (files: Record<string, string>, path = "nextflow.config"): string => {
  const inline = (current: string, seen: Set<string>): string => {
    const text = files[current];
    if (text === undefined || seen.has(current)) return "";
    const within = new Set([...seen, current]);
    const masked = maskSource(text);
    let out = "";
    let last = 0;
    for (const match of masked.matchAll(/(^|[\s;{])includeConfig\b[^\n]*/gm)) {
      const start = (match.index ?? 0) + match[1].length;
      const end = start + match[0].length - match[1].length;
      const [include] = configIncludes(text.slice(start, end), current, (candidate) => candidate in files);
      const blocks = blockNames(masked, start);
      if (!include || include.conditional || include.paths.length !== 1 || blocks.includes("profiles")) continue;
      out += `${text.slice(last, start)}// from ${include.paths[0]}\n${inline(include.paths[0], within)}\n`;
      last = end;
    }
    return out + text.slice(last);
  };
  return inline(path, new Set());
};

/** A parameter the configuration sets: its value as written, and the file. */
export interface ConfigParameter {
  name: string;
  value: string;
  file: string;
}

/** The parameters a config file sets: `params { x = … }` and `params.x = …`, outside profiles. */
export const configParameters = (text: string, file: string): ConfigParameter[] => {
  const masked = maskSource(text);
  const found = new Map<string, ConfigParameter>();
  const valueAt = (from: number) => {
    const end = text.indexOf("\n", from);
    const value = text
      .slice(from, end < 0 ? text.length : end)
      .replace(/\s+\/\/.*$/, "")
      .trim();
    // A list or a map over several lines: shown short.
    const open = value.match(/([[{(])$/)?.[1];
    return open ? `${value.slice(0, -1)}${open}…${{ "[": "]", "{": "}", "(": ")" }[open]}` : value;
  };
  for (const match of masked.matchAll(/(^|[\s;{])params\.([A-Za-z_]\w*)[ \t]*=(?!=)[ \t]*/gm)) {
    const at = (match.index ?? 0) + match[1].length;
    if (blockNames(masked, at).length > 0) continue;
    found.set(match[2], { name: match[2], value: valueAt(at + match[0].length - match[1].length), file });
  }
  for (const block of masked.matchAll(/(^|[\s;}])params\s*\{/gm)) {
    const open = (block.index ?? 0) + block[0].length - 1;
    if (blockNames(masked, open).length > 0) continue;
    let depth = 0;
    let end = open;
    for (; end < masked.length; end += 1) {
      if (masked[end] === "{") depth += 1;
      else if (masked[end] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const body = masked.slice(open + 1, end);
    let nested = 0;
    let lineStart = 0;
    let nestedAtLineStart = 0;
    for (let index = 0; index <= body.length; index += 1) {
      const char = body[index];
      if (index === body.length || char === "\n") {
        if (nestedAtLineStart === 0) {
          const line = body.slice(lineStart, index).match(/^[ \t]*([A-Za-z_]\w*)[ \t]*=(?!=)[ \t]*/);
          if (line) found.set(line[1], { name: line[1], value: valueAt(open + 1 + lineStart + line[0].length), file });
        }
        lineStart = index + 1;
        nestedAtLineStart = nested;
      } else if (char === "{" || char === "[" || char === "(") nested += 1;
      else if (char === "}" || char === "]" || char === ")") nested -= 1;
    }
  }
  return [...found.values()];
};

/** The profiles a config file defines (`profiles { docker { … } test { … } }`). */
export const configProfiles = (text: string): string[] => {
  const masked = maskSource(text);
  const profiles: string[] = [];
  for (const block of masked.matchAll(/(^|[\s;}])profiles\s*\{/gm)) {
    const open = (block.index ?? 0) + block[0].length - 1;
    let depth = 0;
    for (let index = open; index < masked.length; index += 1) {
      if (masked[index] === "{") {
        depth += 1;
        if (depth === 2) {
          const name = masked.slice(open + 1, index).match(/([A-Za-z_][\w-]*)\s*$/)?.[1];
          if (name && !profiles.includes(name)) profiles.push(name);
        }
      } else if (masked[index] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
  }
  return profiles;
};

/** A parameter's description and type, from nextflow_schema.json (the nf-core schema). */
export interface SchemaParameter {
  description?: string;
  type?: string;
  defaultValue?: string;
}

/** The parameters nextflow_schema.json describes, by name. */
export const schemaParameters = (json: string): Map<string, SchemaParameter> => {
  const described = new Map<string, SchemaParameter>();
  let schema: unknown;
  try {
    schema = JSON.parse(json);
  } catch {
    return described;
  }
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const properties = record.properties;
    if (properties && typeof properties === "object") {
      for (const [name, spec] of Object.entries(properties as Record<string, unknown>)) {
        if (!spec || typeof spec !== "object") continue;
        const entry = spec as Record<string, unknown>;
        if (entry.properties) continue;
        described.set(name, {
          description: typeof entry.description === "string" ? entry.description : undefined,
          type: typeof entry.type === "string" ? entry.type : undefined,
          defaultValue: entry.default === undefined ? undefined : String(entry.default),
        });
      }
    }
    for (const key of ["$defs", "definitions"]) {
      const groups = record[key];
      if (groups && typeof groups === "object") for (const group of Object.values(groups)) visit(group);
    }
  };
  visit(schema);
  return described;
};

/** A config file for nf-test (`nf-test.config`, `tests/…`), not for a run. */
export const isTestConfig = (path: string) => path === "nf-test.config" || /(^|\/)tests\//.test(path);

/** The statements at the top of a config text (or a block's body), each with its head. */
export const statementsOf = (text: string): Array<{ text: string; head: string }> => {
  const masked = maskSource(text);
  const statements: Array<{ text: string; head: string }> = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index <= masked.length; index += 1) {
    const char = masked[index];
    if (char === "{" || char === "[" || char === "(") depth += 1;
    else if (char === "}" || char === "]" || char === ")") depth -= 1;
    if ((index === masked.length || char === "\n" || char === ";") && depth <= 0) {
      const piece = text.slice(start, index);
      const head = maskSource(piece).trim();
      if (head && !head.startsWith("//")) statements.push({ text: piece.trim(), head });
      start = index + 1;
      depth = 0;
    }
  }
  return statements;
};

const blockBody = (text: string) => text.slice(text.indexOf("{") + 1, text.lastIndexOf("}"));

/** Process settings N-WAVE sets itself (its run limits, its error strategy), and those of named steps. */
const NOT_CARRIED_IN_PROCESS = /^(withName\s*:|errorStrategy\b|executor\b|queue\b|publishDir\b|ext\.)/;

/**
 * The part of a project's config N-WAVE's runs and export carry over, as text:
 * the plugins (with their pinned versions), nf-schema's `validation`, the
 * environment, the shell, and the process defaults and resources by label
 * (`withLabel:`). Not the named steps' settings: those are in the nodes, and
 * the pipeline's call paths don't exist once its steps are in one workflow.
 * Not what N-WAVE sets itself: the error strategy, the executor, where steps
 * publish. A run's own limits come after it, so they win.
 */
export const carriedConfig = (resolved: string): string => carriedConfigParts(resolved).text;

/**
 * The carried config, and what of it is left out because it calls a function
 * the config defines itself (`def check_max(…)`): runs don't read the
 * project's config, so the function isn't there.
 */
export const carriedConfigParts = (resolved: string): { text: string; leftOut: string[] } => {
  const functions = [...maskSource(resolved).matchAll(/(?:^|\n)\s*def\s+(?:\w+\s+)?(\w+)\s*\(/g)].map((match) => match[1]);
  const callsOwn = functions.length > 0 ? new RegExp(`\\b(${functions.join("|")})\\s*\\(`) : null;
  const usable = (text: string) => !callsOwn?.test(maskSource(text));
  const leftOut: string[] = [];
  const keep = (text: string, name: string) => {
    if (usable(text)) return true;
    leftOut.push(name);
    return false;
  };
  const out: string[] = [];
  for (const statement of statementsOf(resolved)) {
    const head = statement.head;
    const scope = head.match(/^([\w.]+)/)?.[1] ?? "";
    if (/^(plugins|env|validation)\s*\{/.test(head) || /^(process\.shell|nextflow\.enable\.configProcessNamesValidation|env\.\w+)\s*=/.test(head)) {
      if (keep(statement.text, scope)) out.push(statement.text);
    } else if (/^process\s*\{/.test(head)) {
      const kept: string[] = [];
      for (const inner of statementsOf(blockBody(statement.text))) {
        if (NOT_CARRIED_IN_PROCESS.test(inner.head)) continue;
        const selector = inner.head.match(/^(withLabel\s*:\s*['"]?[\w|.*-]+['"]?)\s*\{/)?.[1];
        if (!selector) {
          if (keep(inner.text, `process.${inner.head.match(/^[\w.]+/)?.[0] ?? ""}`)) kept.push(inner.text);
          continue;
        }
        const settings = statementsOf(blockBody(inner.text)).filter((setting) =>
          keep(setting.text, `${selector.replace(/\s+/g, "")} ${setting.head.match(/^[\w.]+/)?.[0] ?? ""}`),
        );
        if (settings.length > 0) kept.push(`${selector} {\n${settings.map((setting) => `        ${setting.text}`).join("\n")}\n    }`);
      }
      if (kept.length > 0) out.push(`process {\n${kept.map((inner) => `    ${inner}`).join("\n")}\n}`);
    }
  }
  return { text: out.join("\n\n"), leftOut };
};

/** The Nextflow version a project's manifest asks for at least (`nextflowVersion = '!>=25.04.0'`), or null. */
export const requiredNextflowVersion = (resolved: string): string | null => {
  for (const statement of statementsOf(resolved)) {
    const inBlock = /^manifest\s*\{/.test(statement.head)
      ? statementsOf(blockBody(statement.text)).find((inner) => /^nextflowVersion\s*=/.test(inner.head))?.text
      : /^manifest\.nextflowVersion\s*=/.test(statement.head)
        ? statement.text
        : undefined;
    const version = inBlock?.match(/>=\s*(\d+\.\d+\.\d+)/)?.[1];
    if (version) return version;
  }
  return null;
};

/** A value as a Parameters node holds it, or null: an expression that can't be worked out here. */
export type PlainValue = { type: "text" | "number" | "boolean"; value: string } | null;

/**
 * A config value worked out: a string, a number, true or false, or strings
 * and other parameters joined with `+` (`params.base + 'samplesheet.csv'`).
 * `lookup` gives another parameter's value as written.
 */
export const plainValue = (written: string, lookup: (name: string) => string | undefined, depth = 0): PlainValue => {
  const text = written.trim();
  if (depth > 8 || text === "" || text === "null") return null;
  if (/^(true|false)$/.test(text)) return { type: "boolean", value: text };
  if (/^-?\d+(\.\d+)?$/.test(text)) return { type: "number", value: text };
  const parts: string[] = [];
  for (const piece of text.split(/\s+\+\s+/)) {
    const single = piece.match(/^'((?:[^'\\]|\\.)*)'$/);
    const double = piece.match(/^"((?:[^"\\$]|\\.)*)"$/);
    const param = piece.match(/^params\.([A-Za-z_]\w*)$/);
    if (single) parts.push(single[1].replace(/\\(.)/g, "$1"));
    else if (double) parts.push(double[1].replace(/\\(.)/g, "$1"));
    else if (param) {
      const other = lookup(param[1]);
      const value = other === undefined ? null : plainValue(other, lookup, depth + 1);
      if (!value) return null;
      parts.push(value.value);
    } else return null;
  }
  return { type: "text", value: parts.join("") };
};

/**
 * The parameters a profile sets: in its block of nextflow.config and in the
 * files it includes (`test { includeConfig 'conf/test.config' }`).
 */
export const profileParameters = (files: Record<string, string>, profile: string, path = "nextflow.config"): ConfigParameter[] => {
  const text = files[path];
  if (text === undefined) return [];
  const found = new Map<string, ConfigParameter>();
  for (const statement of statementsOf(text)) {
    if (!/^profiles\s*\{/.test(statement.head)) continue;
    for (const inner of statementsOf(blockBody(statement.text))) {
      if (!new RegExp(`^${profile.replace(/[-]/g, "\\-")}\\s*\\{`).test(inner.head)) continue;
      const body = blockBody(inner.text);
      const add = (entries: ConfigParameter[]) => {
        for (const entry of entries) found.set(entry.name, entry);
      };
      for (const line of statementsOf(body)) {
        const include = configIncludes(line.text, path, (candidate) => candidate in files)[0];
        if (include && !include.conditional) {
          for (const included of include.paths) add(configParameters(files[included], included));
        }
      }
      add(configParameters(body.replace(/^\s*includeConfig.*$/gm, ""), path));
    }
  }
  return [...found.values()];
};

/** A script with the project's carried config in front of N-WAVE's own (it comes first, so the nodes' settings win). */
export const withProjectConfig = (script: string, config: string | undefined): string =>
  config?.trim() ? `/* N-WAVE_NEXTFLOW_CONFIG\n// From the imported project's config\n${config.trim().replace(/\*\//g, "*\\/")}\n*/\n\n${script}` : script;

const versionParts = (version: string) => version.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
/** The later of two Nextflow versions (`25.10.4` after `25.04.4`). */
export const laterNextflowVersion = (left: string, right: string | undefined): string => {
  if (!right) return left;
  const [a, b] = [versionParts(left), versionParts(right)];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) > (b[index] ?? 0) ? left : right;
  }
  return left;
};

/** What a carried config holds, to name it: its plugins, resource labels, environment variables, shell. */
export const carriedSummary = (carried: string): { plugins: string[]; labels: string[]; env: string[]; shell: boolean; defaults: string[] } => {
  const plugins: string[] = [];
  const labels: string[] = [];
  const env: string[] = [];
  const defaults: string[] = [];
  let shell = false;
  for (const statement of statementsOf(carried)) {
    if (/^plugins\s*\{/.test(statement.head)) {
      for (const match of statement.text.matchAll(/\bid\s*\(?\s*['"]([^'"]+)['"]/g)) plugins.push(match[1]);
    } else if (/^env\s*\{/.test(statement.head)) {
      for (const inner of statementsOf(blockBody(statement.text))) {
        const name = inner.head.match(/^(\w+)\s*=/)?.[1];
        if (name) env.push(name);
      }
    } else if (/^env\.\w+/.test(statement.head)) env.push(statement.head.match(/^env\.(\w+)/)?.[1] ?? "");
    else if (/^process\.shell\b/.test(statement.head)) shell = true;
    else if (/^process\s*\{/.test(statement.head)) {
      for (const inner of statementsOf(blockBody(statement.text))) {
        const label = inner.head.match(/^withLabel\s*:\s*['"]?([\w|.*-]+)/)?.[1];
        if (label) labels.push(label);
        else if (/^shell\s*=/.test(inner.head)) shell = true;
        else {
          const name = inner.head.match(/^([\w.]+)\s*=/)?.[1];
          if (name) defaults.push(name);
        }
      }
    }
  }
  return { plugins, labels: [...new Set(labels)], env: [...new Set(env)], shell, defaults: [...new Set(defaults)] };
};
