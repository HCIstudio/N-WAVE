import { getProcessNameForNode } from "../../generators/core/generateNextflowScript";
import type { NodeData } from "../../components/nodes/BaseNode";
import { publishDirLines, resultsFolderFor } from "./publish";
import type { Edge, Node } from "@xyflow/react";
import { afterEach, describe, expect, it } from "vitest";
import { generateNextflowScript } from "../../generators";
import catalog from "./catalog.json";
import {
  registerDynamicNodeDefinitions,
  unregisterDynamicNodeDefinitions,
} from "../nodeDefinitions";
import {
  buildNfCoreSubworkflowManifest,
  createNodeDefinitionFromNfCoreSubworkflowManifest,
  isReferenceTake,
  metaTupleSize,
  type NfCoreSubworkflowCatalogEntry,
} from "./subworkflow";

const entry = (name: string) => {
  const found = (
    catalog as unknown as { subworkflows: NfCoreSubworkflowCatalogEntry[] }
  ).subworkflows.find((subworkflow) => subworkflow.name === name);
  if (!found) throw new Error(`No subworkflow ${name} in the catalog`);
  return found;
};

const definitionFor = (name: string) =>
  createNodeDefinitionFromNfCoreSubworkflowManifest(
    buildNfCoreSubworkflowManifest(entry(name)),
  );

describe("nf-core subworkflow manifests", () => {
  it("turns channel takes into inputs, value takes into settings and emits into outputs", () => {
    const manifest = buildNfCoreSubworkflowManifest(
      entry("quantify_pseudo_alignment"),
    );
    expect(manifest).toMatchObject({
      kind: "subworkflow",
      processName: "QUANTIFY_PSEUDO_ALIGNMENT",
      processType: "nfcore_subworkflow_quantify_pseudo_alignment",
      modulePath: "./subworkflows/nf-core/quantify_pseudo_alignment/main",
    });
    expect(manifest.inputs.map((input) => input.handle)).toEqual([
      "samplesheet",
      "reads",
      "index",
      "transcript_fasta",
      "gtf",
    ]);
    expect(manifest.outputs.map((output) => output.handle)).toContain(
      "counts_gene",
    );

    const definition =
      createNodeDefinitionFromNfCoreSubworkflowManifest(manifest);
    expect(definition.defaults?.nfcoreValues).toMatchObject({
      pseudo_aligner: "",
      skip_merge: false,
      index: "Channel.value([[:], []])",
    });
  });
});

describe("generating nf-core subworkflow calls", () => {
  const definition = definitionFor("bam_sort_stats_samtools");
  const node = (data = {}): Node => ({
    id: "sort",
    type: "process",
    position: { x: 0, y: 0 },
    data: { ...definition.defaults, ...data },
  });
  const publishBlock = (alias: string) =>
    [
      `withName: '${alias}:.*' {`,
      ...publishDirLines(resultsFolderFor(definition.defaults as NodeData, alias)),
      "}",
    ].join("\n");
  const generate = (subworkflow: Node, handles: string[]) =>
    definition.generateNextflow?.({
      node: subworkflow,
      processName: "nfcore_subworkflow_bam_sort_stats_samtools_sort",
      incomingEdges: handles.map((handle, index) => ({
        id: `e${index}`,
        source: `up${index}`,
        target: "sort",
        targetHandle: handle,
      })),
      upstreamChannelName: "",
      outputChannelName: null,
      channelNameMap: new Map([["sort.bam", "sort_bam"]]),
      outputDisplayCounter: 1,
      outputNamingPattern: "",
      workflowName: "wf",
      date: "",
      resolveChannelNameForEdge: (edge) => `${edge.source}_out`,
      buildMixedChannelExpression: (names) =>
        names.length === 1 ? names[0] : `${names[0]}.mix(${names[1]})`,
      sanitizeVarName: (name) => name.replace(/[^A-Za-z0-9_]/g, "_"),
    });

  it("includes the subworkflow under an alias and passes placeholders for unconnected inputs", () => {
    const result = generate(node(), ["ch_bam"]);
    const alias = "NFCORE_SUBWORKFLOW_BAM_SORT_STATS_SAMTOOLS_SORT";
    expect(result?.includeStatements).toEqual([
      `include { BAM_SORT_STATS_SAMTOOLS as ${alias} } from './subworkflows/nf-core/bam_sort_stats_samtools/main'`,
    ]);
    expect(result?.processInvocations[0]).toBe(
      [
        `    ${alias}(up0_out, Channel.value([[:], [], []]))`,
        `    sort_bam = ${alias}.out.bam`,
        `    nfcore_subworkflow_bam_sort_stats_samtools_sort_index = ${alias}.out.index`,
        `    nfcore_subworkflow_bam_sort_stats_samtools_sort_stats = ${alias}.out.stats`,
        `    nfcore_subworkflow_bam_sort_stats_samtools_sort_flagstat = ${alias}.out.flagstat`,
        `    nfcore_subworkflow_bam_sort_stats_samtools_sort_idxstats = ${alias}.out.idxstats`,
        "",
      ].join("\n"),
    );
    // Every process of the subworkflow saves to the node's results folder.
    expect(result?.nextflowConfigBlocks).toEqual([publishBlock(alias)]);
    expect(
      generate(node({ nfcorePublish: false }), ["ch_bam"])?.nextflowConfigBlocks,
    ).toBeUndefined();
  });

  it("mixes several connections, uses edited placeholders and adds process config", () => {
    const result = generate(
      node({
        nfcoreValues: { ch_fasta_fai: "ch_reference.first()" },
        nfcoreProcessConfig:
          "withName: '.*:SAMTOOLS_SORT' {\n    ext.prefix = { \"${meta.id}.sorted\" }\n}",
      }),
      ["ch_bam", "ch_bam"],
    );
    expect(result?.processInvocations[0]).toContain(
      "(up0_out.mix(up1_out), ch_reference.first())",
    );
    expect(result?.nextflowConfigBlocks).toEqual([
      publishBlock("NFCORE_SUBWORKFLOW_BAM_SORT_STATS_SAMTOOLS_SORT"),
      "withName: '.*:SAMTOOLS_SORT' {\n    ext.prefix = { \"${meta.id}.sorted\" }\n}",
    ]);
  });

  it("waits for a connection", () => {
    expect(generate(node(), [])).toBeNull();
  });

  it("runs on its own when it takes values only", () => {
    const validation = definitionFor("utils_nfvalidation_plugin");
    const result = validation.generateNextflow?.({
      node: { id: "validate", type: "process", position: { x: 0, y: 0 }, data: { ...validation.defaults } },
      processName: "validate",
      incomingEdges: [],
      upstreamChannelName: "",
      outputChannelName: null,
      channelNameMap: new Map(),
      outputDisplayCounter: 1,
      outputNamingPattern: "",
      workflowName: "wf",
      date: "",
      resolveChannelNameForEdge: () => null,
      buildMixedChannelExpression: (names) => names[0],
      sanitizeVarName: (name) => name,
    });
    expect(result?.processInvocations[0].split("\n")[0]).toMatch(/^ {4}VALIDATE\(false, '', '', '', false, ''\)$/);
  });

  it("passes value settings as Groovy literals", () => {
    const quantify = definitionFor("quantify_pseudo_alignment");
    const result = quantify.generateNextflow?.({
      node: {
        id: "quant",
        type: "process",
        position: { x: 0, y: 0 },
        data: {
          ...quantify.defaults,
          nfcoreValues: {
            ...quantify.defaults?.nfcoreValues,
            gtf_id_attribute: "gene_id",
            pseudo_aligner: "${params.aligner}",
            kallisto_quant_fraglen: 200,
            skip_merge: true,
          },
        },
      },
      processName: "quant",
      incomingEdges: [
        { id: "e", source: "reads", target: "quant", targetHandle: "reads" },
      ],
      upstreamChannelName: "",
      outputChannelName: null,
      channelNameMap: new Map(),
      outputDisplayCounter: 1,
      outputNamingPattern: "",
      workflowName: "wf",
      date: "",
      resolveChannelNameForEdge: () => "ch_reads",
      buildMixedChannelExpression: (names) => names[0],
      sanitizeVarName: (name) => name,
    });
    expect(result?.processInvocations[0].split("\n")[0]).toBe(
      "    QUANT(Channel.value([[:], []]), ch_reads, Channel.value([[:], []]), Channel.value([]), Channel.value([]), 'gene_id', '', \"${params.aligner}\", 200, 0, true)",
    );
  });
});

describe("subworkflow nodes in a workflow", () => {
  const definition = definitionFor("bam_stats_samtools");
  const quantify = definitionFor("quantify_pseudo_alignment");
  afterEach(() =>
    unregisterDynamicNodeDefinitions([definition.id, quantify.id]),
  );

  it("doesn't take string settings for channels when ordering the calls", () => {
    registerDynamicNodeDefinitions([quantify]);
    const nodes: Node[] = [
      {
        id: "reads",
        type: "fileInput",
        position: { x: 0, y: 0 },
        data: { files: [{ name: "a.fastq", content: "" }] },
      },
      {
        id: "quant",
        type: "process",
        position: { x: 0, y: 0 },
        data: {
          ...quantify.defaults,
          nfcoreValues: {
            ...quantify.defaults?.nfcoreValues,
            gtf_id_attribute: "gene_id",
            pseudo_aligner: "salmon",
          },
        },
      },
    ];
    const script = generateNextflowScript(
      nodes,
      [
        {
          id: "e",
          source: "reads",
          sourceHandle: "out",
          target: "quant",
          targetHandle: "reads",
        },
      ],
      "wf",
      "results",
      "{workflow_name}",
    );
    expect(script).toContain("'gene_id', '', 'salmon', 0, 0, false)");
  });

  it("generates the include, the call and the downstream channels", () => {
    registerDynamicNodeDefinitions([definition]);
    const nodes: Node[] = [
      {
        id: "bams",
        type: "fileInput",
        position: { x: 0, y: 0 },
        data: { files: [{ name: "a.bam", content: "" }] },
      },
      {
        id: "stats",
        type: "process",
        position: { x: 0, y: 0 },
        data: { ...definition.defaults },
      },
      {
        id: "show",
        type: "outputDisplay",
        position: { x: 0, y: 0 },
        data: {},
      },
    ];
    const edges: Edge[] = [
      {
        id: "e1",
        source: "bams",
        sourceHandle: "out",
        target: "stats",
        targetHandle: "ch_bam_bai",
      },
      {
        id: "e2",
        source: "stats",
        sourceHandle: "flagstat",
        target: "show",
        targetHandle: "in",
      },
    ];
    const script = generateNextflowScript(
      nodes,
      edges,
      "wf",
      "results",
      "{workflow_name}",
    );
    // Named after its label; the include says which subworkflow that is.
    const name = getProcessNameForNode(nodes[1], nodes);
    expect(script).toContain(
      `include { BAM_STATS_SAMTOOLS${name === "BAM_STATS_SAMTOOLS" ? "" : ` as ${name}`} } from './subworkflows/nf-core/bam_stats_samtools/main'`,
    );
    const workflow = script.slice(script.indexOf("workflow {"));
    const call = workflow.indexOf(`${name}(`);
    const consumer = workflow.indexOf(`${name}.out.flagstat`);
    expect(call).toBeGreaterThan(-1);
    expect(consumer).toBeGreaterThan(call);
  });
});

describe("subworkflow takes", () => {
  it("know the size of their meta tuples from the placeholder", () => {
    expect(metaTupleSize("Channel.value([[:], [], []])")).toBe(3);
    expect(metaTupleSize("Channel.value([[:], []])")).toBe(2);
    // Not led by a meta map: left alone.
    expect(metaTupleSize("Channel.value([[], [:], []])")).toBeNull();
    expect(metaTupleSize("Channel.empty()")).toBeNull();
  });

  it("treat later reference takes as references, not the samples", () => {
    const takes = entry("quantify_pseudo_alignment").takes;
    const named = (name: string) => takes.find((take) => take.name === name);
    const reference = (name: string) => {
      const take = named(name);
      if (!take) throw new Error(`no take ${name}`);
      return isReferenceTake(take, takes);
    };
    expect(reference("samplesheet")).toBe(false);
    expect(reference("reads")).toBe(false);
    expect(["index", "transcript_fasta", "gtf"].map(reference)).toEqual([true, true, true]);
  });

  it("are fed so every sample reaches the subworkflow", () => {
    // fastp's reads take is [meta, reads, adapter_fasta]; a Samplesheet
    // gives [meta, reads]. The index from bwa/index is one item for all.
    const trim = createNodeDefinitionFromNfCoreSubworkflowManifest(
      buildNfCoreSubworkflowManifest(entry("fastq_trim_fastp_fastqc")),
    );
    const align = createNodeDefinitionFromNfCoreSubworkflowManifest(
      buildNfCoreSubworkflowManifest(entry("fastq_align_bwa")),
    );
    const context = (handles: string[]) => ({
      processName: "sub",
      incomingEdges: handles.map((handle) => ({ id: handle, source: handle, target: "x", targetHandle: handle })),
      channelNameMap: new Map<string, string>(),
      resolveChannelNameForEdge: (edge: Edge) => `up_${edge.targetHandle}`,
      buildMixedChannelExpression: (names: string[]) => names.join(".mix(") + ")".repeat(names.length - 1),
      sanitizeVarName: (name: string) => name,
    });
    const trimmed = trim.generateNextflow?.({
      node: { id: "t", position: { x: 0, y: 0 }, data: { ...trim.defaults } },
      ...context(["ch_reads"]),
    } as never);
    expect(trimmed?.processInvocations?.join("")).toContain(
      "up_ch_reads.map { item -> item instanceof List && item.size() < 3 ? item.collect { element -> element } + ([[]] * (3 - item.size())) : item }",
    );
    const aligned = align.generateNextflow?.({
      node: { id: "a", position: { x: 0, y: 0 }, data: { ...align.defaults } },
      ...context(["ch_reads", "ch_index"]),
    } as never);
    const call = aligned?.processInvocations?.join("") ?? "";
    expect(call).toContain("up_ch_index.first()");
    expect(call).not.toContain("up_ch_reads.first()");
  });
});
