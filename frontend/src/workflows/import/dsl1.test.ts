import { describe, expect, it } from "vitest";
import { importNextflowScript } from "./importScript";
import { dsl1Aliases, dsl1Connections, dsl1Ports, isDsl1 } from "./dsl1";

const INDEX = `process index {
    input:
    path fasta from ch_fasta
    path where_are_my_files

    output:
    path "*.fai" into ch_index, ch_index_for_qc
    path "where_are_my_files.txt"

    script:
    """
    samtools faidx $fasta
    """
}`;

const ALIGN = `process align {
    input:
    tuple name, file(r1), file(r2) from ch_reads_for_align
    path index from ch_index.collect()

    output:
    path "*.bam" into ch_bam optional true

    script:
    """
    bwa mem $index $r1 $r2 > \${name}.bam
    """
}`;

const REPORT = `process report {
    input:
    file ('qc/*') from ch_index_for_qc.mix(ch_bam_merged).collect()

    output:
    path "report.html"

    script:
    """
    touch report.html
    """
}`;

describe("a DSL1 pipeline", () => {
  it("is told by processes that pass channels with from and into", () => {
    expect(isDsl1([INDEX])).toBe(true);
    expect(isDsl1(["nextflow.enable.dsl = 1\nprocess a {\n  script:\n  'true'\n}"])).toBe(true);
    expect(isDsl1(["process a {\n  input:\n  path x\n  output:\n  path 'y'\n  script:\n  'true'\n}\nworkflow { a(channel.of(1)) }"])).toBe(false);
  });

  it("reads a process's channels by its ports: named ones, ones named by place, and outputs in order", () => {
    expect(dsl1Ports(INDEX, ["fasta", "where_are_my_files"], ["out", "out_1"])).toEqual({
      reads: [{ port: "fasta", channels: ["ch_fasta"], expression: "ch_fasta" }],
      writes: [{ port: "out", channels: ["ch_index", "ch_index_for_qc"] }],
    });
    expect(dsl1Ports(ALIGN, ["r1", "r2", "index"], ["out"])).toEqual({
      reads: [
        { port: "r1", channels: ["ch_reads_for_align"], expression: "ch_reads_for_align" },
        { port: "r2", channels: ["ch_reads_for_align"], expression: "ch_reads_for_align" },
        { port: "index", channels: ["ch_index"], expression: "ch_index.collect()" },
      ],
      writes: [{ port: "out", channels: ["ch_bam"] }],
    });
    expect(dsl1Ports(REPORT, ["input_1"], ["out"]).reads).toEqual([
      { port: "input_1", channels: ["ch_index_for_qc", "ch_bam_merged"], expression: "ch_index_for_qc.mix(ch_bam_merged).collect()" },
    ]);
  });

  it("connects each channel from the step that writes it to those that read it, also through code outside processes", () => {
    const aliases = dsl1Aliases([
      `ch_bam
    .map { it }
    .into { ch_bam_merged; ch_bam_other }
if (params.x) {
    ch_unused = ch_fasta.map { it }
}`,
    ]);
    expect([...(aliases.get("ch_bam_merged") ?? [])]).toContain("ch_bam");
    expect([...(aliases.get("ch_unused") ?? [])]).toContain("ch_fasta");
    const connections = dsl1Connections(
      [
        { id: "index", ports: dsl1Ports(INDEX, ["fasta", "where_are_my_files"], ["out", "out_1"]) },
        { id: "align", ports: dsl1Ports(ALIGN, ["r1", "r2", "index"], ["out"]) },
        { id: "report", ports: dsl1Ports(REPORT, ["input_1"], ["out"]) },
      ],
      aliases,
    );
    expect(connections).toEqual([
      { source: "index", sourceHandle: "out", target: "align", targetHandle: "index", channel: "ch_index" },
      { source: "index", sourceHandle: "out", target: "report", targetHandle: "input_1", channel: "ch_index_for_qc.mix(ch_bam_merged).collect()" },
      { source: "align", sourceHandle: "out", target: "report", targetHandle: "input_1", channel: "ch_index_for_qc.mix(ch_bam_merged).collect()" },
    ]);
  });

  it("imports connected, with a note that says it can't run or be exported as it is", () => {
    const imported = importNextflowScript(`ch_bam.into { ch_bam_merged }\n\n${INDEX}\n\n${ALIGN}\n\n${REPORT}\n`);
    const label = (id: string) => String(imported.nodes.find((node) => node.id === id)?.data.label);
    expect(imported.edges.map((edge) => `${label(edge.source)}.${edge.sourceHandle} -> ${label(edge.target)}.${edge.targetHandle}`).sort()).toEqual([
      "align.out -> report.input_1",
      "index.out -> align.index",
      "index.out -> report.input_1",
    ]);
    expect(imported.nodes.filter((node) => node.type === "process").every((node) => node.data.dsl1 === true)).toBe(true);
    expect(imported.warnings.some((warning) => warning.startsWith("This is a DSL1 pipeline"))).toBe(true);
    expect(imported.warnings.some((warning) => warning.startsWith("No workflow block was found"))).toBe(false);
  });
});
