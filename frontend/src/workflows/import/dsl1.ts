// DSL1 pipelines (Nextflow before 22.12): processes pass channels by name,
// `path fasta from ch_fasta` and `path "*.fai" into ch_index, ch_index_2`, and
// there is no workflow block. The import connects their steps by those names:
// a step that writes a channel `into` it, to each step that reads it `from` it.

import { maskSource } from "./nextflowSource";

/** A pipeline written in DSL1: `nextflow.enable.dsl = 1`, or processes with `from`/`into` channels. */
export const isDsl1 = (scripts: string[]): boolean =>
  scripts.some((text) => {
    const masked = maskSource(text);
    return /\bnextflow\s*\.\s*enable\s*\.\s*dsl\s*=\s*1\b/.test(masked) || declarations(masked, "input").some((line) => /\sfrom\s/.test(line)) || declarations(masked, "output").some((line) => /\sinto\s/.test(line));
  });

const LABELS = /^\s*(input|output|script|shell|exec|when|stub)\s*:/gm;
const QUALIFIER = /^\s*(val|path|file|tuple|set|env|stdin|stdout|each)\b/;

/** The declaration lines of a process's `input:` or `output:` section (masked text). */
const declarations = (masked: string, section: "input" | "output"): string[] => {
  const labels = [...masked.matchAll(LABELS)];
  const at = labels.findIndex((label) => label[1] === section);
  if (at === -1) return [];
  const start = (labels[at].index ?? 0) + labels[at][0].length;
  const end = labels[at + 1]?.index ?? masked.length;
  return masked
    .slice(start, end)
    .split("\n")
    .filter((line) => QUALIFIER.test(line));
};

const identifiers = (text: string): string[] => text.match(/(?<![.\w$])[A-Za-z_]\w*/g) ?? [];

export interface Dsl1Ports {
  /** The channels each input port reads (`from ch_a.mix(ch_b)`: both), and its code. */
  reads: Array<{ port: string; channels: string[]; expression: string }>;
  /** The channels each output port writes (`into ch_a, ch_b`). */
  writes: Array<{ port: string; channels: string[] }>;
}

/**
 * A DSL1 process's channels, by its ports: an input declaration's ports are the
 * port names it names (`file(r1), file(r2)`), an output's port is the one in
 * its place (outputs are named `out`, `out_1`, … in order).
 */
export const dsl1Ports = (processText: string, inputs: string[], outputs: string[]): Dsl1Ports => {
  const masked = maskSource(processText);
  const reads: Dsl1Ports["reads"] = [];
  declarations(masked, "input").forEach((line, index) => {
    const split = line.search(/\sfrom\s/);
    if (split === -1) return;
    const named = new Set(identifiers(line.slice(0, split)));
    const expression = line.slice(split + 5).trim();
    const channels = [...new Set(identifiers(expression))];
    const ports = inputs.filter((input) => named.has(input));
    // A declaration that names no port (`file ('fastqc/*')`) has the port named after its place.
    if (ports.length === 0 && inputs.includes(`input_${index + 1}`)) ports.push(`input_${index + 1}`);
    for (const port of ports) reads.push({ port, channels, expression });
  });
  const writes: Dsl1Ports["writes"] = [];
  const outputLines = declarations(masked, "output");
  if (outputLines.length === outputs.length) {
    outputLines.forEach((line, index) => {
      const split = line.search(/\sinto\s/);
      if (split === -1) return;
      // `into ch_a, ch_b` (an `optional true` or `emit:` after it isn't a channel).
      const channels = identifiers(line.slice(split + 5).replace(/\b(optional|emit|topic)\b.*$/, ""));
      writes.push({ port: outputs[index], channels });
    });
  }
  return { reads, writes };
};

/** The script's statements outside its processes' declarations: chained lines (`.mix(…)`) and open brackets joined. */
const statements = (masked: string): string[] => {
  const result: string[] = [];
  let current = "";
  let depth = 0;
  for (const line of masked.split("\n")) {
    if (current && depth <= 0 && !/^\s*\./.test(line)) {
      result.push(current);
      current = "";
    }
    current = current ? `${current}\n${line}` : line;
    for (const char of line) {
      if (char === "(" || char === "{" || char === "[") depth += 1;
      else if (char === ")" || char === "}" || char === "]") depth -= 1;
    }
    if (depth < 0) depth = 0;
  }
  if (current) result.push(current);
  return result;
};

/**
 * Channels the scripts make from other channels outside processes, by name:
 * `ch_a.mix(ch_b).into { ch_c; ch_d }`, `ch_a.set { ch_c }`, `ch_c = ch_a.map { … }`.
 * Each made channel, with the channels it is made of.
 */
export const dsl1Aliases = (scripts: string[]): Map<string, Set<string>> => {
  const made = new Map<string, Set<string>>();
  const read = (statement: string): void => {
    // A process's channels are its declarations (dsl1Ports).
    if (/^\s*process\b/.test(statement)) return;
    // A block (`if (…) { … } else { … }`, a function): the statements in it, each on its own.
    if (/^\s*(if|else|def\s+\w+\s*\()/.test(statement)) {
      const open = statement.indexOf("{");
      const close = statement.lastIndexOf("}");
      if (open !== -1 && close > open) for (const inner of statements(statement.slice(open + 1, close))) read(inner);
      return;
    }
    const into = [...statement.matchAll(/\.\s*(?:into|set|tap)\s*(?:\{([^{}]*)\}|\(([^()]*)\))/g)];
    const assigned = statement.match(/^\s*(?:def\s+)?([A-Za-z_]\w*)\s*=(?!=)/);
    const targets = [...into.flatMap((match) => identifiers(match[1] ?? match[2] ?? "")), ...(assigned ? [assigned[1]] : [])];
    if (targets.length === 0) return;
    const rest = into.reduce((text, match) => text.replace(match[0], " "), assigned ? statement.slice(assigned[0].length) : statement);
    const sources = new Set(identifiers(rest));
    for (const target of targets) made.set(target, new Set([...(made.get(target) ?? []), ...[...sources].filter((source) => source !== target)]));
  };
  for (const text of scripts) for (const statement of statements(maskSource(text))) read(statement);
  return made;
};

export interface Dsl1Connection {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  /** The channel the step reads it through (or the code, reading several): what several steps write into it is one connection. */
  channel: string;
}

/** The connections between DSL1 steps: each channel from the step that writes it to those that read it. */
export const dsl1Connections = (
  steps: Array<{ id: string; ports: Dsl1Ports }>,
  aliases: Map<string, Set<string>> = new Map(),
): Dsl1Connection[] => {
  const written = new Map<string, Array<{ id: string; port: string }>>();
  for (const step of steps) {
    for (const write of step.ports.writes) {
      for (const channel of write.channels) written.set(channel, [...(written.get(channel) ?? []), { id: step.id, port: write.port }]);
    }
  }
  // A channel made from others outside processes is written by the steps that write those.
  const writersCache = new Map<string, Array<{ id: string; port: string }>>();
  const writersOf = (channel: string, seen: Set<string> = new Set()): Array<{ id: string; port: string }> => {
    const known = writersCache.get(channel);
    if (known) return known;
    if (seen.has(channel)) return [];
    seen.add(channel);
    const found = [...(written.get(channel) ?? []), ...[...(aliases.get(channel) ?? [])].flatMap((source) => writersOf(source, seen))];
    writersCache.set(channel, found);
    return found;
  };
  const writers = { get: (channel: string) => writersOf(channel) };
  const seen = new Set<string>();
  const connections: Dsl1Connection[] = [];
  for (const step of steps) {
    for (const read of step.ports.reads) {
      for (const channel of read.channels) {
        for (const writer of writers.get(channel) ?? []) {
          const key = `${writer.id}.${writer.port}>${step.id}.${read.port}`;
          if (writer.id === step.id || seen.has(key)) continue;
          seen.add(key);
          connections.push({ source: writer.id, sourceHandle: writer.port, target: step.id, targetHandle: read.port, channel: read.channels.length === 1 ? channel : read.expression });
        }
      }
    }
  }
  return connections;
};
