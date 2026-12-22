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
});
