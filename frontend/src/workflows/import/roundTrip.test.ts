import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { NodeData } from "../../components/nodes/BaseNode";
import { buildLintFixtures } from "../../../scripts/lint/fixtures";
import { conditionalEdge } from "../../canvas/canvasViews";
import { generateNextflowScript } from "../../generators/core/generateNextflowScript";
import { findExtraConnections } from "../../registry/portArity";
import { registerDynamicNodeDefinitions } from "../../registry/nodeDefinitions";
import catalog from "../../registry/nfcore/catalog.json";
import { importNextflowScript, type NfCoreCatalogForImport } from "./importScript";
import {
  buildProjectFiles,
  extractNextflowConfig,
  getReferencedNfCoreModules,
  getReferencedNfCoreSubworkflows,
} from "../../export/exportProject";

/** Stand-ins for the nf-core files a project brings along (import reads nf-core steps from the catalog). */
const nfCoreFilesFor = (script: string) => {
  const body = extractNextflowConfig(script).script;
  return {
    moduleFiles: Object.fromEntries(getReferencedNfCoreModules(body).map((module) => [module, { "main.nf": "// nf-core module" }])),
    subworkflowFiles: Object.fromEntries(getReferencedNfCoreSubworkflows(body).map((name) => [name, { "main.nf": "// nf-core subworkflow" }])),
  };
};

// Export → import → export gives the same script and the same canvas, for
// every built-in example and every node combination the lint fixtures cover.

const generate = (nodes: Node<NodeData>[], edges: Edge[], name: string) =>
  generateNextflowScript(nodes, edges, name, "results", "{workflow_name}");

/**
 * What a canvas is, without ids: each node's type, label and place, and its
 * connections. A channel operator's ports are named after the channels its
 * code reads and writes once imported, so `loose` compares those by node.
 */
const shapeOf = (nodes: Node<NodeData>[], edges: Edge[], loose = false) => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const end = (id: string, handle: string | null | undefined) => {
    const node = byId.get(id);
    const port = loose && node?.type === "channelOperator" ? "*" : node?.type === "fileInput" ? "out" : handle;
    return `${node?.data.label}.${port}`;
  };
  return {
    nodes: nodes
      .map((node) => `${node.type} "${node.data.label}" @${Math.round(node.position.x)},${Math.round(node.position.y)}`)
      .sort(),
    edges: [...new Set(edges.map((edge) => `${end(edge.source, edge.sourceHandle)} -> ${end(edge.target, edge.targetHandle)}`))].sort(),
  };
};

describe("export, import, export", () => {
  for (const fixture of buildLintFixtures()) {
    it(`gives ${fixture.name} back as it was`, () => {
      const first = generate(fixture.nodes, fixture.edges, fixture.description);
      const imported = importNextflowScript(first, { catalog: catalog as unknown as NfCoreCatalogForImport });
      registerDynamicNodeDefinitions(imported.definitions);
      const second = generate(imported.nodes, imported.edges, imported.name ?? fixture.description);
      expect(second).toBe(first);
      expect(shapeOf(imported.nodes, imported.edges, true)).toEqual(shapeOf(fixture.nodes, fixture.edges, true));

      // From then on nothing changes at all, ports included.
      const again = importNextflowScript(second, { catalog: catalog as unknown as NfCoreCatalogForImport });
      expect(shapeOf(again.nodes, again.edges)).toEqual(shapeOf(imported.nodes, imported.edges));
      expect(again.nodes.map((node) => node.data)).toEqual(imported.nodes.map((node) => node.data));
      // Two imports of the largest fixtures take over 5 s on a busy machine.
    }, 20_000);
  }
});

describe("export project, import project, export", () => {
  // Every file as text, the way a project folder or zip comes back.
  const asText = (files: Record<string, string | Uint8Array>) =>
    Object.fromEntries(Object.entries(files).map(([path, content]) => [path, typeof content === "string" ? content : new TextDecoder().decode(content)]));

  for (const fixture of buildLintFixtures()) {
    it(`gives ${fixture.name} back from its project files`, () => {
      const first = generate(fixture.nodes, fixture.edges, fixture.description);
      const files = asText(buildProjectFiles({ workflowName: fixture.description, script: first, inputFiles: [], ...nfCoreFilesFor(first) }));
      const imported = importNextflowScript(files["main.nf"], {
        catalog: catalog as unknown as NfCoreCatalogForImport,
        files,
        path: "main.nf",
        config: files["nextflow.config"],
      });
      registerDynamicNodeDefinitions(imported.definitions);
      expect(imported.warnings).toEqual([]);
      const second = generate(imported.nodes, imported.edges, imported.name ?? fixture.description);
      expect(second).toBe(first);
      // The largest fixtures take over 5 s on a busy machine.
    }, 20_000);
  }
});

describe("export of a step's true, false and number arguments", () => {
  // A process of the script itself (as a pipeline's own modules are read):
  // its `val` inputs get their settings from the call.
  const script = [
    "process FASTP {",
    "    input:",
    "    val reads",
    "    val discard",
    "    val save",
    "    val threads",
    "    val ratio",
    "    val label",
    "    output:",
    "    val reads, emit: out",
    "    script:",
    '    "echo"',
    "}",
    "workflow {",
    "    FASTP(1, false, true, 4, 0.5, 'qc')",
    "}",
  ].join("\n");

  it("writes them as written, not as text ('false' is true in Groovy)", () => {
    const imported = importNextflowScript(script);
    registerDynamicNodeDefinitions(imported.definitions);
    const exported = generate(imported.nodes, imported.edges, "wf");
    expect(exported).toMatch(/FASTP\([^)]*, false, true, 4, 0\.5, 'qc'\)/);
  });
});

describe("export of an nf-core step's text that reads a variable", () => {
  const script = [
    "include { BBMAP_BBSPLIT } from './modules/nf-core/bbmap/bbsplit/main'",
    "workflow {",
    "    def mode = params.mode",
    "    reads = channel.of([[id: 'a'], file('a.fq')])",
    '    BBMAP_BBSPLIT(reads, [], [], [[], []], "${mode}")',
    "}",
  ].join("\n");

  it("writes the GString as written, not as the text '${mode}'", () => {
    const imported = importNextflowScript(script, { catalog: catalog as unknown as NfCoreCatalogForImport });
    registerDynamicNodeDefinitions(imported.definitions);
    const exported = generate(imported.nodes, imported.edges, "wf");
    expect(exported).toMatch(/BBMAP_BBSPLIT\([^\n]*, "\$\{mode\}"\)/);
  });
});

describe("export of an imported if block", () => {
  it("writes a channel read inside the block before the block, wherever its step was moved", () => {
    const script = [
      "process QC {", "    input:", "    path reads", "    output:", "    path 'v.yml', emit: versions", "    script:", '    "touch v.yml"', "}",
      "process REPORT {", "    input:", "    path files", "    output:", "    path 'r.html'", "    script:", '    "touch r.html"', "}",
      "workflow {",
      "    QC(channel.fromPath('*.fq'))",
      "    QC.out.versions.collectFile(name: 'all.yml').set { ch_collated }",
      "    if (!params.skip_report) {",
      "        REPORT(ch_collated)",
      "    }",
      "}",
    ].join("\n");
    const { nodes, edges } = importNextflowScript(script);
    // Moved to the right of the if block: the canvas's order alone would write it after.
    const moved = nodes.map((node) => (node.data.label === "ch_collated" ? { ...node, position: { x: 5000, y: 0 } } : node));
    const exported = generateNextflowScript(moved, edges, "wf", "results");
    expect(exported.indexOf("set { ch_collated }")).toBeGreaterThan(-1);
    expect(exported.indexOf("set { ch_collated }")).toBeLessThan(exported.indexOf("if (!params.skip_report)"));
  });
});

describe("export of a channel an if sets again", () => {
  // Set from a step's output in an arm, then changed in an inner if: the
  // inner if is channel code that reads the channel as it was.
  const step = (name: string, output: boolean) =>
    [`process ${name} {`, "    input:", "    val x", ...(output ? ["    output:", "    val x, emit: reads"] : []), "    script:", '    "echo"', "}"];
  const script = [
    ...step("FETCH", true),
    ...step("PUBLISH", false),
    "workflow {",
    "    ch_meta = channel.empty()",
    "    if (!params.skip) {",
    "        FETCH(1)",
    "        ch_meta = FETCH.out.reads",
    "        if (params.names) {",
    "            ch_meta = ch_meta.map { meta -> [meta, 1] }",
    "        }",
    "    }",
    "    PUBLISH(ch_meta)",
    "}",
  ].join("\n");

  it("sets the channel before the inner if, so it is set when the if doesn't run", () => {
    const imported = importNextflowScript(script);
    registerDynamicNodeDefinitions(imported.definitions);
    const exported = generate(imported.nodes, imported.edges, "wf");
    const code = exported.slice(exported.indexOf("if (params.names)") - 200, exported.indexOf("if (params.names)") + 200);
    const set = code.match(/(\w+) = FETCH\.out\.reads\n\s*if \(params\.names\) \{\n\s*(\w+) = (\w+)\.map/);
    expect(set, code).not.toBeNull();
    expect(set?.[2]).toBe(set?.[1]);
    expect(set?.[3]).toBe(set?.[1]);
  });
});

describe("export of a step's output that leaves its if and is used in another", () => {
  const step = (name: string, output: boolean) =>
    [`process ${name} {`, "    input:", "    val x", ...(output ? ["    output:", "    val x, emit: stats"] : []), "    script:", '    "echo"', "}"];
  const script = [
    ...step("MARKDUP", true),
    ...step("REPORT", false),
    ...step("QC", true),
    "workflow {",
    "    ch_files = channel.empty()",
    "    if (params.markdup) {",
    "        MARKDUP(1)",
    "    }",
    "    if (!params.skip_qc) {",
    "        QC(1)",
    "        ch_files = ch_files.mix(MARKDUP.out.stats, QC.out.stats)",
    "    }",
    "    REPORT(ch_files)",
    "}",
  ].join("\n");

  it("reads it by a name the script sets in the step's arm", () => {
    const imported = importNextflowScript(script);
    registerDynamicNodeDefinitions(imported.definitions);
    const exported = generate(imported.nodes, imported.edges, "wf");
    const workflow = exported.slice(exported.indexOf("workflow {"));
    const read = new Set([...workflow.matchAll(/(?<![.\w])([a-z_][a-z0-9_]*)(?![\w(])/g)].map((match) => match[1]));
    const set = new Set([...workflow.matchAll(/^\s*([a-z_]\w*)\s*=/gm)].map((match) => match[1]));
    const unset = [...read].filter((name) => /^(n_|ch_)/.test(name) && !set.has(name));
    expect(unset, workflow).toEqual([]);
  });
});

describe("a channel set in if blocks one after another", () => {
  const step = (name: string) => [`process ${name} {`, "    input:", "    path x", "    output:", "    path 'y', emit: bam", "    script:", '    "touch y"', "}"];
  const script = [
    ...step("ALIGN"),
    ...step("DEDUP"),
    ...step("FILTER"),
    ...step("STATS"),
    "workflow {",
    "    ALIGN(channel.fromPath(params.reads))",
    "    ch_bam = ALIGN.out.bam",
    "    if (params.dedup) {",
    "        DEDUP(ch_bam)",
    "        ch_bam = DEDUP.out.bam",
    "    }",
    "    if (params.filter) {",
    "        FILTER(ch_bam)",
    "        ch_bam = FILTER.out.bam",
    "    }",
    "    STATS(ch_bam)",
    "}",
  ].join("\n");

  it("reads each block's value only where no later block sets it again, without a note", () => {
    const imported = importNextflowScript(script);
    expect(imported.warnings).toEqual([]);
    const into = (target: string) => imported.edges.filter((edge) => edge.target === `n-${target}`);
    const fromAlign = into("stats").find((edge) => edge.source === "n-ch_bam");
    // ALIGN's value reaches STATS only when neither block runs.
    expect(fromAlign?.data).toMatchObject({ when: { arm: "else" }, whenAfter: [{ arm: "else" }] });
    expect(findExtraConnections(imported.nodes, imported.edges)).toEqual([]);
    expect(conditionalEdge(fromAlign as Edge, imported.nodes).data?.whenLabel).toBe("Only in the arms else (not params.dedup) and else (not params.filter)");
  });

  it("exports each block taking over from the one before", () => {
    const imported = importNextflowScript(script);
    registerDynamicNodeDefinitions(imported.definitions);
    const exported = generate(imported.nodes, imported.edges, "wf");
    const workflow = exported.slice(exported.indexOf("workflow {"), exported.indexOf("\n}", exported.indexOf("workflow {")));
    // The filter block's else keeps the dedup block's value; STATS reads the filter block's.
    const filter = workflow.slice(workflow.indexOf("if (params.filter)"));
    const kept = filter.match(/} else {\s*(\w+) = (\w+)/);
    expect(kept, workflow).not.toBeNull();
    expect(workflow).toContain(`STATS(${kept?.[1]})`);
    expect(workflow.slice(0, workflow.indexOf("if (params.filter)"))).toMatch(new RegExp(`\\b${kept?.[2]} = DEDUP\\.out\\.bam`));
  });
});

describe("export of an nf-core step called without its reads", () => {
  // nf-core/rnaseq builds the BBSplit index with empty reads: `[[:], []]`.
  const script = [
    "include { BBMAP_BBSPLIT } from './modules/nf-core/bbmap/bbsplit/main'",
    "process USE {", "    input:", "    path index", "    script:", '    "echo"', "}",
    "workflow {",
    "    ch_fasta = channel.fromPath(params.fasta)",
    "    ch_list = channel.fromPath(params.list).collect { item -> [ item ] }",
    "    BBMAP_BBSPLIT([ [:], [] ], [], ch_fasta, ch_list, true)",
    "    USE(BBMAP_BBSPLIT.out.index)",
    "}",
  ].join("\n");

  it("still calls it, with the empty reads", () => {
    const imported = importNextflowScript(script, { catalog: catalog as unknown as NfCoreCatalogForImport });
    registerDynamicNodeDefinitions(imported.definitions);
    const exported = generate(imported.nodes, imported.edges, "wf");
    expect(exported).toMatch(/BBMAP_BBSPLIT\(\[\[:\], \[\]\], /);
    expect(exported).toContain("BBMAP_BBSPLIT.out.index");
    expect(exported).not.toMatch(/\bn_bbmap_bbsplit/);
  });
});
