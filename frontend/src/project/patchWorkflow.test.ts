import { describe, expect, it } from "vitest";
import { patchWorkflow } from "./patchWorkflow";

// What the code says, and what N-WAVE would write from the canvas before and after an edit.
const original = `workflow FETCH {
    take:
    ids         // channel: ids
    outdir      // value

    main:
    ch_versions = Channel.empty()

    //
    // Get the run information
    //
    RUNINFO (
        ids,
        outdir
    )
    ch_versions = ch_versions.mix(RUNINFO.out.versions.first())

    TO_FTP(RUNINFO.out.tsv)
    ch_versions = ch_versions.mix(TO_FTP.out.versions.first())

    emit:
    tsv      = TO_FTP.out.tsv
    versions = ch_versions
}`;

const before = `workflow FETCH {
    take:
    ch_ids

    main:
    ch_versions = channel.empty()
    RUNINFO(ch_ids, params.outdir)
    ch_versions = ch_versions.mix(RUNINFO.out.versions.first())
    TO_FTP(RUNINFO.out.tsv)
    ch_versions = ch_versions.mix(TO_FTP.out.versions.first())

    emit:
    tsv = TO_FTP.out.tsv
    versions = ch_versions
}`;

const edited = (main: string) => before.replace(/main:[\s\S]*?emit:/, `main:\n${main}\n\n    emit:`);

describe("patchWorkflow", () => {
  it("leaves the workflow as written when nothing changed", () => {
    expect(patchWorkflow(original, before, before)).toBe(original);
  });

  it("puts a new statement after the one before it, with the names the code uses", () => {
    const now = edited(`    ch_versions = channel.empty()
    RUNINFO(ch_ids, params.outdir)
    ch_runinfo_view = ch_ids.view()
    ch_versions = ch_versions.mix(RUNINFO.out.versions.first())
    TO_FTP(RUNINFO.out.tsv)
    ch_versions = ch_versions.mix(TO_FTP.out.versions.first())`);
    const patched = patchWorkflow(original, before, now) as string;
    // The generator's take `ch_ids` is the code's `ids`.
    expect(patched).toContain(`    RUNINFO (
        ids,
        outdir
    )
    ch_runinfo_view = ids.view()
    ch_versions = ch_versions.mix(RUNINFO.out.versions.first())`);
    // Nothing else changed.
    expect(patched.replace("    ch_runinfo_view = ids.view()\n", "")).toBe(original);
  });

  it("takes a removed step out, with the comments before it", () => {
    const now = edited(`    ch_versions = channel.empty()
    TO_FTP(params.tsv)
    ch_versions = ch_versions.mix(TO_FTP.out.versions.first())`);
    const patched = patchWorkflow(original, before, now) as string;
    expect(patched).not.toContain("RUNINFO (");
    expect(patched).not.toContain("Get the run information");
    expect(patched).not.toContain("RUNINFO.out.versions");
    expect(patched).toContain("TO_FTP(params.tsv)");
    expect(patched).toContain("    ids         // channel: ids");
  });

  it("writes a changed call where the original call was", () => {
    const now = edited(`    ch_versions = channel.empty()
    RUNINFO(ch_ids, params.outdir)
    ch_versions = ch_versions.mix(RUNINFO.out.versions.first())
    TO_FTP(RUNINFO.out.tsv, 'all')
    ch_versions = ch_versions.mix(TO_FTP.out.versions.first())`);
    const patched = patchWorkflow(original, before, now) as string;
    expect(patched).toContain("    ch_versions = ch_versions.mix(RUNINFO.out.versions.first())\n\n    TO_FTP(RUNINFO.out.tsv, 'all')\n    ch_versions = ch_versions.mix(TO_FTP.out.versions.first())");
    expect(patched).not.toContain("TO_FTP(RUNINFO.out.tsv)\n");
  });

  it("renames a step throughout, where the original has it, when renaming is all the edit did", () => {
    const now = before.replace(/\bRUNINFO\b/g, "RUNINFO_RENAMED");
    const patched = patchWorkflow(original, before, now) as string;
    expect(patched).toBe(original.replace(/\bRUNINFO\b/g, "RUNINFO_RENAMED"));
  });

  it("changes a call in place, keeping how it is written", () => {
    // The step renamed (a group renamed on the canvas): only its name changes in the call.
    const now = before.replace("RUNINFO(ch_ids, params.outdir)", "RUNINFO_RENAMED(ch_ids, params.outdir)");
    const patched = patchWorkflow(original, before, now) as string;
    expect(patched).toBe(original.replace("    RUNINFO (\n", "    RUNINFO_RENAMED (\n"));
  });

  it("changes one of several equal settings in place, found by the code around it", () => {
    // N-WAVE names the first argument (a channel the code writes inline); a setting after it changes.
    const own = original.replace("TO_FTP(RUNINFO.out.tsv)", "TO_FTP(\n        RUNINFO.out.tsv.map { meta, tsv -> [meta, tsv, []] },\n        false,\n        false,\n        false\n    )");
    const was = before.replace("TO_FTP(RUNINFO.out.tsv)", "ch_to_ftp_tsv = RUNINFO.out.tsv.map { meta, tsv -> [meta, tsv, []] }\n    TO_FTP(ch_to_ftp_tsv, false, false, false)");
    const now = was.replace("TO_FTP(ch_to_ftp_tsv, false, false, false)", "TO_FTP(ch_to_ftp_tsv, true, false, false)");
    const patched = patchWorkflow(own, was, now) as string;
    expect(patched).toBe(own.replace("[]] },\n        false,", "[]] },\n        true,"));
  });

  it("puts a new statement that reads a step's output after the original statement that calls it", () => {
    // The original calls the step at the head of a chain; N-WAVE writes the call on its own.
    const own = original.replace("TO_FTP(RUNINFO.out.tsv)", "TO_FTP ( RUNINFO.out.tsv )\n        .tsv\n        .splitCsv ( header:true )\n        .set { rows }");
    const was = before.replace("TO_FTP(RUNINFO.out.tsv)", "TO_FTP(RUNINFO.out.tsv)\n\n    TO_FTP.out.tsv\n        .splitCsv ( header:true )\n        .set { rows }");
    const now = was.replace("TO_FTP(RUNINFO.out.tsv)\n", "TO_FTP(RUNINFO.out.tsv)\n    ch_view = TO_FTP.out.tsv.view()\n");
    const patched = patchWorkflow(own, was, now) as string;
    expect(patched).toBe(own.replace(".set { rows }", ".set { rows }\n    ch_view = TO_FTP.out.tsv.view()"));
  });

  it("removes a step in an if block whose else only set what the step read, keeping the rest as written", () => {
    // The generator drops the `else` (nothing reads `ch_gtf` once the step is gone); the original keeps it.
    const own = original.replace(
      "TO_FTP(RUNINFO.out.tsv)",
      "if (params.merge) {\n        ch_gtf = RUNINFO.out.tsv\n    } else {\n        ch_gtf = ids\n    }\n    TO_FTP(\n        ch_gtf\n    )",
    );
    const was = before.replace(
      "TO_FTP(RUNINFO.out.tsv)",
      "if (params.merge) {\n        ch_gtf = RUNINFO.out.tsv\n    } else {\n        ch_gtf = ch_ids\n    }\n    TO_FTP(ch_gtf)",
    );
    const now = was.replace("    } else {\n        ch_gtf = ch_ids\n    }\n    TO_FTP(ch_gtf)", "    }").replace(/\n {4}ch_versions = ch_versions\.mix\(TO_FTP[^\n]*/, "").replace("tsv = TO_FTP.out.tsv", "tsv = RUNINFO.out.tsv");
    const patched = patchWorkflow(own, was, now) as string;
    expect(patched).toContain("    } else {\n        ch_gtf = ids\n    }");
    expect(patched).not.toContain("TO_FTP(");
  });

  it("keeps a chain that starts by naming its channel again when a step mixed into another channel goes", () => {
    const own = original.replace("TO_FTP(RUNINFO.out.tsv)", "ch_rows = ch_rows\n        .filter { row -> row }\n    TO_FTP(RUNINFO.out.tsv)");
    const was = before.replace("TO_FTP(RUNINFO.out.tsv)", "ch_rows = ch_rows\n        .filter { row -> row }\n    TO_FTP(RUNINFO.out.tsv)");
    const now = was.replace("    TO_FTP(RUNINFO.out.tsv)\n", "").replace(/\n {4}ch_versions = ch_versions\.mix\(TO_FTP[^\n]*/, "").replace("tsv = TO_FTP.out.tsv", "tsv = RUNINFO.out.tsv");
    const patched = patchWorkflow(own, was, now) as string;
    expect(patched).toContain("    ch_rows = ch_rows\n        .filter { row -> row }");
    expect(patched).not.toContain("TO_FTP(");
  });

  it("reads the outputs of steps grouped from the group, where the original gathers them otherwise", () => {
    const own = [
      "workflow FILTER {",
      "    take:",
      "    reads",
      "",
      "    main:",
      "    ch_versions = channel.empty()",
      "    SORT ( reads )",
      "    ch_versions = ch_versions.mix(SORT.out.versions.first())",
      "    ORPHANS ( SORT.out.bam )",
      "    ch_versions = ch_versions.mix(ORPHANS.out.versions.first())",
      "    STATS ( ORPHANS.out.bam )",
      "",
      "    emit:",
      "    bam      = ORPHANS.out.bam // channel: [ val(meta), bam ]",
      "    tuples   = SORT.out.versions.mix(",
      "        ORPHANS.out.versions",
      "    )",
      "    versions = ch_versions",
      "}",
    ].join("\n");
    const was = [
      "workflow FILTER {",
      "    take:",
      "    reads",
      "",
      "    main:",
      "    SORT(reads)",
      "    ORPHANS(SORT.out.bam)",
      "    STATS(ORPHANS.out.bam)",
      "    ch_versions_filter = channel.empty().mix(",
      "        SORT.out.versions.first(),",
      "        ORPHANS.out.versions.first()",
      "    )",
      "    filter_tuples = SORT.out.versions.mix(",
      "        ORPHANS.out.versions",
      "    )",
      "",
      "    emit:",
      "    bam = ORPHANS.out.bam",
      "    tuples = filter_tuples",
      "    versions = ch_versions_filter",
      "}",
    ].join("\n");
    const now = [
      "workflow FILTER {",
      "    take:",
      "    reads",
      "",
      "    main:",
      "    GROUP(reads)",
      "    STATS(GROUP.out.bam)",
      "    ch_versions_filter = channel.empty().mix(",
      "        GROUP.out.sort_versions.first(),",
      "        GROUP.out.orphans_versions.first()",
      "    )",
      "    filter_tuples = GROUP.out.sort_versions.mix(",
      "        GROUP.out.orphans_versions",
      "    )",
      "",
      "    emit:",
      "    bam = GROUP.out.bam",
      "    tuples = filter_tuples",
      "    versions = ch_versions_filter",
      "}",
    ].join("\n");
    const patched = patchWorkflow(own, was, now) as string;
    expect(patched).toBe(
      [
        "workflow FILTER {",
        "    take:",
        "    reads",
        "",
        "    main:",
        "    ch_versions = channel.empty()",
        "    GROUP(reads)",
        "    ch_versions = ch_versions.mix(GROUP.out.sort_versions.first())",
        "    ch_versions = ch_versions.mix(GROUP.out.orphans_versions.first())",
        "    STATS ( GROUP.out.bam )",
        "",
        "    emit:",
        "    bam      = GROUP.out.bam // channel: [ val(meta), bam ]",
        "    tuples   = GROUP.out.sort_versions.mix(",
        "        GROUP.out.orphans_versions",
        "    )",
        "    versions = ch_versions",
        "}",
      ].join("\n"),
    );
  });

  it("moves a statement the generated code only moved as written", () => {
    const own = ["workflow W {", "    main:", "    PRIDE(ids.pride, categories, skip)", "    SRA(ids.sra)", "    REPORT(SRA.out.tsv)", "}"].join("\n");
    const was = ["workflow W {", "    main:", "    PRIDE(ids.pride)", "    SRA(ids.sra)", "    REPORT(SRA.out.tsv)", "}"].join("\n");
    const now = ["workflow W {", "    main:", "    SRA(ids.sra)", "    REPORT(SRA.out.tsv)", "    PRIDE(ids.pride)", "    MORE(SRA.out.tsv)", "}"].join("\n");
    const patched = patchWorkflow(own, was, now) as string;
    expect(patched).toContain("    PRIDE(ids.pride, categories, skip)");
    expect(patched).not.toContain("PRIDE(ids.pride)\n");
    expect(patched).toContain("    MORE(SRA.out.tsv)");
  });

  it("reconnects an input the original writes as inline channel code", () => {
    const own = [
      "workflow INTERVALS {",
      "    take:",
      "    fasta_fai",
      "    nucleotides",
      "",
      "    main:",
      "    if (!params.intervals) {",
      "        BUILD(fasta_fai)",
      "        combined = BUILD.out.output",
      "        CREATE(combined.map{ _meta, path -> path }, nucleotides)",
      "    } else {",
      "        CREATE(file(params.intervals), nucleotides)",
      "    }",
      "",
      "    emit:",
      "    bed = CREATE.out.bed",
      "}",
    ].join("\n");
    const generated = (input: string) =>
      [
        "workflow INTERVALS {",
        "    take:",
        "    fasta_fai",
        "    nucleotides",
        "",
        "    main:",
        "    if (!params.intervals) {",
        "        BUILD(fasta_fai)",
        "        ch_map = BUILD.out.output.map{ _meta, path -> path }",
        `        CREATE_2(${input}, nucleotides)`,
        "        ch_combined = BUILD.out.output",
        "    } else {",
        "        CREATE(file(params.intervals), nucleotides)",
        "    }",
        "",
        "    emit:",
        "    bed = CREATE.out.bed",
        "}",
      ].join("\n");
    const patched = patchWorkflow(own, generated("ch_map"), generated("BUILD.out.output")) as string;
    expect(patched).toContain("        CREATE(combined, nucleotides)");
    expect(patched.replace("        CREATE(combined, nucleotides)", "        CREATE(combined.map{ _meta, path -> path }, nucleotides)")).toBe(own);
  });

  it("removes the calls of steps grouped into a new workflow, calls it, and emits its output", () => {
    const own = "workflow RNASEQ {\n    take:\n    read_pairs_ch\n    transcriptome\n\n    main:\n    index = INDEX(transcriptome)\n    fastqc_ch = FASTQC(read_pairs_ch)\n    quant_ch = QUANT(read_pairs_ch, index)\n\n    emit:\n    fastqc = fastqc_ch\n    quant = quant_ch\n}";
    const was = "workflow RNASEQ {\n    take:\n    read_pairs_ch\n\n    main:\n    ch_index_transcriptome = params.transcriptome\n    fastqc_ch_rnaseq = FASTQC(read_pairs_ch)\n    index = INDEX(ch_index_transcriptome)\n    quant_ch_rnaseq = QUANT(read_pairs_ch, INDEX.out)\n\n    emit:\n    fastqc = FASTQC.out\n    quant = QUANT.out\n}";
    const now = "workflow RNASEQ {\n    take:\n    read_pairs_ch\n\n    main:\n    ch_index_transcriptome = params.transcriptome\n    fastqc_ch_rnaseq = FASTQC(read_pairs_ch)\n    FIDELITY_GROUP(ch_index_transcriptome, read_pairs_ch)\n\n    emit:\n    fastqc = FASTQC.out\n    quant = FIDELITY_GROUP.out.quant\n}";
    const patched = patchWorkflow(own, was, now) as string;
    expect(patched).not.toContain("INDEX(");
    expect(patched).not.toContain("QUANT(");
    expect(patched).toContain("    FIDELITY_GROUP(transcriptome, read_pairs_ch)");
    expect(patched).toContain("    quant = FIDELITY_GROUP.out.quant");
    // The rest as written.
    expect(patched).toContain("    fastqc_ch = FASTQC(read_pairs_ch)");
    expect(patched).toContain("    fastqc = fastqc_ch");
  });

  it("finds a removed statement the generator writes in another order", () => {
    const reordered = `workflow FETCH {
    main:
    TO_FTP(params.tsv)
    def text = "a long text the original writes first"
    log.info text
}`;
    const was = `workflow FETCH {
    main:
    def text = "a long text the original writes first"
    log.info text
    TO_FTP(params.tsv)
}`;
    const now = `workflow FETCH {
    main:
    def text = "a long text the original writes first"
    log.info text
}`;
    const patched = patchWorkflow(reordered, was, now) as string;
    expect(patched).not.toContain("TO_FTP");
    expect(patched).toContain("log.info text");
  });

  it("gives up when a removed statement isn't in the original", () => {
    const now = edited(`    ch_versions = channel.empty()
    RUNINFO(ch_ids, params.outdir)
    ch_versions = ch_versions.mix(RUNINFO.out.versions.first())
    TO_FTP(RUNINFO.out.tsv)
    ch_versions = ch_versions.mix(TO_FTP.out.versions.first())`);
    const unknown = edited(`    COMPLETELY_DIFFERENT_STEP(params.something_else, params.more)
    ch_versions = channel.empty()
    RUNINFO(ch_ids, params.outdir)
    ch_versions = ch_versions.mix(RUNINFO.out.versions.first())
    TO_FTP(RUNINFO.out.tsv)
    ch_versions = ch_versions.mix(TO_FTP.out.versions.first())`);
    expect(patchWorkflow(original, unknown, now)).toBeNull();
  });
});

describe("patchWorkflow, where N-WAVE writes the code otherwise", () => {
  const written = `workflow ALIGN {
    take:
    reads
    index

    main:
    ch_versions = Channel.empty()
    if (params.aligner == 'star') {
        // Align
        STAR ( reads, index )
        ch_versions = ch_versions.mix(STAR.out.versions)
    } else {
        HISAT ( reads, index )
        ch_versions = ch_versions.mix(HISAT.out.versions)
    }
    SORT ( reads.join(index) )
        .set { ch_sorted }
    QC ( ch_sorted )

    emit:
    bam      = SORT.out.bam         // channel: bam
    star_log = STAR.out.log         // channel: log
    versions = ch_versions
}`;
  const generated = (star: string, rest: string, emit = "") => `workflow ALIGN {
    take:
    ch_reads
    ch_index

    main:
    ch_versions_align = channel.empty()
    if (params.aligner == 'star') {
${star}
    } else {
        HISAT(ch_reads, ch_index)
        ch_versions_align = ch_versions_align.mix(HISAT.out.versions)
    }
${rest}

    emit:
    bam = SORT.out.bam${emit}
}`;
  const star = `        STAR(ch_reads, ch_index)
        ch_versions_align = ch_versions_align.mix(STAR.out.versions)`;
  const rest = `    ch_sort_input = ch_reads.join(ch_index)
    SORT(ch_sort_input)
    ch_sorted = SORT.out.bam
    QC(ch_sorted)`;
  const before = generated(star, rest, "\n    star_log = STAR.out.log");

  it("takes a step out inside a branch, with what mixes in its outputs and what it emits", () => {
    const patched = patchWorkflow(written, before, generated("", rest)) as string;
    expect(patched).not.toContain("STAR (");
    expect(patched).not.toContain("STAR.out.versions");
    expect(patched).toContain("        HISAT ( reads, index )");
    expect(patched).toContain("    star_log = channel.empty()         // channel: log");
    expect(patched).toContain("    bam      = SORT.out.bam         // channel: bam");
  });

  it("names a channel the code writes inline where it is used, when an edit changes it", () => {
    const now = generated(star, rest.replace("ch_sort_input = ch_reads.join(ch_index)", "ch_sort_input = ch_reads.join(ch_index).unique()"), "\n    star_log = STAR.out.log");
    const patched = patchWorkflow(written, before, now) as string;
    expect(patched).toContain("    ch_sort_input = reads.join(index).unique()\n    SORT ( ch_sort_input )\n        .set { ch_sorted }");
  });

  it("names a channel again after the statement that names it, when an edit adds to it", () => {
    const now = generated(star, rest.replace("ch_sorted = SORT.out.bam", "ch_sorted = SORT.out.bam.unique()"), "\n    star_log = STAR.out.log");
    const patched = patchWorkflow(written, before, now) as string;
    expect(patched).toContain("        .set { ch_sorted }\n    ch_sorted = ch_sorted.unique()\n    QC ( ch_sorted )");
  });

  it("takes what a step taken out gave out of the mixes it was in, keeping the rest as written", () => {
    const mixed = written
      .replace("        ch_versions = ch_versions.mix(STAR.out.versions)\n", "        ch_versions = ch_versions.mix(STAR.out.versions, STAR.out.log.first())\n")
      .replace("    versions = ch_versions\n", "    versions = STAR.out.versions.mix( // all of them\n        SORT.out.versions,\n        ch_versions\n    )\n");
    const patched = patchWorkflow(mixed, before, generated("", rest)) as string;
    expect(patched).not.toContain("STAR");
    expect(patched).toContain("    versions = SORT.out.versions.mix( // all of them\n        ch_versions\n    )\n");
  });

  it("keeps a step's outputs as `.out` where the original reads one of them inline", () => {
    // As nf-core/ampliseq writes it: `x = STEP(…).reads`, the generator `STEP(…)` and `x = STEP.out.reads`.
    const original = ["workflow W {", "    take:", "    ch_file", "", "    main:", "    ch_trimmed = TRIM ( ch_file ).reads", "    ch_logs = TRIM.out.log.groupTuple()", "    SUMMARY ( 'std', ch_logs )", "    COUNT ( ch_trimmed )", "}"].join("\n");
    const was = ["workflow W {", "    take:", "    ch_file", "", "    main:", "    TRIM(ch_file)", "    ch_logs = TRIM.out.log.groupTuple()", "    ch_trimmed = TRIM.out.reads", "    SUMMARY('std', ch_logs)", "    COUNT(ch_trimmed)", "}"].join("\n");
    // Reconnected: SUMMARY reads TRIM's log as it is.
    const is = was.replace("SUMMARY('std', ch_logs)", "SUMMARY('std', TRIM.out.log)");
    const patched = patchWorkflow(original, was, is, new Map()) ?? "";
    expect(patched).toContain("SUMMARY ( 'std', TRIM.out.log )");
    expect(patched).toContain("ch_trimmed = TRIM ( ch_file ).reads");
    expect(patched).not.toMatch(/TRIM\.ch_/);
  });

  it("gives up rather than add a channel the step it was for doesn't read", () => {
    const original = ["workflow W {", "    take:", "    ch_file", "", "    main:", "    COUNT ( ch_file.map { file -> [ [ id: 'x' ], file ] } )", "", "    emit:", "    file = ch_file", "}"].join("\n");
    const was = ["workflow W {", "    take:", "    ch_file", "", "    main:", "    ch_count_in = ch_file.map { file -> [ [ id: 'x' ], file ] }", "    COUNT(ch_count_in)", "", "    emit:", "    file = ch_file", "}"].join("\n");
    // Named like the one before it: the call reads the same as it did.
    expect(patchWorkflow(original, was, was.replace("    COUNT(", "    ch_count_in = ch_file.filter { it }\n    COUNT("))).toBeNull();
    // By a name of its own, the call as written reads it.
    const patched = patchWorkflow(original, was, was.replace("    COUNT(ch_count_in)", "    ch_count_in_2 = ch_file.filter { it }\n    COUNT(ch_count_in_2)")) as string;
    expect(patched).toContain("    ch_count_in_2 = ch_file.filter { it }");
    expect(patched).toContain("    COUNT ( ch_count_in_2 )");
  });

  it("changes an argument of a call the original reads on from in the same statement", () => {
    const original = `workflow INPUT_CHECK {
    take:
    samplesheet // file: /path/to/samplesheet.csv
    input_path

    main:
    /*
     * Check samplesheet is valid
     */
    SAMPLESHEET_CHECK ( samplesheet, input_path )
        .csv
        .splitCsv ( header:true, sep:',' )
        .map { it -> [ it[0], it[1] ] }
        .set { ch_sample }

    emit:
    ch_sample // [ sample, file ]
}`;
    const before = `workflow INPUT_CHECK {
    take:
    ch_input_path

    main:
    SAMPLESHEET_CHECK(ch_input, ch_input_path)
    SAMPLESHEET_CHECK.out.csv
        .splitCsv ( header:true, sep:',' )
        .map { it -> [ it[0], it[1] ] }
        .set { ch_sample_input_check }

    emit:
    ch_sample = ch_sample_input_check
}`;
    const change = (argument: string) => patchWorkflow(original, before, before.replace("CHECK(ch_input,", `CHECK(${argument},`));
    expect(change("'sheet.csv'")).toBe(original.replace("( samplesheet,", "( 'sheet.csv',"));
    // A name the code as written doesn't have can't be placed.
    expect(change("ch_unknown")).toBeNull();
  });

  it("changes the arguments of a call whose output is named, where the step it read is another", () => {
    const original = `workflow QUANTIFY {
    take:
    reads
    transcriptome

    main:
    index = INDEX(transcriptome)
    quant_ch = QUANT(reads, index)

    emit:
    quant = quant_ch
}`;
    const before = `workflow QUANTIFY {
    take:
    reads
    transcriptome

    main:
    index = INDEX(transcriptome)
    quant_ch_quantify = QUANT(reads, INDEX.out)

    emit:
    quant = quant_ch_quantify
}`;
    const now = before.replace("    index = INDEX(transcriptome)", "    OTHER(transcriptome)").replace("INDEX.out", "OTHER.out");
    expect(patchWorkflow(original, before, now)).toBe(original.replace("    index = INDEX(transcriptome)", "    OTHER(transcriptome)").replace("(reads, index)", "(reads, OTHER.out)"));
  });

  it("doesn't take a rename with a changed value for a rename alone", () => {
    const written = (call: string) => `workflow QUANTIFY {
    take:
    reads

    main:
    // Trimmed first
    ${call}
}`;
    const generated = (call: string) => written(call).replace("    // Trimmed first\n", "");
    const change = (from: string, to: string) => patchWorkflow(written(from), generated(from), generated(to));
    expect(change("TRIM(reads, 20)", "CLIP(reads, 20)")).toBe(written("CLIP(reads, 20)"));
    expect(change("TRIM(reads, 20)", "CLIP(reads, 31)")).toBe(written("CLIP(reads, 31)"));
    expect(change("TRIM(reads, 'a')", "CLIP(reads, 'b')")).toBe(written("CLIP(reads, 'b')"));
  });

  it("gives up rather than leave a name read that nothing sets any more", () => {
    const original = `workflow QUANTIFY {
    take:
    reads
    transcriptome

    main:
    index = INDEX(transcriptome)
    TRIM(reads)
    log.info "index: ${"$"}{index}"
}`;
    const before = `workflow QUANTIFY {
    take:
    reads
    transcriptome

    main:
    INDEX(transcriptome)
    TRIM(reads)
}`;
    // The step removed: what else reads its output isn't on the canvas.
    expect(patchWorkflow(original, before, before.replace("    INDEX(transcriptome)\n", ""))).toBeNull();
    // Nothing else reads it: the step goes.
    expect(patchWorkflow(original.replace(/\n    log.info .*/, ""), before, before.replace("    INDEX(transcriptome)\n", ""))).toBe(
      original.replace(/\n    log.info .*/, "").replace("    index = INDEX(transcriptome)\n", ""),
    );
  });
});
