import type { Edge } from "@xyflow/react";
import type { NodeData } from "../../components/nodes/BaseNode";
import { groovyStringWithParams } from "../params";
import { buildMixedChannelExpression } from "../../generators/core/mixChannels";
import type { ItemShape } from "../nodeGeneration";

// Turns the input layout of an nf-core module (one group per process
// argument, see scripts/nfcoreModuleParser.mjs) into the channel expressions
// passed to the module call.

/** How a path field's upstream channel is fed to the module. */
export type NfCoreChannelMode = "each" | "first" | "collect";

export type NfCoreInputItem =
  | { kind: "meta"; name: string }
  | { kind: "path"; name: string; mode: NfCoreChannelMode; stageAs?: string }
  | { kind: "val"; name: string };

export interface NfCoreModuleInputGroup {
  argumentIndex: number;
  handle: string;
  tuple: boolean;
  metaName: string | null;
  /** Path field names (the node's input ports). */
  fields: string[];
  /** Full layout of the argument; missing in catalogs before schema 2. */
  items?: NfCoreInputItem[];
}

export type NfCoreValueType =
  | "boolean"
  | "integer"
  | "float"
  | "string"
  | "expression";

/** A `val` input, shown as a node setting. */
export interface NfCoreValueInput {
  name: string;
  type: NfCoreValueType;
  description?: string;
  defaultValue: string | number | boolean;
}

export interface NfCoreInputChannel {
  /** Expression passed as the module argument. */
  name: string;
  /** Statement defining `name`, emitted before the call. */
  definition?: string;
}

interface BuildContext {
  groups: NfCoreModuleInputGroup[];
  valueInputs: NfCoreValueInput[];
  data: NodeData;
  processName: string;
  incomingEdges: Edge[];
  resolveUpstream: (edge: Edge) => string | null;
  sanitizeVarName: (name: string) => string;
  uniqueChannelName?: (name: string) => string;
  /** What the items coming over a connection look like, when known. */
  shapeOf?: (edge: Edge) => ItemShape;
}

/** Groups from older catalogs only list path fields: treat them as per-item. */
export const getGroupItems = (
  group: NfCoreModuleInputGroup,
): NfCoreInputItem[] =>
  group.items ?? [
    ...(group.metaName
      ? [{ kind: "meta" as const, name: group.metaName }]
      : []),
    ...group.fields.map((name) => ({
      kind: "path" as const,
      name,
      mode: "each" as const,
    })),
  ];

// Upstream items are either files or `[meta, files...]` tuples (nf-core
// outputs). These Groovy snippets take them apart.

/** Groovy condition: `item` is a `[meta, files...]` tuple. */
const hasMeta = (item: string): string =>
  `${item} instanceof List && ${item}.size() > 1 && ${item}[0] instanceof Map`;

/** The closure's local variable for the meta map. */
const META_LOCAL = "meta_";

/**
 * A closure's local variable for a path field: `gtf_`. The `_` keeps it apart
 * from the workflow's own variables (a `gtf` there), which strict Nextflow
 * syntax doesn't let a closure declare again, and from Groovy's keywords.
 */
const localName = (name: string): string => `${name === "meta" ? "meta_files" : name}_`;

/** The Groovy literal for a value input, from the node's settings. */
export const valueLiteral = (
  input: NfCoreValueInput,
  data: NodeData,
): string => {
  const values = (data.nfcoreValues ?? {}) as Record<string, unknown>;
  const value = values[input.name] ?? input.defaultValue;
  // A setting can be a parameter of the workflow: `params.pseudo_aligner`.
  if (typeof value === "string" && /^params\.[A-Za-z_]\w*$/.test(value.trim())) return value.trim();
  // Code from an imported pipeline (`params.skip_qc || !params.fasta`, a
  // variable of the workflow): as written, whatever the input's type.
  const expressions = (data.nfcoreExpressions ?? []) as string[];
  if (typeof value === "string" && value.trim() && expressions.includes(input.name)) return value.trim();

  switch (input.type) {
    case "boolean":
      return value === true || value === "true" ? "true" : "false";
    case "integer":
    case "float": {
      const number = Number(value);
      return value !== "" && Number.isFinite(number) ? String(number) : "0";
    }
    case "string":
      // `true` or `3` from an imported call (a module whose meta.yml says
      // string): as written. Typed into the field, it is text.
      if (typeof value === "boolean" || typeof value === "number") return String(value);
      return groovyStringWithParams(String(value ?? ""));
    default:
      return String(value ?? "").trim() || "[]";
  }
};

/** Literal for an argument with nothing connected: `[]` or `[[:], [], ...]`. */
const emptyGroupLiteral = (
  items: NfCoreInputItem[],
  literalFor: (name: string) => string,
): string => {
  const parts = items.map((item) =>
    item.kind === "meta"
      ? "[:]"
      : item.kind === "path"
        ? "[]"
        : literalFor(item.name),
  );
  return parts.length === 1 ? parts[0] : `[${parts.join(", ")}]`;
};

/**
 * Build one channel expression per module argument, in declaration order.
 * Returns null while the primary input (the first argument with path
 * fields) has nothing connected, unless the node says the pipeline calls it
 * without (`nfcoreWithoutPrimary`, from an import); other unconnected inputs are passed as
 * empty placeholders, the way nf-core pipelines skip optional inputs.
 */
export const buildNfCoreGroupChannels = (
  context: BuildContext,
): NfCoreInputChannel[] | null => {
  const { data, incomingEdges, processName, resolveUpstream, sanitizeVarName, uniqueChannelName = (name: string) => name } =
    context;
  const valueInputs = new Map(
    context.valueInputs.map((input) => [input.name, input]),
  );
  const literalFor = (name: string): string => {
    const input = valueInputs.get(name);
    return input
      ? valueLiteral(input, data)
      : valueLiteral({ name, type: "expression", defaultValue: "[]" }, data);
  };

  const groups = context.groups
    .slice()
    .sort((left, right) => left.argumentIndex - right.argumentIndex);
  const primaryGroup = groups.find((group) =>
    getGroupItems(group).some((item) => item.kind === "path"),
  );
  const hasPathPorts = groups.some((group) =>
    getGroupItems(group).some((item) => item.kind === "path"),
  );
  const firstPort = groups
    .flatMap((group) => getGroupItems(group))
    .find((item) => item.kind === "path")?.name;

  // Every connection into the port, mixed (several only on inputs that
  // take many, such as MultiQC's reports).
  const upstreamFor = (port: string): string | null => {
    const upstream = incomingEdges
      .filter(
        (candidate) =>
          candidate.targetHandle === port ||
          (port === firstPort && !candidate.targetHandle),
      )
      .map(resolveUpstream)
      .filter((name): name is string => Boolean(name));
    return upstream.length > 0 ? buildMixedChannelExpression(upstream) : null;
  };

  // The shape of what arrives on a port: the same over every connection, else unknown.
  const shapeFor = (port: string): ItemShape => {
    const shapes = new Set(
      incomingEdges
        .filter((candidate) => candidate.targetHandle === port || (port === firstPort && !candidate.targetHandle))
        .map((edge) => context.shapeOf?.(edge) ?? "unknown"),
    );
    return shapes.size === 1 ? ([...shapes][0] as ItemShape) : "unknown";
  };

  const channels: NfCoreInputChannel[] = [];

  for (const group of groups) {
    const items = getGroupItems(group);
    const paths = items.flatMap((item) =>
      item.kind === "path" ? [{ item, upstream: upstreamFor(item.name) }] : [],
    );
    const connected = paths.filter(
      (path): path is { item: typeof path.item; upstream: string } =>
        path.upstream !== null,
    );

    // A value input connected to a channel (an imported `MACS3_CALLPEAK(ch_bam, ch_gsize)`): the channel.
    // So too a whole tuple of values (`tuple val(meta), val(name), val(accession)`) given as one channel.
    const firstValue = items.find((item) => item.kind !== "meta");
    const wholeTuple = paths.length === 0 && firstValue !== undefined && ((data.nfcoreWholeArguments ?? []) as string[]).includes(firstValue.name);
    const onlyValue = (items.length === 1 && items[0].kind === "val") || wholeTuple ? upstreamFor((firstValue ?? items[0]).name) : null;
    if (onlyValue) {
      channels.push({ name: onlyValue });
      continue;
    }
    if (connected.length === 0) {
      // Nothing to run on yet; unless the pipeline calls it so (an import).
      if (group === primaryGroup && hasPathPorts && !data.nfcoreWithoutPrimary) return null;
      // A whole tuple the pipeline passes as one expression (`FASTQDL(ch_sra_reads.fastqdl)`): as it is.
      const vals = items.filter((item) => item.kind !== "meta");
      const whole = ((data.nfcoreWholeArguments ?? []) as string[]).includes(vals[0]?.name ?? "");
      channels.push({ name: whole ? literalFor(vals[0].name) : emptyGroupLiteral(items, literalFor) });
      continue;
    }

    const channelName = uniqueChannelName(sanitizeVarName(
      `ch_${processName.toLowerCase()}_${group.handle}`,
    ));

    // One connection whose items are known: pass it on as a person would.
    const simple = connected.length === 1 && connected[0].item.mode !== "collect" ? connected[0] : null;
    if (simple) {
      const shape = shapeFor(simple.item.name);
      // As the imported pipeline passes it.
      if (shape === "asWritten" || shape === "asWrittenFirst") {
        channels.push({ name: `${simple.upstream}${shape === "asWrittenFirst" ? ".first()" : ""}` });
        continue;
      }
      const first = simple.item.mode === "first" ? ".first()" : "";
      const local = localName(simple.item.name);
      const metaAndFile =
        group.tuple && items.length === 2 && items[0].kind === "meta" && items[1] === simple.item;
      const fileOnly = !group.tuple && items.length === 1;
      // [meta, files] into `tuple val(meta), path(x)`, files into `path(x)`: as they are.
      if ((metaAndFile && shape === "meta") || (fileOnly && shape === "file")) {
        channels.push({ name: `${simple.upstream}${first}` });
        continue;
      }
      // [meta, files] into `path(x)`: just the files.
      if (fileOnly && shape === "meta") {
        channels.push({
          name: channelName,
          definition: `    ${channelName} = ${simple.upstream}.map { meta, ${local} -> ${local} }${first}\n`,
        });
        continue;
      }
      // Files into `tuple val(meta), path(x)`: a meta map named after each file.
      if (metaAndFile && shape === "file") {
        const singleEnd = group.metaName === "meta" && simple.item.mode === "each" ? ", single_end: true" : "";
        channels.push({
          name: channelName,
          definition: `    ${channelName} = ${simple.upstream}.map { ${local} -> [ [id: ${local}.simpleName${singleEnd}], ${local} ] }${first}\n`,
        });
        continue;
      }
    }

    // Feed each connected field according to its mode.
    const sources = connected.map(({ item, upstream }) => {
      if (item.mode === "first") return `${upstream}.first()`;
      if (item.mode === "collect") {
        // flatten(): per-sample outputs may be lists (paired-end reads).
        return `${upstream}.map { item -> ${hasMeta("item")} ? item[1..-1] : item }.flatten().collect()`;
      }
      return upstream;
    });

    if (!group.tuple && items.length === 1) {
      const expression =
        connected[0].item.mode === "collect"
          ? sources[0]
          : `${sources[0]}.map { item -> ${hasMeta("item")} ? (item.size() == 2 ? item[1] : item[1..-1]) : item }`;
      channels.push({
        name: channelName,
        definition: `    ${channelName} = ${expression}\n`,
      });
      continue;
    }

    const args = connected.map((_, index) => `in${index}`);
    const closureArgs = args.join(", ");
    // Wrap items so combine() keeps each upstream item whole.
    const combined =
      sources.length === 1
        ? sources[0]
        : sources
            .map((source) => `${source}.map { item -> [item] }`)
            .reduce(
              (current, source) => `${current}\n        .combine(${source})`,
            );

    // Per-sample files from different upstreams must belong to one sample.
    const perSample = connected.flatMap(({ item }, index) =>
      item.mode === "each" ? [args[index]] : [],
    );
    const filter =
      perSample.length > 1
        ? `\n        .filter { ${closureArgs} -> [${perSample.join(", ")}].findAll { item -> ${hasMeta("item")} }.collect { item -> item[0].id }.unique().size() <= 1 }`
        : "";

    const locals = connected.map(({ item }, index) => ({
      item,
      arg: args[index],
      local: localName(item.name),
    }));
    const fileLines = locals.map(({ item, arg, local }) =>
      item.mode === "collect"
        ? `            def ${local} = ${arg}`
        : `            def ${local} = nwaveFilesOf(${arg})`,
    );
    const metaCandidates = locals
      .filter(({ item }) => item.mode !== "collect")
      .map(({ arg }) => `nwaveMetaOf(${arg})`);
    const first = locals[0];
    const builtMeta =
      first.item.mode === "collect"
        ? "[id: 'all_samples']"
        : `[id: (${first.local} instanceof List ? ${first.local}[0] : ${first.local}).simpleName.replaceAll(/[^A-Za-z0-9._-]/, '_')${
            group.metaName === "meta"
              ? `, single_end: !(${first.local} instanceof List && ${first.local}.size() > 1)`
              : ""
          }]`;

    const tupleValues = items.map((item) => {
      if (item.kind === "meta") return META_LOCAL;
      if (item.kind === "val") return literalFor(item.name);
      return locals.find((local) => local.item === item)?.local ?? "[]";
    });

    const lines = [
      `    ${channelName} = ${combined}${filter}`,
      `        .map { ${closureArgs} ->`,
      ...fileLines,
      group.metaName
        ? `            def ${META_LOCAL} = ${[...metaCandidates, builtMeta].join(" ?: ")}`
        : undefined,
      `            tuple(${tupleValues.join(", ")})`,
      // combine() of value channels emits once; keep the reference reusable.
      perSample.length === 0 && sources.length > 1
        ? "        }.first()\n"
        : "        }\n",
    ].filter((line): line is string => line !== undefined);

    channels.push({ name: channelName, definition: lines.join("\n") });
  }

  return channels;
};
