import { describe, expect, it } from "vitest";
import { inlinedCall } from "./inlineWorkflow";

const callee = [
  "workflow ALIGN {",
  "    take:",
  "    reads   // channel: [ val(meta), [ reads ] ]",
  "    index",
  "    skip_qc // boolean",
  "",
  "    main:",
  "    ch_versions = channel.empty()",
  "",
  "    // Map reads",
  "    MAP(reads, index)",
  "    ch_versions = ch_versions.mix(MAP.out.versions)",
  "    if (!skip_qc) {",
  "        QC(MAP.out.bam)",
  "    }",
  "",
  "    emit:",
  "    bam      = MAP.out.bam            // channel: [ val(meta), bam ]",
  "    stats    = MAP.out.log.mix(QC.out.stats)",
  "    versions = ch_versions",
  "}",
].join("\n");

describe("inlinedCall", () => {
  it("writes a subworkflow's code in place of its call, as written", () => {
    const caller = [
      "workflow MAIN {",
      "    take:",
      "    ch_reads",
      "",
      "    main:",
      "    ch_versions = channel.empty()",
      "    ALIGN (",
      "        ch_reads,",
      "        params.index.map { item -> [ [:], item ] },",
      "        params.skip_qc,",
      "    )",
      "    ch_versions = ch_versions.mix(ALIGN.out.versions)",
      "    REPORT(ALIGN.out.bam, ALIGN.out.stats)",
      "",
      "    emit:",
      "    versions = ch_versions",
      "}",
    ].join("\n");
    expect(inlinedCall(caller, callee, "ALIGN")).toBe(
      [
        "workflow MAIN {",
        "    take:",
        "    ch_reads",
        "",
        "    main:",
        "    ch_versions = channel.empty()",
        "    index = params.index.map { item -> [ [:], item ] }",
        "    ch_versions_align = channel.empty()",
        "",
        "    // Map reads",
        "    MAP(ch_reads, index)",
        "    ch_versions_align = ch_versions_align.mix(MAP.out.versions)",
        "    if (!params.skip_qc) {",
        "        QC(MAP.out.bam)",
        "    }",
        "    stats = MAP.out.log.mix(QC.out.stats)",
        "    ch_versions = ch_versions.mix(ch_versions_align)",
        "    REPORT(MAP.out.bam, stats)",
        "",
        "    emit:",
        "    versions = ch_versions",
        "}",
      ].join("\n"),
    );
  });

  it("sets the one emit a call picks, the call on the line after its `=` (as nf-core/ampliseq writes it)", () => {
    const small = ["workflow PAIR {", "    take:", "    x", "", "    main:", "    A(x)", "    B(x)", "", "    emit:", "    a = A.out.y", "    b = B.out.y", "}"].join("\n");
    const caller = ["workflow {", "    ch_b =", "        PAIR (", "            channel.of(1)", "        ).b", "    C(ch_b)", "}"].join("\n");
    expect(inlinedCall(caller, small, "PAIR")).toBe(["workflow {", "    x = channel.of(1)", "    A(x)", "    B(x)", "    ch_b = B.out.y", "    C(ch_b)", "}"].join("\n"));
  });

  it("calls a step the caller calls too by an alias, and says which", () => {
    const same = ["workflow MAIN {", "    MAP(x, y)", "    ALIGN(a, b, c)", "}"].join("\n");
    const aliases = new Map<string, string>();
    const written = inlinedCall(same, callee, "ALIGN", aliases) ?? "";
    expect(written).toMatch(/^ {4}MAP\(x, y\)$/m);
    expect(written).toMatch(/^ {4}MAP_2\(a, b\)$/m);
    expect(written).toContain("MAP_2.out.versions");
    expect(written).toContain("QC(MAP_2.out.bam)");
    expect([...aliases]).toEqual([["MAP_2", "MAP"]]);
  });

  it("leaves the names a closure sets to the closure", () => {
    const small = ["workflow LOGS {", "    take:", "    x", "", "    main:", "    ch = x.map { it -> def meta = [:]; [ meta, it ] }", "", "    emit:", "    logs = ch", "}"].join("\n");
    const caller = ["workflow {", "    ch_in = channel.of(1).map { meta -> meta }", "    LOGS(ch_in)", "    LOGS.out.logs.view()", "}"].join("\n");
    expect(inlinedCall(caller, small, "LOGS")).toContain("def meta = [:]");
  });

  it("sets what the call's statement set from the emits, in their order", () => {
    const small = ["workflow PAIR {", "    take:", "    x", "", "    main:", "    A(x)", "    B(x)", "", "    emit:", "    a = A.out", "    b = B.out.y", "}"].join("\n");
    const caller = ["workflow {", "    (one, two) = PAIR(channel.of(1))", "    C(one, two)", "}"].join("\n");
    expect(inlinedCall(caller, small, "PAIR")).toBe(
      ["workflow {", "    x = channel.of(1)", "    A(x)", "    B(x)", "    one = A.out", "    two = B.out.y", "    C(one, two)", "}"].join("\n"),
    );
  });

  it("renames names in a string's interpolations, and keeps a take read otherwise in a string", () => {
    const report = [
      "workflow REPORT {",
      "    take:",
      "    outdir",
      "    label",
      "",
      "    main:",
      '    WRITE("${outdir}/report", "$label done", \'$outdir as text\')',
      "",
      "    emit:",
      "    files = WRITE.out",
      "}",
    ].join("\n");
    const caller = ["workflow {", "    outdir = 'x'", "    REPORT(ngs_outdir, params.label)", "}"].join("\n");
    expect(inlinedCall(caller, report, "REPORT")).toBe(
      ["workflow {", "    outdir = 'x'", "    WRITE(\"${ngs_outdir}/report\", \"$params.label done\", '$outdir as text')", "}"].join("\n"),
    );
  });

  it("reads a chained .set { x } of the call's one emit as x = …, and leaves other chains", () => {
    const check = ["workflow CHECK {", "    take:", "    sheet", "", "    main:", "    PARSE(sheet)", "", "    emit:", "    rows = PARSE.out.csv", "}"].join("\n");
    const chained = ["workflow {", "    CHECK ( params.input )", "        .set { ch_rows }", "    USE(ch_rows)", "}"].join("\n");
    expect(inlinedCall(chained, check, "CHECK")).toBe(["workflow {", "    PARSE(params.input)", "    ch_rows = PARSE.out.csv", "    USE(ch_rows)", "}"].join("\n"));
    const mapped = ["workflow {", "    CHECK ( params.input )", "        .rows.map { it }", "        .set { ch_rows }", "}"].join("\n");
    expect(inlinedCall(mapped, check, "CHECK")).toBeNull();
  });

  it("leaves a call it can't write out safely", () => {
    const twice = ["workflow MAIN {", "    ALIGN(a, b, c)", "    ALIGN(d, e, f)", "}"].join("\n");
    expect(inlinedCall(twice, callee, "ALIGN")).toBeNull();
    // Its outputs read as a whole.
    const whole = ["workflow MAIN {", "    ALIGN(a, b, c)", "    D(ALIGN.out)", "}"].join("\n");
    expect(inlinedCall(whole, callee, "ALIGN")).toBeNull();
    // Inside a larger statement.
    const inside = ["workflow MAIN {", "    x = ALIGN(a, b, c).bam.map { it }", "}"].join("\n");
    expect(inlinedCall(inside, callee, "ALIGN")).toBeNull();
  });
});
