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
