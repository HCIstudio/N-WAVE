import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { NodeData } from "../components/nodes/BaseNode";
import { changedConfig, type ImportedSource, preserveSource, preservedConfig, readImportedSource, withoutNwaveParts } from "./preservedSource";

// The generator stands in by a node that holds the script it "writes" for the canvas.
const canvas = (script: string): { nodes: Node<NodeData>[]; edges: Edge[] } => ({
  nodes: [{ id: "script", type: "process", position: { x: 0, y: 0 }, data: { label: "script", script } as NodeData }],
  edges: [],
});
const generate = (nodes: Node<NodeData>[]) => String((nodes[0]?.data as { script?: string } | undefined)?.script ?? "");

const MAIN = `include { FETCH } from './subworkflows/local/fetch'
include { REPORT } from './modules/local/report'

params.input = null

workflow {
    // Fetch the runs
    FETCH ( params.input )
    REPORT(FETCH.out.tsv)
}
`;

const FETCH = `include { RUNINFO } from '../../modules/local/runinfo'

workflow FETCH {
    take:
    ids     // channel: ids

    main:
    // The run information
    RUNINFO ( ids )

    emit:
    tsv = RUNINFO.out.tsv
}
`;

// What N-WAVE writes for the canvas as imported.
const GENERATED = `process RUNINFO {
    input:
    val id
    output:
    path "*.tsv", emit: tsv
    script:
    "touch x.tsv"
}

process REPORT {
    input:
    path tsv
    script:
    "cat $tsv"
}

workflow FETCH {
    take:
    ch_input

    main:
    RUNINFO(ch_input)

    emit:
    tsv = RUNINFO.out.tsv
}

workflow {
    FETCH(params.input)
    REPORT(FETCH.out.tsv)
}
`;

const imported = (script = GENERATED, files: Record<string, string> = {}): ImportedSource => ({
  version: 1,
  main: "main.nf",
  files: { "main.nf": MAIN, "subworkflows/local/fetch/main.nf": FETCH, "nextflow.config": "params.input = null\n", ...files },
  groups: { FETCH: { file: "subworkflows/local/fetch/main.nf", name: "FETCH", call: "FETCH" } },
  canvas: canvas(script),
});

const preserve = (source: ImportedSource, script: string) => {
  const { nodes, edges } = canvas(script);
  return preserveSource(source, nodes, edges, generate);
};

describe("preserveSource", () => {
  it("writes the project as it was when nothing was edited", () => {
    const project = preserve(imported(), GENERATED);
    expect(project).not.toBeNull();
    expect(withoutNwaveParts(project?.script ?? "")).toBe(MAIN.trimEnd());
    expect(project?.files["subworkflows/local/fetch/main.nf"]).toBe(FETCH);
    expect(project?.rewritten).toEqual([]);
    expect(project?.patched).toEqual([]);
  });

  it("writes N-WAVE's layout into the main script, outside its code, and in its config block only what the canvas changed", () => {
    const withConfig = (config: string) => `/* N-WAVE_NEXTFLOW_CONFIG\n${config}\n*/\n\n${GENERATED}\n// N-WAVE layout: x 1,2`;
    const settings = "process {\n    withName: 'RUNINFO' {\n        publishDir = [path: 'runinfo']\n    }\n}";
    const unchanged = preserve(imported(withConfig(settings)), withConfig(settings));
    expect(unchanged?.script.startsWith(MAIN.trimEnd())).toBe(true);
    expect(unchanged?.script).toContain("// N-WAVE layout: x 1,2");
    // N-WAVE's own settings for the project's steps stay out: a run adds the block to the project's config.
    expect(unchanged?.script).not.toContain("N-WAVE_NEXTFLOW_CONFIG");
    expect(unchanged?.config.current).toBe(settings);
    const edited = preserve(imported(withConfig(settings)), withConfig(settings.replace("    }\n}", "        cpus = 2\n    }\n}")));
    expect(edited?.script).toContain("/* N-WAVE_NEXTFLOW_CONFIG\nprocess {\n    withName: 'RUNINFO' {\n        cpus = 2\n    }\n}\n*/");
  });

  it("makes an edit inside a subworkflow in its file, and nowhere else", () => {
    const edited = GENERATED.replace("    RUNINFO(ch_input)\n", "    RUNINFO(ch_input)\n    ch_seen = ch_input.view()\n");
    const project = preserve(imported(), edited);
    expect(project?.patched).toEqual(["FETCH"]);
    expect(project?.rewritten).toEqual([]);
    expect(project?.files["subworkflows/local/fetch/main.nf"]).toBe(FETCH.replace("    RUNINFO ( ids )\n", "    RUNINFO ( ids )\n    ch_seen = ids.view()\n"));
    expect(withoutNwaveParts(project?.script ?? "")).toBe(MAIN.trimEnd());
  });

  it("writes an edited process where it was defined", () => {
    const runinfo = `process RUNINFO {\n    input:\n    val id\n    output:\n    path "*.tsv", emit: tsv\n    script:\n    "touch x.tsv"\n}\n`;
    const source = imported(GENERATED, { "modules/local/runinfo.nf": runinfo });
    const project = preserve(source, GENERATED.replace('"touch x.tsv"', '"touch y.tsv"'));
    expect(project?.files["modules/local/runinfo.nf"]).toContain('"touch y.tsv"');
    expect(project?.files["subworkflows/local/fetch/main.nf"]).toBe(FETCH);
  });

  it("puts a new process into a module of its own and includes it", () => {
    const added = GENERATED.replace(
      "workflow FETCH {",
      `process SUMMARY {\n    input:\n    path tsv\n    script:\n    "wc -l $tsv"\n}\n\nworkflow FETCH {`,
    ).replace("    REPORT(FETCH.out.tsv)\n", "    REPORT(FETCH.out.tsv)\n    SUMMARY(FETCH.out.tsv)\n");
    const project = preserve(imported(), added);
    expect(project?.files["modules/local/summary/main.nf"]).toContain("process SUMMARY");
    expect(project?.script).toContain("include { SUMMARY } from './modules/local/summary/main'");
    expect(project?.script).toContain("    SUMMARY(FETCH.out.tsv)");
    expect(project?.files["subworkflows/local/fetch/main.nf"]).toBe(FETCH);
  });

  it("includes a step now called elsewhere from where the project includes it", () => {
    // (The module is outside the project's files, as nf-core's are.)
    const source = imported(GENERATED, { "subworkflows/local/fetch/main.nf": FETCH.replace("'../../modules/", "'../../../modules/") });
    const project = preserve(source, GENERATED.replace("    REPORT(FETCH.out.tsv)\n", "    REPORT(FETCH.out.tsv)\n    RUNINFO(params.input)\n"));
    expect(project?.script).toContain("include { RUNINFO } from './modules/local/runinfo'");
    expect(Object.keys(project?.files ?? {}).some((path) => path.startsWith("modules/local/runinfo/"))).toBe(false);
  });

  it("adds a helper N-WAVE writes once the code calls it", () => {
    const helper = "def filesOf(item) {\n    item instanceof List ? item[1] : item\n}\n\n";
    const project = preserve(imported(helper + GENERATED), helper + GENERATED.replace("    REPORT(FETCH.out.tsv)\n", "    REPORT(FETCH.out.tsv.map { filesOf(it) })\n"));
    expect(project?.script).toContain("def filesOf(item) {");
    expect(project?.script).toContain("REPORT(FETCH.out.tsv.map { filesOf(it) })");
  });

  it("includes a step called again under another name from the process it copies", () => {
    const runinfo = `process RUNINFO {\n    input:\n    val id\n    output:\n    path "*.tsv", emit: tsv\n    script:\n    "touch x.tsv"\n}\n`;
    const source = imported(GENERATED, { "modules/local/runinfo.nf": runinfo });
    const again = GENERATED.replace("process REPORT {", `${runinfo.replace("process RUNINFO", "process RUNINFO_2")}\nprocess REPORT {`).replace(
      "    REPORT(FETCH.out.tsv)\n",
      "    REPORT(FETCH.out.tsv)\n    RUNINFO_2(params.input)\n",
    );
    const project = preserve(source, again);
    expect(project?.script).toContain("include { RUNINFO as RUNINFO_2 } from './modules/local/runinfo'");
    expect(Object.keys(project?.files ?? {})).not.toContain("modules/local/runinfo_2/main.nf");
  });

  it("keeps a subworkflow as written when only the order N-WAVE writes its takes in changed", () => {
    const two = (takes: string, call: string, extra = "") =>
      GENERATED.replace("    take:\n    ch_input\n", `    take:\n${takes}\n`)
        .replace("    RUNINFO(ch_input)\n", `    RUNINFO(ch_input)\n    ch_seen = ch_other.view()\n${extra}`)
        .replace("FETCH(params.input)", call);
    const source = imported(two("    ch_input\n    ch_other", "FETCH(params.input, channel.of(1))"));
    // A step that used `ch_input` first went: N-WAVE now writes `ch_other` first.
    const project = preserve(source, two("    ch_other\n    ch_input", "FETCH(channel.of(1), params.input)", "    ch_extra = ch_input.view()\n"));
    expect(project?.rewritten).toEqual([]);
    expect(withoutNwaveParts(project?.script ?? "")).toBe(MAIN.trimEnd());
  });

  it("writes a new parameter into the script's `params { }` block (Nextflow takes one)", () => {
    const block = "params {\n    input: Path?\n    count: Integer = 1\n}\n\n";
    const main = MAIN.replace("params.input = null\n\n", block);
    const source = imported(block + GENERATED, { "main.nf": main });
    const project = preserve(source, block.replace("params {\n", "params {\n    title = 'x'\n") + GENERATED);
    expect(project?.script).toContain("params {\n    title = 'x'\n    input: Path?\n    count: Integer = 1\n}\n");
    expect(project?.script.match(/^params \{/gm)).toHaveLength(1);
    expect(project?.rewritten).toEqual([]);
  });

  it("keeps a subworkflow as written when the steps that feed it are others, whose names its takes get", () => {
    // N-WAVE names takes after the steps that feed them, and orders them by it: another step, other takes.
    const step = (name: string) => `process ${name} {\n    output:\n    path "x", emit: ids\n    path "y", emit: extra\n    script:\n    "touch x y"\n}\n\n`;
    const fed = (name: string, takes: string[]) => {
      const [ids, extra] = [`ch_${name.toLowerCase()}_ids`, `ch_${name.toLowerCase()}_extra`];
      return (step(name) + GENERATED)
        .replace("    take:\n    ch_input\n", `    take:\n${takes.map((take) => `    ch_${name.toLowerCase()}_${take}`).join("\n")}\n`)
        .replace("    RUNINFO(ch_input)\n", `    RUNINFO(${ids})\n    ch_seen = ${extra}.view()\n`)
        .replace("    FETCH(params.input)\n", `    ${name}()\n    FETCH(${takes.map((take) => `${name}.out.${take}`).join(", ")})\n`);
    };
    const written = FETCH.replace("    ids     // channel: ids\n", "    ids     // channel: ids\n    extra\n").replace("    RUNINFO ( ids )\n", "    RUNINFO ( ids )\n    seen = extra.view()\n");
    const main = `include { LIST } from './modules/local/list'\n${MAIN.replace("    FETCH ( params.input )\n", "    LIST ()\n    FETCH ( LIST.out.ids, LIST.out.extra )\n")}`;
    const source = imported(fed("LIST", ["ids", "extra"]), { "main.nf": main, "subworkflows/local/fetch/main.nf": written, "modules/local/list.nf": step("LIST") });
    const project = preserve(source, fed("SEARCH", ["extra", "ids"]));
    expect(project?.rewritten).toEqual([]);
    expect(project?.files["subworkflows/local/fetch/main.nf"]).toBe(written);
    expect(project?.script).toMatch(/FETCH \( SEARCH\.out\.ids, SEARCH\.out\.extra \)/);
  });

  it("keeps a renamed group's subworkflow as written, included by the new name from where it was", () => {
    const renamed = GENERATED.replace("workflow FETCH {", "workflow FETCH_ALL {").replace(/FETCH\(params\.input\)/, "FETCH_ALL(params.input)").replace("FETCH.out.tsv", "FETCH_ALL.out.tsv");
    const project = preserve(imported(), renamed);
    expect(project?.rewritten).toEqual([]);
    expect(project?.files["subworkflows/local/fetch/main.nf"]).toBe(FETCH);
    expect(withoutNwaveParts(project?.script ?? "")).toBe(
      MAIN.trimEnd()
        .replace("include { FETCH } from './subworkflows/local/fetch'", "include { FETCH as FETCH_ALL } from './subworkflows/local/fetch'")
        .replace("FETCH ( params.input )", "FETCH_ALL ( params.input )")
        .replace("FETCH.out.tsv", "FETCH_ALL.out.tsv"),
    );
  });

  it("rewrites a subworkflow whose takes change, and its caller", () => {
    const edited = GENERATED.replace("    take:\n    ch_input\n", "    take:\n    ch_input\n    ch_other\n").replace("FETCH(params.input)", "FETCH(params.input, channel.of(1))");
    const project = preserve(imported(), edited);
    expect(project?.rewritten.sort()).toEqual(["", "FETCH"]);
    expect(project?.files["subworkflows/local/fetch/main.nf"]).toContain("ch_other");
    expect(project?.script).toContain("FETCH(params.input, channel.of(1))");
  });

  it("gives an edited copy of a shared subworkflow a file of its own", () => {
    const sharedMain = `include { FETCH } from './subworkflows/local/fetch'
include { FETCH as FETCH_AGAIN } from './subworkflows/local/fetch'
include { OUTER } from './subworkflows/local/outer'

workflow {
    FETCH ( params.input )
    OUTER ( params.input )
}
`;
    const outer = `include { FETCH as FETCH_AGAIN } from '../fetch'

workflow OUTER {
    take:
    ids

    main:
    FETCH_AGAIN ( ids )
}
`;
    const generated = (extra: string) => `workflow FETCH {
    take:
    ch_input

    main:
    RUNINFO(ch_input)

    emit:
    tsv = RUNINFO.out.tsv
}

workflow FETCH_AGAIN {
    take:
    ch_input

    main:
    RUNINFO(ch_input)${extra}

    emit:
    tsv = RUNINFO.out.tsv
}

workflow OUTER {
    take:
    ch_input

    main:
    FETCH_AGAIN(ch_input)
}

workflow {
    FETCH(params.input)
    OUTER(params.input)
}
`;
    const source: ImportedSource = {
      ...imported(generated("")),
      files: { "main.nf": sharedMain, "subworkflows/local/fetch/main.nf": FETCH, "subworkflows/local/outer/main.nf": outer },
      groups: {
        FETCH: { file: "subworkflows/local/fetch/main.nf", name: "FETCH", call: "FETCH" },
        FETCH_AGAIN: { file: "subworkflows/local/fetch/main.nf", name: "FETCH", call: "FETCH_AGAIN" },
        OUTER: { file: "subworkflows/local/outer/main.nf", name: "OUTER", call: "OUTER" },
      },
    };
    const project = preserve(source, generated("\n    ch_seen = ch_input.view()"));
    expect(project?.patched).toEqual(["FETCH_AGAIN"]);
    expect(project?.files["subworkflows/local/fetch/main.nf"]).toBe(FETCH);
    const copy = project?.files["subworkflows/local/fetch_again/main.nf"] ?? "";
    expect(copy).toContain("workflow FETCH_AGAIN {");
    expect(copy).toContain("    ch_seen = ids.view()");
    // At the same depth as the original, its includes read the same.
    expect(copy).toContain("include { RUNINFO } from '../../modules/local/runinfo'");
    expect(project?.files["subworkflows/local/outer/main.nf"]).toContain("include { FETCH_AGAIN } from '../fetch_again/main'");
    expect(project?.files["subworkflows/local/outer/main.nf"]).not.toContain("FETCH as FETCH_AGAIN");
  });

  describe("never includes from a file that includes the one written (Nextflow refuses a circle)", () => {
    it("writes a function an edited subworkflow now calls into its file", () => {
      const helpers = "def filesOf(item) {\n    unwrap(item)\n}\n\ndef unwrap(item) {\n    item instanceof List ? item[1] : item\n}\n\n";
      const project = preserve(imported(), helpers + GENERATED.replace("    RUNINFO(ch_input)\n", "    ch_files = ch_input.map { filesOf(it) }\n    RUNINFO(ch_files)\n"));
      const fetch = project?.files["subworkflows/local/fetch/main.nf"] ?? "";
      expect(fetch).toContain("def filesOf(item) {");
      expect(fetch).toContain("def unwrap(item) {");
      expect(fetch).not.toMatch(/from '[^']*main'/);
      expect(withoutNwaveParts(project?.script ?? "")).toBe(MAIN.trimEnd());
    });

    it("copies a function of the main script, and a process into a module", () => {
      const source = imported(GENERATED, {
        "main.nf": `${MAIN}\ndef tidy(name) {\n    name.trim()\n}\n\nprocess COUNT {\n    input:\n    val id\n    script:\n    "echo $id"\n}\n`,
      });
      const project = preserve(source, GENERATED.replace("    RUNINFO(ch_input)\n", "    RUNINFO(ch_input)\n    COUNT(ch_input.map { tidy(it) })\n"));
      const fetch = project?.files["subworkflows/local/fetch/main.nf"] ?? "";
      expect(fetch).toContain("def tidy(name) {");
      expect(fetch).toContain("include { COUNT } from '../../../modules/local/count/main'");
      expect(project?.files["modules/local/count/main.nf"]).toContain("process COUNT {");
    });

    it("writes a new workflow of a one-file script's steps into that file", () => {
      const process = (name: string) => `process ${name} {\n    input:\n    val id\n    output:\n    val id, emit: id\n    script:\n    "true"\n}\n`;
      const steps = `${process("ONE")}\n${process("TWO")}\n`;
      const script = `${steps}workflow {\n    ONE(params.input)\n    TWO(ONE.out.id)\n}\n`;
      const source: ImportedSource = { version: 1, main: "main.nf", files: { "main.nf": script }, groups: {}, canvas: canvas(script) };
      const project = preserve(source, `${steps}workflow PAIR {\n    take:\n    ch_input\n\n    main:\n    ONE(ch_input)\n    TWO(ONE.out.id)\n}\n\nworkflow {\n    PAIR(params.input)\n}\n`);
      expect(Object.keys(project?.files ?? {})).toEqual([]);
      expect(project?.script).toContain("workflow PAIR {");
      expect(project?.script).toContain("    PAIR(params.input)");
      expect(project?.script).not.toContain("include {");
    });
  });

  it("can't keep a project whose main script is in a folder", () => {
    const source = { ...imported(), main: "workflows/main.nf", files: { "workflows/main.nf": MAIN } };
    expect(preserve(source, GENERATED)).toBeNull();
  });
});

describe("config as written", () => {
  it("lists only the settings that changed, in their block", () => {
    const before = "process {\n    cpus = 1\n    memory = '2 GB'\n}\nparams.depth = 3";
    const now = "process {\n    cpus = 4\n    memory = '2 GB'\n}\nparams.depth = 3\nparams.extra = true";
    expect(changedConfig(before, now)).toBe("process {\n    cpus = 4\n}\nparams.extra = true");
    expect(changedConfig(before, before)).toBe("");
  });

  it("lists only what changed in a process selector's block, not N-WAVE's own settings for it", () => {
    const publish = "        publishDir = [\n          path: { \"${params.outdir}/fastqdl\" },\n          mode: 'copy'\n        ]";
    const before = `process {\n    withName: 'FASTQDL' {\n${publish}\n    }\n    withName: 'MULTIQC' {\n        cpus = 2\n    }\n}`;
    const now = `process {\n    withName: 'FASTQDL' {\n${publish}\n        cpus = 3\n    }\n    withName: 'MULTIQC' {\n        cpus = 2\n    }\n}`;
    expect(changedConfig(before, now)).toBe("process {\n    withName: 'FASTQDL' {\n        cpus = 3\n    }\n}");
  });

  it("keeps the project's nextflow.config and adds N-WAVE's changes after it", () => {
    const config = preservedConfig(imported(), { imported: "process.cpus = 1", current: "process.cpus = 2" }, "process.errorStrategy = 'retry'");
    expect(config).toBe("params.input = null\n\n// Settings changed in N-WAVE\nprocess.cpus = 2\n\n// From N-WAVE's execution settings\nprocess.errorStrategy = 'retry'\n");
    expect(preservedConfig(imported(), { imported: "a = 1", current: "a = 1" }, "")).toBe("params.input = null\n");
  });
});

describe("readImportedSource", () => {
  it("reads what the import kept, and nothing else", () => {
    const source = imported();
    expect(readImportedSource(new TextEncoder().encode(JSON.stringify(source)))?.main).toBe("main.nf");
    expect(readImportedSource(new TextEncoder().encode("{}"))).toBeNull();
    expect(readImportedSource(new TextEncoder().encode("not json"))).toBeNull();
    expect(readImportedSource(undefined)).toBeNull();
  });
});
