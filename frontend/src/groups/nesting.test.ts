import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { groupFrames } from "../canvas/canvasViews";
import type { NodeData } from "../components/nodes/BaseNode";
import { demoWorkflowSeed } from "../demo/demoWorkflow";
import { generateNextflowScript } from "../generators/core/generateNextflowScript";
import { parseLayoutComment } from "../generators/core/layoutComment";
import { importNextflowScript } from "../workflows/import/importScript";
import { foldedGroups, foldedView, foldShowing, withFolded } from "./folding";
import { drawnGroupsOf, groupParentsOf, renamedGroup, withGroup, withGroupPath, withoutGroup } from "./groups";
import { inlineGroups } from "./inlineGroups";
import { nestingOf } from "./nesting";

// Demo 1: a File Input read by two filters, one of them followed by Map; Merge, Display Output.
// Here the Barry filter and Map are INNER, and INNER and the Bee filter are OUTER.
const nested = () => {
  const nodes = structuredClone(demoWorkflowSeed.nodes) as Node<NodeData>[];
  const edges = structuredClone(demoWorkflowSeed.edges) as Edge[];
  const paths: Record<string, string[]> = {
    "demo-filter-barry": ["OUTER", "INNER"],
    "demo-map-uppercase": ["OUTER", "INNER"],
    "demo-filter-bee": ["OUTER"],
  };
  return {
    nodes: nodes.map((node) => (paths[node.id] ? { ...node, data: withGroupPath(node.data as Record<string, unknown>, paths[node.id]) as NodeData } : node)),
    edges,
  };
};
const generate = (nodes: Node<NodeData>[], edges: Edge[]) => generateNextflowScript(nodes, edges, "Demo", "results");
const block = (script: string, name: string) => {
  const start = script.indexOf(`workflow ${name} {`);
  return start < 0 ? "" : script.slice(start, script.indexOf("\n}\n", start) + 2);
};

describe("groups in groups", () => {
  it("say the groups around them, outermost first", () => {
    const { nodes } = nested();
    const nesting = nestingOf(nodes);
    expect(nesting.paths.get("demo-map-uppercase")).toEqual(["OUTER", "INNER"]);
    expect(nesting.paths.get("demo-filter-bee")).toEqual(["OUTER"]);
    expect(nesting.paths.get("demo-merge") ?? []).toEqual([]);
    expect(groupParentsOf(nodes)).toEqual(new Map([["OUTER", []], ["INNER", ["OUTER"]]]));
  });

  it("are written as a workflow the outer one calls", () => {
    const { nodes, edges } = nested();
    const script = generate(nodes, edges);
    const inner = block(script, "INNER");
    const outer = block(script, "OUTER");
    expect(inner).toMatch(/\n {4}FILTER\(ch_files\)\n {4}MAP\(FILTER\.out\)\n/);
    expect(outer).toMatch(/\n {4}INNER\(/);
    expect(outer).not.toContain("workflow INNER");
    // The workflow calls the outer group only.
    const entry = script.slice(script.indexOf("\nworkflow {"));
    expect(entry).toMatch(/\n {4}OUTER\(/);
    expect(entry).not.toMatch(/\n {4}INNER\(/);
    // The layout line says the path, so an import nests them again.
    const layout = parseLayoutComment(script);
    const marks = [...layout.values()].filter((entry) => entry.group);
    expect(marks.some((entry) => entry.group === "INNER" && entry.groupParents?.join() === "OUTER")).toBe(true);
    expect(marks.some((entry) => entry.group === "OUTER" && !entry.groupParents)).toBe(true);
  });

  it("come back nested from their script, and give the same script again", () => {
    const { nodes, edges } = nested();
    const first = generate(nodes, edges);
    expect(inlineGroups(first).groupParents.get("INNER")).toEqual(["OUTER"]);
    const imported = importNextflowScript(first);
    const map = imported.nodes.find((node) => node.data.label === nodes.find((each) => each.id === "demo-map-uppercase")?.data.label);
    expect(map?.data.group).toBe("INNER");
    expect(map?.data.groupParents).toEqual(["OUTER"]);
    expect(generate(imported.nodes, imported.edges)).toBe(first);
  });

  it("are framed inside the frame of the group around them", () => {
    const { nodes } = nested();
    const members = drawnGroupsOf(nodes);
    expect(members.get("OUTER")?.map((node) => node.id).sort()).toEqual(["demo-filter-barry", "demo-filter-bee", "demo-map-uppercase"]);
    expect(members.get("INNER")?.map((node) => node.id).sort()).toEqual(["demo-filter-barry", "demo-map-uppercase"]);
    const frames = new Map(groupFrames(nodes).map((frame) => [frame.data.group, frame]));
    const outer = frames.get("OUTER");
    const inner = frames.get("INNER");
    if (!outer || !inner) throw new Error("no frames");
    expect(outer.position.x).toBeLessThan(inner.position.x);
    expect(outer.position.y).toBeLessThan(inner.position.y);
    expect(outer.position.x + Number(outer.width)).toBeGreaterThan(inner.position.x + Number(inner.width));
    expect(outer.position.y + Number(outer.height)).toBeGreaterThan(inner.position.y + Number(inner.height));
    expect(Number(outer.zIndex)).toBeLessThan(Number(inner.zIndex));
  });

  it("fold with the group around them", () => {
    const { nodes, edges } = nested();
    const inner = withFolded(nodes, true, ["INNER"]);
    expect(foldedGroups(inner)).toEqual(new Set(["INNER"]));
    expect(inner.find((node) => node.id === "demo-map-uppercase")?.data.groupFolded).toBe(true);
    const both = withFolded(inner, true, ["OUTER"]);
    expect(foldedGroups(both)).toEqual(new Set(["OUTER", "INNER"]));
    expect(both.find((node) => node.id === "demo-map-uppercase")?.data.groupFolded).toEqual(["OUTER", "INNER"]);
    expect(foldShowing(both, "INNER")).toBe("OUTER");
    // One folded node: the outer group's, with the inner group's steps in it.
    const view = foldedView(both, edges);
    expect(view.folds.map((fold) => fold.data.group)).toEqual(["OUTER"]);
    expect(view.hidden).toEqual(new Set(["demo-filter-barry", "demo-filter-bee", "demo-map-uppercase"]));
    const open = withFolded(both, false, ["OUTER"]);
    expect(foldedGroups(open)).toEqual(new Set(["INNER"]));
    expect(withFolded(open, false).some((node) => node.data.groupFolded !== undefined)).toBe(false);
  });

  it("are renamed, ungrouped and grouped with the groups around them", () => {
    const { nodes } = nested();
    const renamed = renamedGroup(nodes, "OUTER", "ALL");
    expect(nestingOf(renamed).paths.get("demo-map-uppercase")).toEqual(["ALL", "INNER"]);
    expect(nestingOf(renamed).paths.get("demo-filter-bee")).toEqual(["ALL"]);
    // Without the outer group, the inner one stays.
    const without = withoutGroup(nodes, "OUTER");
    expect(nestingOf(without).paths.get("demo-map-uppercase")).toEqual(["INNER"]);
    expect(nestingOf(without).paths.get("demo-filter-bee") ?? []).toEqual([]);
    // Without the inner group, its steps are in the outer one.
    expect(nestingOf(withoutGroup(nodes, "INNER")).paths.get("demo-map-uppercase")).toEqual(["OUTER"]);
    // Steps all in one group, grouped: a group in that group.
    const regrouped = withGroup(nodes, ["demo-map-uppercase"], "LAST");
    expect(nestingOf(regrouped).paths.get("demo-map-uppercase")).toEqual(["OUTER", "INNER", "LAST"]);
  });
});

// A pipeline whose workflow calls a subworkflow that calls another one, with an if block.
const PIPELINE = `
process ALIGN {
    input:
    path reads
    output:
    path 'aligned.txt', emit: bam
    script:
    "cat $reads > aligned.txt"
}

process SORT {
    input:
    path bam
    output:
    path 'sorted.txt', emit: bam
    script:
    "sort $bam > sorted.txt"
}

process REPORT {
    input:
    path bam
    output:
    path 'report.txt'
    script:
    "wc -l $bam > report.txt"
}

workflow PREPARE {
    take:
    reads

    main:
    ALIGN(reads)
    ch_bam = ALIGN.out.bam
    if (params.sort) {
        SORT(ch_bam)
        ch_bam = SORT.out.bam
    }

    emit:
    aligned = ch_bam
}

workflow PIPELINE {
    take:
    reads

    main:
    PREPARE(reads)

    emit:
    bam = PREPARE.out.aligned
}

workflow {
    ch_reads = channel.fromPath(params.reads)
    PIPELINE(ch_reads)
    REPORT(PIPELINE.out.bam)
}
`;

describe("an imported pipeline's subworkflows", () => {
  it("are groups in groups, their if blocks in them, and written back so", () => {
    const imported = importNextflowScript(PIPELINE);
    const align = imported.nodes.find((node) => node.data.label === "ALIGN");
    const sort = imported.nodes.find((node) => node.data.label === "SORT");
    const report = imported.nodes.find((node) => node.data.label === "REPORT");
    const branch = imported.nodes.find((node) => node.type === "branch");
    expect(align?.data.group).toBe("PREPARE");
    expect(align?.data.groupParents).toEqual(["PIPELINE"]);
    expect(sort?.data.group).toBe("PREPARE");
    expect(branch?.data.group).toBe("PREPARE");
    expect(report?.data.group).toBeUndefined();

    const script = generate(imported.nodes, imported.edges);
    expect(block(script, "PREPARE")).toContain("if (params.sort) {");
    expect(block(script, "PIPELINE")).toMatch(/\n {4}PREPARE\(/);
    // The emits keep the names the pipeline gave them.
    expect(block(script, "PREPARE")).toMatch(/emit:\n {4}aligned = /);
    expect(block(script, "PIPELINE")).toMatch(/emit:\n {4}bam = PREPARE\.out\.aligned/);
    expect(script).toMatch(/REPORT\(PIPELINE\.out\.bam\)/);
    expect(block(script, "PREPARE")).toMatch(/ch_bam = ALIGN\.out\.bam/);

    // And once more: the same script.
    const again = importNextflowScript(script);
    expect(generate(again.nodes, again.edges)).toBe(script);
  });
});

describe("an export of an imported pipeline", () => {
  it("passes code given as an argument as the pipeline wrote it", () => {
    const script = `
process UNPACK {
    input:
    tuple val(meta), path(archive)
    output:
    tuple val(meta), path('out'), emit: files
    script:
    "tar xf $archive"
}

workflow {
    ch_archives = channel.fromPath(params.archives)
    UNPACK(prepare(ch_archives, 'unpack'))
}
`;
    const imported = importNextflowScript(script);
    const written = generate(imported.nodes, imported.edges);
    expect(written).toMatch(/ch_unpack_archive = prepare\(ch_archives, 'unpack'\)\n[\s\S]*UNPACK\(ch_unpack_archive\)/);
    expect(written).not.toContain("nwaveFilesOf(");
    const again = importNextflowScript(written);
    expect(generate(again.nodes, again.edges)).toBe(written);
  });

  it("reads all of a subworkflow's outputs by name, where the pipeline reads them as one", () => {
    const script = `
process GREET {
    input:
    val text
    output:
    path 'greeting.txt', emit: greeting
    script:
    "echo $text > greeting.txt"
}

workflow HELLO {
    take:
    names

    main:
    GREET(names)

    emit:
    greeting = GREET.out.greeting
    count = names.count()
}

workflow {
    ch_names = channel.of('a', 'b')
    HELLO(ch_names)
    def out = HELLO.out
    out.greeting.view()
}
`;
    const imported = importNextflowScript(script);
    const written = generate(imported.nodes, imported.edges);
    const entry = written.slice(written.indexOf("\nworkflow {"));
    // Read as one, the outputs are all there by name, after the call.
    expect(entry).toMatch(/HELLO\(ch_names\)[\s\S]*= \[greeting: HELLO\.out\.greeting, count: HELLO\.out\.count\]/);
    expect(block(written, "HELLO")).toMatch(/emit:\n {4}greeting = GREET\.out\.greeting\n {4}count = /);
  });
});

describe("a subworkflow given one channel of a multiMap", () => {
  it("takes that channel, not all of them", () => {
    const script = `
process COUNT {
    input:
    tuple val(id), path(bam)
    output:
    tuple val(id), path('count.txt'), emit: count
    script:
    "wc -l $bam > count.txt"
}

workflow REPORT {
    take:
    status

    main:
    COUNT(status.filter { it[1] })
    COUNT.out.count.view()
}

workflow {
    ch_mapping = channel.of(['a', file('a.bam')]).multiMap { id, bam ->
        bam: [id, bam]
        status: [id, true]
    }
    REPORT(ch_mapping.status)
}
`;
    const imported = importNextflowScript(script);
    const written = generate(imported.nodes, imported.edges);
    const take = block(written, "REPORT").match(/take:\n((?: {4}\w+\n)+)/)?.[1].trim().split(/\s+/) ?? [];
    expect(take).toHaveLength(1);
    expect(written).toMatch(/REPORT\(\w+\.status\)/);
    const again = importNextflowScript(written);
    expect(generate(again.nodes, again.edges)).toBe(written);
  });
});

describe("a subworkflow reading a value its caller sets", () => {
  it("takes it, and the call passes it", () => {
    const script = `
process CLASSIFY {
    input:
    path bins
    path db
    output:
    path 'summary.tsv', emit: summary
    script:
    "classify $bins $db > summary.tsv"
}

workflow TAXONOMY {
    take:
    ch_bins
    val_db

    main:
    if (val_db.extension == 'gz') {
        CLASSIFY(ch_bins, file(params.index))
    }
}

workflow {
    db = params.skip ? false : params.db
    if (db) {
        db = file(db)
    }
    ch_bins = channel.fromPath(params.bins)
    TAXONOMY(ch_bins, db)
}
`;
    const imported = importNextflowScript(script);
    const written = generate(imported.nodes, imported.edges);
    expect(block(written, "TAXONOMY")).toMatch(/take:[\s\S]*\n {4}db\n[\s\S]*main:/);
    expect(written).toMatch(/TAXONOMY\([^)]*\bdb\b[^)]*\)/);
  });
});

describe("the entry workflow's publish section", () => {
  it("reads a subworkflow's output through its emit", () => {
    const script = `
process REPORT {
    input:
    val x
    output:
    path 'report.html', emit: html
    script:
    "echo $x > report.html"
}

workflow PIPELINE {
    main:
    REPORT(channel.of('a'))
    report_publish = REPORT.out.html.collect()

    emit:
    report = report_publish
}

workflow {
    main:
    PIPELINE()

    publish:
    reports = PIPELINE.out.report
}

output {
    reports {
        path 'reports'
    }
}
`;
    const imported = importNextflowScript(script);
    const written = generate(imported.nodes, imported.edges);
    const publish = written.slice(written.indexOf("    publish:"));
    expect(publish).toMatch(/reports = PIPELINE\.out\.\w+/);
  });
});

describe("a take the subworkflow sets again", () => {
  it("keeps the code that adds to it in the subworkflow, after the step it reads", () => {
    const script = `
process STEP {
    input:
    val x
    output:
    path 'out.txt', emit: txt
    path 'versions.yml', emit: versions
    script:
    "echo $x > out.txt; touch versions.yml"
}

workflow INNER {
    take:
    ch_input
    ch_versions

    main:
    STEP(ch_input)
    ch_versions = ch_versions.mix(STEP.out.versions)

    emit:
    txt      = STEP.out.txt
    versions = ch_versions
}

workflow OUTER {
    main:
    ch_versions = channel.empty()
    INNER(channel.of('a'), ch_versions)
    INNER.out.versions.view()
}

workflow {
    OUTER()
}
`;
    const imported = importNextflowScript(script);
    const written = generate(imported.nodes, imported.edges);
    const block = (name: string) => {
      const start = written.indexOf(`workflow ${name} {`);
      return written.slice(start, written.indexOf("\n}\n", start));
    };
    expect(block("INNER")).toMatch(/\.mix\(\s*STEP\.out\.versions\s*\)/);
    const outer = block("OUTER");
    expect(outer).not.toContain("STEP.out");
    expect(outer).not.toContain("INNER.out.versions_");
    expect(outer.indexOf("INNER(")).toBeLessThan(outer.indexOf("INNER.out"));
  });
});

describe("a subworkflow emitting a local value", () => {
  it("sets it without `def`, so Nextflow finds it for the emit", () => {
    const script = `
process STEP {
    input:
    val x
    output:
    path 'out.txt', emit: txt
    script:
    "echo $x > out.txt"
}

workflow INNER {
    main:
    def panels = params.panels ? params.panels.tokenize(',') : []
    STEP(channel.fromList(panels))

    emit:
    txt    = STEP.out.txt
    panels = panels
}

workflow {
    INNER()
    if (INNER.out.panels.size() > 1) {
        INNER.out.txt.view()
    }
}
`;
    const imported = importNextflowScript(script);
    const written = generate(imported.nodes, imported.edges);
    const start = written.indexOf("workflow INNER {");
    const inner = written.slice(start, written.indexOf("\n}\n", start));
    expect(inner).toMatch(/\n {4}panels = panels(\n|$)/);
    expect(inner).toMatch(/\n {4}panels = params\.panels/);
  });
});
