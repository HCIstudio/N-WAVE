import { describe, expect, it } from "vitest";
import { generateNextflowScript } from "../../generators/core/generateNextflowScript";
import catalog from "../../registry/nfcore/catalog.json";
import { registerDynamicNodeDefinitions } from "../../registry/nodeDefinitions";
import { findExtraConnections } from "../../registry/portArity";
import { expandWorkflows } from "./expandWorkflows";
import { importNextflowScript, type NfCoreCatalogForImport, splitArguments } from "./importScript";
import { bracedStepCalls, closureParameterAt, hoistStepCalls, stepVariables, joinOutputReferences, maskSource, splitWorkflowStatements } from "./nextflowSource";

const process = (name: string, output = "out.txt") =>
  `process ${name} {\n    input:\n    path x\n    output:\n    path "${output}", emit: result\n    script:\n    "touch ${output}"\n}\n`;

// A pipeline as nf-core lays one out: main.nf calls a workflow in workflows/,
// which calls a subworkflow in subworkflows/local/, which runs modules.
const project: Record<string, string> = {
  "main.nf": [
    "include { PIPELINE } from './workflows/pipeline'",
    "workflow {",
    "    ch_input = channel.fromPath(params.input)",
    "    PIPELINE(ch_input)",
    "    PIPELINE.out.report.view()",
    "}",
    "",
  ].join("\n"),
  "workflows/pipeline.nf": [
    "include { PREPARE } from '../subworkflows/local/prepare'",
    "include { REPORT } from '../modules/local/report'",
    "workflow PIPELINE {",
    "    take:",
    "    reads",
    "    main:",
    "    ch_versions = channel.empty()",
    "    PREPARE(reads)",
    "    ch_versions = ch_versions.mix(PREPARE.out.versions)",
    "    REPORT(PREPARE.out.cleaned)",
    "    emit:",
    "    report = REPORT.out.result",
    "    versions = ch_versions",
    "}",
    "",
  ].join("\n"),
  "subworkflows/local/prepare.nf": [
    "include { TRIM } from '../../modules/local/trim'",
    "include { CLEAN } from '../../modules/local/clean'",
    "workflow PREPARE {",
    "    take:",
    "    reads",
    "    main:",
    "    ch_versions = channel.empty()",
    "    TRIM(reads)",
    "    CLEAN(TRIM.out.result)",
    "    emit:",
    "    cleaned = CLEAN.out.result",
    "    versions = ch_versions",
    "}",
    "",
  ].join("\n"),
  "modules/local/trim.nf": process("TRIM", "trimmed.txt"),
  "modules/local/clean.nf": process("CLEAN", "clean.txt"),
  "modules/local/report.nf": process("REPORT", "report.txt"),
};

describe("expandWorkflows", () => {
  const expanded = expandWorkflows(project["main.nf"], { files: project, path: "main.nf" });

  it("writes each call of the project's own workflows out as the steps they run", () => {
    expect(expanded.expanded).toEqual(expect.arrayContaining(["PIPELINE", "PREPARE"]));
    expect(expanded.source).toMatch(/TRIM\(ch_input\)/);
    expect(expanded.source).toMatch(/CLEAN\(TRIM\.out\.result\)/);
    expect(expanded.source).toMatch(/REPORT\(CLEAN\.out\.result\)/);
    // What the caller read from the workflow is now what the workflow emitted.
    expect(expanded.source).toMatch(/REPORT\.out\.result\.view\(\)/);
    expect(expanded.source).not.toMatch(/PIPELINE\s*\(/);
  });

  it("includes the steps from where the script is", () => {
    expect(expanded.source).toContain("include { TRIM } from './modules/local/trim'");
    expect(expanded.source).toContain("include { REPORT } from './modules/local/report'");
  });

  it("tells apart names that would clash in one workflow", () => {
    // Both workflows have their own ch_versions.
    expect(expanded.source).toMatch(/ch_versions_prepare = channel\.empty\(\)/);
  });

  it("groups each workflow's steps, a workflow it calls in its own group", () => {
    expect(expanded.groups.get("TRIM")).toBe("PREPARE");
    expect(expanded.groups.get("CLEAN")).toBe("PREPARE");
    // PIPELINE calls PREPARE: its own steps are in its group, PREPARE's group in it.
    expect(expanded.groups.get("REPORT")).toBe("PIPELINE");
    expect(expanded.groupParents.get("PREPARE")).toEqual(["PIPELINE"]);
    expect(expanded.groupParents.get("PIPELINE")).toEqual([]);
  });

  it("includes a function the written-out code calls only inside a string", () => {
    const files = {
      "main.nf": ["include { INIT } from './subworkflows/local/init'", "workflow {", "    INIT()", "}", ""].join("\n"),
      "subworkflows/local/init.nf": [
        "include { getWorkflowVersion } from 'plugin/nf-core-utils'",
        "workflow INIT {",
        "    main:",
        "    if (params.version) {",
        '        log.info("${workflow.manifest.name} ${getWorkflowVersion()}")',
        "    }",
        "}",
        "",
      ].join("\n"),
    };
    const written = expandWorkflows(files["main.nf"], { files, path: "main.nf" });
    expect(written.source).toContain("${getWorkflowVersion()}");
    expect(written.source).toContain("include { getWorkflowVersion } from 'plugin/nf-core-utils'");
  });

  it("keeps a take an event handler reads as a variable, as Nextflow's handlers can't read params", () => {
    const files = {
      "main.nf": [
        "include { COMPLETION } from './completion'",
        "workflow {",
        "    COMPLETION(params.email, params.outdir)",
        "}",
        "",
      ].join("\n"),
      "completion.nf": [
        "workflow COMPLETION {",
        "    take:",
        "    email",
        "    outdir",
        "    main:",
        "    log.info(outdir)",
        "    workflow.onComplete {",
        "        if (email) {",
        '            log.info("mail to ${email}")',
        "        }",
        "    }",
        "}",
        "",
      ].join("\n"),
    };
    const written = expandWorkflows(files["main.nf"], { files, path: "main.nf" });
    expect(written.source).toMatch(/\bemail\w* = params\.email\b/);
    expect(written.source).toContain("log.info(params.outdir)");
    expect(written.source).not.toMatch(/onComplete[\s\S]*params\.email/);
  });

  it("brings a function's Groovy imports and plugin includes along with it", () => {
    const files = {
      "main.nf": [
        "include { versionsOf } from './lib/utils'",
        "workflow {",
        "    channel.fromPath(params.versions).map { versionsOf(it) }.view()",
        "}",
        "",
      ].join("\n"),
      "lib/utils.nf": [
        "import org.yaml.snakeyaml.Yaml",
        "include { validate } from 'plugin/nf-schema'",
        "",
        "def versionsOf(file) {",
        "    validate([:], 'schema.json')",
        "    new Yaml().load(file.text)",
        "}",
        "",
      ].join("\n"),
    };
    const imported = importNextflowScript(files["main.nf"], { files, path: "main.nf" });
    const script = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(script).toContain("import org.yaml.snakeyaml.Yaml");
    expect(script.match(/include \{ validate \} from 'plugin\/nf-schema'/g)).toHaveLength(1);
    expect(script.indexOf("import org.yaml.snakeyaml.Yaml")).toBeLessThan(script.indexOf("def versionsOf"));
  });

  it("defines a function two files name alike under the name the script calls it", () => {
    const files = {
      "main.nf": [
        "include { A } from './a'",
        "include { B } from './b'",
        "workflow {",
        "    A(channel.of(1))",
        "    B(channel.of(2))",
        "}",
        "",
      ].join("\n"),
      "a.nf": ["def keyOf(x) {", "    x + 1", "}", "", "workflow A {", "    take:", "    ch", "    main:", "    ch.map { keyOf(it) }.view()", "}", ""].join("\n"),
      "b.nf": ["def keyOf(x) {", "    x * 2", "}", "", "workflow B {", "    take:", "    ch", "    main:", "    ch.map { keyOf(it) }.view()", "}", ""].join("\n"),
    };
    const imported = importNextflowScript(files["main.nf"], { files, path: "main.nf" });
    const script = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    const called = [...script.matchAll(/\b(keyOf\w*)\(it\)/g)].map((match) => match[1]);
    expect(new Set(called).size).toBe(2);
    for (const name of called) expect(script).toMatch(new RegExp(`def ${name}\\(x\\)`));
  });

  it("writes out a subworkflow called inside an expression, or with one output picked", () => {
    const files = {
      "main.nf": [
        "include { TRIM } from './trim'",
        "include { COUNT } from './count'",
        "workflow {",
        "    ch_trimmed = TRIM(channel.of(1)).reads.map { it * 2 }",
        "    ch_counted = COUNT(ch_trimmed).counts",
        "    ch_counted.view()",
        // As nf-core/ampliseq writes it: the call on the lines after the `=`.
        "    ch_again =",
        "        COUNT (",
        "            ch_counted",
        "        ).counts",
        "    ch_again.view()",
        "}",
        "",
      ].join("\n"),
      "trim.nf": ["workflow TRIM {", "    take:", "    ch", "    main:", "    ch_out = ch.map { it + 1 }", "    emit:", "    reads = ch_out", "}", ""].join("\n"),
      "count.nf": ["workflow COUNT {", "    take:", "    ch", "    main:", "    ch_n = ch.count()", "    emit:", "    counts = ch_n", "}", ""].join("\n"),
    };
    const written = expandWorkflows(files["main.nf"], { files, path: "main.nf" });
    expect(written.expanded.sort()).toEqual(["COUNT", "COUNT", "TRIM"]);
    expect(written.source).not.toMatch(/\b(?:TRIM|COUNT)\s*\(/);
    expect(written.source).toMatch(/ch_trimmed = \S+\.map \{ it \* 2 \}/);
  });

  it("writes out a subworkflow whose result is kept whole and read by its outputs' names", () => {
    const files = {
      "main.nf": [
        "include { TRIM } from './trim'",
        "workflow {",
        "    ch_trim =",
        "        TRIM (",
        "            channel.of(1)",
        "        )",
        "    // the reads",
        "    ch_trim.reads.view()",
        "    ch_trim.logs.view()",
        "}",
        "",
      ].join("\n"),
      "trim.nf": ["workflow TRIM {", "    take:", "    ch", "    main:", "    ch_out = ch.map { it + 1 }", "    emit:", "    reads = ch_out", "    logs = ch", "}", ""].join("\n"),
    };
    const written = expandWorkflows(files["main.nf"], { files, path: "main.nf" });
    expect(written.expanded).toEqual(["TRIM"]);
    expect(written.source).not.toMatch(/ch_trim\s*=\s*(?:\n|$)/);
    expect(written.source).not.toMatch(/\bch_trim\b/);
    expect(written.source).toMatch(/\.view\(\)[\s\S]*\.view\(\)/);
  });

  it("reads an output by name from a call's result kept whole", () => {
    const script = [
      "process SPLIT {",
      "    input:",
      "    path x",
      "    output:",
      "    path 'a.txt', emit: first",
      "    path 'b.txt', emit: second",
      "    script:",
      "    \"split $x\"",
      "}",
      "",
      "workflow {",
      "    parts = SPLIT(channel.fromPath(params.input))",
      "    ch_both = parts.second.mix(parts.first)",
      "    ch_both.view()",
      "}",
      "",
    ].join("\n");
    const imported = importNextflowScript(script);
    const written = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(written).toMatch(/SPLIT\.out\.second\.mix\(SPLIT\.out\.first\)/);
    expect(written).not.toMatch(/\.out\.\w+\.(?:first|second)\b/);
  });

  it("leaves a workflow whole when asked", () => {
    const kept = expandWorkflows(project["main.nf"], { files: project, path: "main.nf", keepsWhole: (name) => name === "PREPARE" });
    expect(kept.source).toMatch(/PREPARE\(ch_input\)/);
    expect(kept.expanded).not.toContain("PREPARE");
  });

  it("imports as steps, each called step a node, connected as the code says", () => {
    const imported = importNextflowScript(project["main.nf"], { files: project, path: "main.nf" });
    const labels = imported.nodes.map((node) => String(node.data.label));
    expect(labels).toEqual(expect.arrayContaining(["TRIM", "CLEAN", "REPORT"]));
    expect(labels).not.toContain("PIPELINE");
    const label = (id: string) => imported.nodes.find((node) => node.id === id)?.data.label;
    const links = imported.edges.map((edge) => `${label(edge.source)} -> ${label(edge.target)}`);
    expect(links).toEqual(expect.arrayContaining(["TRIM -> CLEAN", "CLEAN -> REPORT"]));
    expect(imported.nodes.find((node) => node.data.label === "TRIM")?.data.group).toBe("PREPARE");
    expect(imported.warnings.filter((warning) => /wasn't imported/.test(warning))).toEqual([]);
  });
});

describe("group subworkflows (#314)", () => {
  it("off: the same steps, without groups", () => {
    const grouped = importNextflowScript(project["main.nf"], { files: project, path: "main.nf" });
    const flat = importNextflowScript(project["main.nf"], { files: project, path: "main.nf", groupSubworkflows: false });
    expect(flat.nodes.some((node) => node.data.group)).toBe(false);
    const labels = (nodes: typeof flat.nodes) => nodes.map((node) => String(node.data.label)).sort();
    expect(labels(flat.nodes)).toEqual(labels(grouped.nodes));
    expect(flat.edges).toHaveLength(grouped.edges.length);
  });

  it("opens a large pipeline with its groups unfolded", () => {
    const steps = Array.from({ length: 61 }, (_, index) => `STEP_${index}`);
    const script = [
      ...steps.map((name) => process(name)),
      "workflow MANY {",
      "    take:",
      "    reads",
      "    main:",
      ...steps.map((name, index) => `    ${name}(${index === 0 ? "reads" : `${steps[index - 1]}.out.result`})`),
      "    emit:",
      `    result = ${steps[steps.length - 1]}.out.result`,
      "}",
      "workflow {",
      "    MANY(channel.fromPath(params.input))",
      "}",
      "",
    ].join("\n");
    const imported = importNextflowScript(script);
    const members = imported.nodes.filter((node) => node.data.group === "MANY");
    expect(members.length).toBeGreaterThanOrEqual(steps.length);
    expect(imported.nodes.some((node) => node.data.groupFolded)).toBe(false);
  });
});

describe("joinOutputReferences", () => {
  it("reads an output reference split over lines as one", () => {
    expect(joinOutputReferences("FOO(STEP\n    .out\n    .bam)")).toBe("FOO(STEP.out.bam)");
    expect(joinOutputReferences("ch = STEP.out\n    .bam\n    .map { it }")).toBe("ch = STEP.out.bam\n    .map { it }");
  });
});

describe("hoistStepCalls", () => {
  const steps = new Set(["TRIM", "ALIGN"]);
  const hoist = (code: string) => hoistStepCalls(code, (name) => steps.has(name));
  it("calls a step used inside an expression first, then reads its output", () => {
    expect(hoist("ch = channel.empty().mix(TRIM(reads).reads)")).toBe("TRIM(reads)\nch = channel.empty().mix(TRIM.out.reads)");
    expect(hoist("ch_bam = ALIGN(TRIM(reads).reads).bam")).toBe("TRIM(reads)\nch_bam = ALIGN(TRIM.out.reads).bam");
  });
  it("leaves calls that are their own statement, and conditional ones", () => {
    expect(hoist("TRIM(reads)")).toBe("TRIM(reads)");
    expect(hoist("ch = params.trim ? TRIM(reads).reads : reads")).toBe("ch = params.trim ? TRIM(reads).reads : reads");
  });
});

describe("bracedStepCalls", () => {
  const steps = new Set(["INDEX"]);
  const braced = (code: string) => bracedStepCalls(code, (name) => steps.has(name));
  it("writes a step called with its argument in braces as a call", () => {
    expect(braced("    INDEX {\n        ch_bam.single_end\n    }\n    x = 1")).toBe("    INDEX(ch_bam.single_end)\n    x = 1");
  });
  it("leaves closures, blocks of statements and what isn't a step", () => {
    expect(braced("INDEX { meta, bam -> bam }")).toBe("INDEX { meta, bam -> bam }");
    expect(braced("INDEX {\n    a = 1\n    b\n}")).toBe("INDEX {\n    a = 1\n    b\n}");
    expect(braced("ch.map {\n    it\n}")).toBe("ch.map {\n    it\n}");
    expect(braced("OTHER {\n    x\n}")).toBe("OTHER {\n    x\n}");
  });
});

describe("stepVariables", () => {
  const steps = new Set(["ALIGN", "ALIGN_FAST"]);
  const read = (code: string) => stepVariables(code, (name) => steps.has(name));
  it("sets a variable per output read where the code keeps a step in a variable", () => {
    const code = [
      "    ch_out = null",
      "    if (params.fast) {",
      "        ALIGN_FAST(reads)",
      "        ch_out = ALIGN_FAST",
      "    } else {",
      "        ALIGN(reads)",
      "        ch_out = ALIGN",
      "    }",
      "    ch_bam = ch_out.out.bam",
      "    ch_log = ch_out.out.log.collect()",
    ].join("\n");
    expect(read(code)).toBe(
      [
        "    if (params.fast) {",
        "        ALIGN_FAST(reads)",
        "        ch_out_bam = ALIGN_FAST.out.bam",
        "        ch_out_log = ALIGN_FAST.out.log",
        "    } else {",
        "        ALIGN(reads)",
        "        ch_out_bam = ALIGN.out.bam",
        "        ch_out_log = ALIGN.out.log",
        "    }",
        "    ch_bam = ch_out_bam",
        "    ch_log = ch_out_log.collect()",
      ].join("\n"),
    );
  });
  it("leaves a variable read otherwise, or one that holds no step", () => {
    expect(read("ch_out = ALIGN\nOTHER(ch_out)")).toBe("ch_out = ALIGN\nOTHER(ch_out)");
    expect(read("ch_out = reads\nx = ch_out.out.bam")).toBe("ch_out = reads\nx = ch_out.out.bam");
  });
});

describe("a workflow called with its argument in braces, or with its emits taken apart", () => {
  const files: Record<string, string> = {
    "main.nf": [
      "include { PREPARE } from './prepare'",
      "workflow {",
      "    (trimmed, cleaned) = PREPARE(channel.fromPath(params.input))",
      "    trimmed.view()",
      "}",
      "",
    ].join("\n"),
    "prepare.nf": [
      "include { TRIM } from './trim'",
      "include { CLEAN } from './clean'",
      "workflow PREPARE {",
      "    take:",
      "    reads",
      "    main:",
      "    TRIM {",
      "        reads",
      "    }",
      "    CLEAN(TRIM.out.result)",
      "    emit:",
      "    trimmed = TRIM.out.result",
      "    cleaned = CLEAN.out.result",
      "}",
      "",
    ].join("\n"),
    "trim.nf": process("TRIM", "trimmed.txt"),
    "clean.nf": process("CLEAN", "clean.txt"),
  };
  it("writes the workflow out, and each emit to its variable", () => {
    const expanded = expandWorkflows(files["main.nf"], { files, path: "main.nf" });
    expect(expanded.expanded).toContain("PREPARE");
    expect(expanded.source).toMatch(/TRIM\(channel\.fromPath\(params\.input\)\)|TRIM\(reads\w*\)/);
    expect(expanded.source).toMatch(/trimmed = TRIM\.out\.result/);
    expect(expanded.source).toMatch(/cleaned = CLEAN\.out\.result/);
  });
  it("makes a step of each process", () => {
    const imported = importNextflowScript(files["main.nf"], { files, path: "main.nf", catalog: catalog as unknown as NfCoreCatalogForImport, groupSubworkflows: true });
    const steps = imported.nodes.filter((node) => node.type === "process").map((node) => node.data.label);
    expect(steps).toEqual(expect.arrayContaining(["TRIM", "CLEAN"]));
    const trim = imported.nodes.find((node) => node.data.label === "TRIM");
    const clean = imported.nodes.find((node) => node.data.label === "CLEAN");
    expect(imported.edges.some((edge) => edge.source === trim?.id && edge.target === clean?.id)).toBe(true);
  });
});

describe("nf-core includes", () => {
  it("are the component only when they name it: a function from its file is not a step", () => {
    const script = [
      "include { nfCoreLogo; UTILS_NFCORE_PIPELINE } from './subworkflows/nf-core/utils_nfcore_pipeline'",
      "workflow {",
      "    UTILS_NFCORE_PIPELINE([])",
      "    log.info nfCoreLogo(false)",
      "}",
      "",
    ].join("\n");
    const imported = importNextflowScript(script);
    expect(imported.nodes.map((node) => node.data.label)).not.toContain("nfCoreLogo");
  });
});

describe("a channel set in several places", () => {
  const script = [
    process("A", "a.txt"),
    process("B", "b.txt"),
    "process C {\n    input:\n    path v\n    script:\n    \"cat $v\"\n}",
    "workflow {",
    "    x = channel.fromPath(params.input)",
    "    ch_versions = channel.empty()",
    "    if (params.a) {",
    "        A(x)",
    "        ch_versions = ch_versions.mix(A.out.result)",
    "    }",
    "    if (params.b) {",
    "        B(x)",
    "        ch_versions = ch_versions.mix(B.out.result)",
    "    }",
    "    C(ch_versions.collect())",
    "}",
    "",
  ].join("\n");
  const imported = importNextflowScript(script);

  it("gives each of its nodes an id of its own", () => {
    const ids = imported.nodes.map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("is one connection where it is read, as the script reads one channel", () => {
    expect(findExtraConnections(imported.nodes, imported.edges)).toEqual([]);
  });
});

describe("channels mixed into one argument", () => {
  const script = [
    process("A", "a.txt"),
    process("B", "b.txt"),
    "process C {\n    input:\n    path '*'\n    path config\n    script:\n    \"ls\"\n}",
    "workflow {",
    "    x = channel.fromPath(params.input)",
    "    A(x)",
    "    B(x)",
    "    C(A.out.result.mix(B.out.result).collect(), params.config)",
    "}",
    "",
  ].join("\n");
  const imported = importNextflowScript(script);

  it("are one connection where they are read, as the script passes one channel", () => {
    const c = imported.nodes.find((node) => node.data.label === "C");
    const from = (id: string) => imported.edges.filter((edge) => edge.target === c?.id && edge.source === id);
    expect(from("n-a")).toHaveLength(1);
    expect(from("n-b")).toHaveLength(1);
    expect(findExtraConnections(imported.nodes, imported.edges)).toEqual([]);
  });
});

describe("code as nf-core pipelines write it", () => {
  it("reads a slashy regex that starts with a space as a string", () => {
    expect(maskSource('x = y.replaceFirst(/ +--hook_url +[^ ]+/, "")\n}')).toBe('x = y.replaceFirst(/                   /, "")\n}');
  });

  it("goes on with a statement past comment lines", () => {
    const statements = splitWorkflowStatements("    x = A.out.y\n        // drop the field\n        .map { it }\n    B(x)\n");
    expect(statements.map((statement) => statement.text)).toEqual(["x = A.out.y\n        // drop the field\n        .map { it }", "B(x)"]);
  });

  it("reads arguments without the comments after them", () => {
    expect(splitArguments("a,   // the reads\n  false, // make_index\n  [ [:], [] ]")).toEqual(["a", "false", "[ [:], [] ]"]);
  });

  it("tells a closure's own parameters apart from the variables outside", () => {
    const masked = maskSource("ch.map { meta, intervals -> [intervals] }\nC(intervals)");
    const isParameter = closureParameterAt(masked);
    expect(isParameter("intervals", masked.indexOf("[intervals]") + 1)).toBe(true);
    expect(isParameter("intervals", masked.lastIndexOf("intervals"))).toBe(false);
  });

  const subworkflow = [
    "workflow SPLIT {",
    "    take:",
    "    vcf",
    "    intervals",
    "    main:",
    "    tbi = vcf.map { meta, v -> [meta, v + '.tbi'] }",
    "    parts = vcf.branch { meta, _v ->",
    "        intervals: meta.num_intervals > 1",
    "        single: true",
    "    }",
    "    kept = parts.intervals.map { meta, v -> [meta, v, intervals] }",
    "    emit:",
    "    kept",
    "    tbi",
    "}",
    "",
  ].join("\n");
  const main = [
    "include { SPLIT } from './subworkflows/local/split'",
    "workflow {",
    "    ch_vcf = channel.fromPath(params.vcf).map { v -> [[id: v.simpleName], v] }",
    "    SPLIT(ch_vcf, channel.value(params.intervals))",
    "    SPLIT.out.kept.map { meta, v, tbi -> tbi }.view()",
    "}",
    "",
  ].join("\n");
  const expanded = expandWorkflows(main, { files: { "main.nf": main, "subworkflows/local/split.nf": subworkflow }, path: "main.nf" }).source;

  it("keeps branch labels and map keys as they are", () => {
    expect(expanded).toMatch(/^\s+intervals: meta\.num_intervals > 1$/m);
  });

  it("names a variable apart from closure parameters of that name", () => {
    // `tbi` is also what a closure calls its item's part: the variable gets a name of its own.
    expect(expanded).toMatch(/tbi_split = ch_vcf\.map/);
    expect(expanded).toContain("{ meta, v, tbi -> tbi }");
  });
});

describe("includes and functions from several files", () => {
  const util = [
    "def logColours(mono) { return [:] }",
    "def dashedLine(mono) { Map colors = logColours(mono)\n    return '---' }",
    "def citation() { Map colors = logColours(true)\n    return 'cite' }",
    "",
  ].join("\n");
  const main = [
    "include { dashedLine; citation } from './lib/util'",
    "include { samplesheetToList } from 'plugin/nf-schema'",
    "include { samplesheetToList } from 'plugin/nf-schema'",
    "workflow {",
    "    log.info dashedLine(true) + citation()",
    "    channel.fromList(samplesheetToList(params.input, 'schema.json')).view()",
    "}",
    "",
  ].join("\n");
  const imported = importNextflowScript(main, { files: { "main.nf": main, "lib/util.nf": util }, path: "main.nf" });
  const script = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");

  it("brings each function in once, however many need it", () => {
    expect(script.match(/def logColours\(/g)).toHaveLength(1);
    expect(script.match(/def dashedLine\(/g)).toHaveLength(1);
  });

  it("keeps each plugin include once", () => {
    expect(script.match(/include \{ samplesheetToList \}/g)).toHaveLength(1);
  });
});

// A workflow file's own top-level code runs when it is included, and its workflow reads what that
// code sets (nf-core/viralrecon 3.0.0's workflows/viralrecon.nf, written in the older loose style).
describe("a written-out workflow's file with code of its own", () => {
  const files: Record<string, string> = {
    "main.nf": ["include { PIPELINE } from './workflows/pipeline'", "workflow {", "    PIPELINE(channel.fromPath(params.input))", "}", ""].join("\n"),
    "workflows/pipeline.nf": [
      "import groovy.json.JsonSlurper",
      "",
      "include { REPORT } from '../modules/local/report'",
      "",
      "def tools = params.tools ? params.tools.split(',').collect { tool -> tool.trim() } : []",
      "if (params.mode == 'fast') {",
      "    include { PREP_FAST as PREP } from '../modules/local/prep_fast'",
      "} else {",
      "    include { PREP_FULL as PREP } from '../modules/local/prep_full'",
      "}",
      "",
      "workflow PIPELINE {",
      "    take:",
      "    reads",
      "    main:",
      "    PREP(reads)",
      "    if ('report' in tools) {",
      "        REPORT(PREP.out.result.map { file -> new JsonSlurper().parseText(file.text) })",
      "    }",
      "}",
      "",
    ].join("\n"),
    "modules/local/report.nf": process("REPORT"),
    "modules/local/prep_fast.nf": process("PREP_FAST"),
    "modules/local/prep_full.nf": process("PREP_FULL"),
  };

  it("brings that code into the script, with its includes from where the script is", () => {
    const { source, expanded } = expandWorkflows(files["main.nf"], { files, path: "main.nf" });
    expect(expanded).toEqual(["PIPELINE"]);
    expect(source.startsWith("import groovy.json.JsonSlurper\n")).toBe(true);
    expect(source).toContain("def tools = params.tools ?");
    expect(source).toContain("include { PREP_FAST as PREP } from './modules/local/prep_fast'");
    expect(source).toContain("include { PREP_FULL as PREP } from './modules/local/prep_full'");
    expect(source).toContain("if ('report' in tools) {");
    expect(source).not.toContain("../modules");
  });

  it("brings it once, however often its workflow is called", () => {
    const twice = { ...files, "main.nf": ["include { PIPELINE } from './workflows/pipeline'", "workflow {", "    PIPELINE(channel.fromPath(params.a))", "    PIPELINE(channel.fromPath(params.b))", "}", ""].join("\n") };
    const { source } = expandWorkflows(twice["main.nf"], { files: twice, path: "main.nf" });
    expect(source.match(/def tools =/g)).toHaveLength(1);
    expect(source.match(/^import groovy\.json\.JsonSlurper$/gm)).toHaveLength(1);
  });

  it("names that code's variables apart where the script has one of that name", () => {
    const clash = { ...files, "main.nf": `if (params.help) {\n    def tools = 'help'\n    log.info tools\n}\n${files["main.nf"]}` };
    const { source, expanded } = expandWorkflows(clash["main.nf"], { files: clash, path: "main.nf" });
    expect(expanded).toEqual(["PIPELINE"]);
    expect(source).toContain("def tools_pipeline = params.tools ?");
    expect(source).toContain("if ('report' in tools_pipeline) {");
    // The script's own stays as it is.
    expect(source).toContain("    def tools = 'help'\n    log.info tools");
  });

  it("writes the Groovy import and that code into the exported script", () => {
    const imported = importNextflowScript(files["main.nf"], { files, path: "main.nf" });
    const script = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(script).toMatch(/^import groovy\.json\.JsonSlurper$/m);
    expect(script).toContain("def tools = params.tools ?");
    expect(script).toContain("from './modules/local/prep_fast'");
  });
});

describe("a written-out workflow's file with code of its own, beside the script's", () => {
  it("brings it in where the script declares a name of its own inside a block", () => {
    const files: Record<string, string> = {
      "main.nf": [
        "include { PIPELINE } from './workflows/pipeline'",
        "if (params.help) {",
        "    def logo = 'help'",
        "    log.info logo",
        "}",
        "workflow {",
        "    PIPELINE(channel.fromPath(params.input))",
        "}",
        "",
      ].join("\n"),
      "workflows/pipeline.nf": [
        "include { REPORT } from '../modules/local/report'",
        "def logo = 'pipeline'",
        "ch_config = file(params.config)",
        "workflow PIPELINE {",
        "    take:",
        "    reads",
        "    main:",
        "    log.info logo",
        "    REPORT(reads.combine(channel.of(ch_config)))",
        "}",
        "",
      ].join("\n"),
      "modules/local/report.nf": process("REPORT"),
    };
    const { source, expanded } = expandWorkflows(files["main.nf"], { files, path: "main.nf" });
    expect(expanded).toEqual(["PIPELINE"]);
    // The script's `logo` is declared in a block after it: the file's is named apart.
    expect(source).toContain("def logo_pipeline = 'pipeline'");
    expect(source).toContain("log.info logo_pipeline");
    expect(source).toContain("ch_config = file(params.config)");
  });
});

describe("a call with code on the lines after it", () => {
  const files = (main: string): Record<string, string> => ({
    "main.nf": main,
    "workflows/pipeline.nf": [
      "include { REPORT } from '../modules/local/report'",
      "workflow PIPELINE {",
      "    take:",
      "    reads",
      "    main:",
      "    REPORT(reads)",
      "    REPORT.out.result",
      "        .map { file -> [file.baseName, file] }",
      "        .set { ch_named }",
      "    emit:",
      "    named = ch_named",
      "}",
      "",
    ].join("\n"),
    "modules/local/report.nf": process("REPORT"),
  });

  it("reads `.set { x }` on the next line as `x = …`", () => {
    const project = files(["include { PIPELINE } from './workflows/pipeline'", "workflow {", "    PIPELINE(channel.fromPath(params.input))", "        .set { ch_result }", "    ch_result.view()", "}", ""].join("\n"));
    const { source, expanded } = expandWorkflows(project["main.nf"], { files: project, path: "main.nf" });
    expect(expanded).toEqual(["PIPELINE"]);
    expect(source).toContain("ch_result = ch_named");
    expect(source.match(/\.set \{/g)).toHaveLength(1);
  });

  it("leaves the call as it is when other code goes on from it", () => {
    const project = files(["include { PIPELINE } from './workflows/pipeline'", "workflow {", "    PIPELINE(channel.fromPath(params.input))", "        .view()", "}", ""].join("\n"));
    expect(expandWorkflows(project["main.nf"], { files: project, path: "main.nf" }).expanded).toEqual([]);
  });

  it("reads a step's output picked on the line after its call once", () => {
    const script = [
      process("CHECK", "a.csv"),
      "workflow {",
      "    CHECK ( channel.fromPath(params.input) )",
      "        .result",
      "        .splitCsv ( header:true )",
      "        .set { ch_rows }",
      "    ch_rows.view()",
      "}",
      "",
    ].join("\n");
    const imported = importNextflowScript(script, {});
    const written = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(written).toContain("CHECK.out.result\n");
    expect(written).not.toMatch(/\.out\.result\s*\n\s*\.result/);
  });
});

describe("channel code in if blocks, as older nf-core pipelines write it", () => {
  const nfcoreGunzip = [
    "include { GUNZIP as GUNZIP_FASTA } from './modules/nf-core/gunzip/main'",
    "workflow {",
    "    ch_versions = Channel.empty()",
    "    ch_fasta = Channel.empty()",
    "    if (params.fasta.endsWith('.gz')) {",
    "        ch_fasta    = GUNZIP_FASTA ( [ [:], params.fasta ] ).gunzip.map{ it[1] }",
    "        ch_versions = ch_versions.mix(GUNZIP_FASTA.out.versions)",
    "    } else {",
    "        ch_fasta = Channel.value(file(params.fasta))",
    "    }",
    "    ch_versions.view()",
    "    ch_fasta.view()",
    "}",
    "",
  ].join("\n");
  const write = (script: string) => {
    const imported = importNextflowScript(script, { catalog: catalog as unknown as NfCoreCatalogForImport });
    registerDynamicNodeDefinitions(imported.definitions);
    return generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
  };

  it("keeps an output the step's catalog version names otherwise as written, not on its first output", () => {
    // The catalog's gunzip has `versions_gunzip`; the pipeline's own copy, which it runs, has `versions`.
    const script = write(nfcoreGunzip);
    expect(script).toContain("GUNZIP_FASTA.out.versions)");
    expect(script).not.toContain("GUNZIP_FASTA.out.gunzip.versions");
  });

  it("starts a channel code adds to from what it was: empty, where its start went with the branch", () => {
    expect(write(nfcoreGunzip)).toContain("ch_versions = channel.empty().mix(GUNZIP_FASTA.out.versions)");
  });

  it("starts a channel an arm adds to before the if, where code after reads it", () => {
    const script = write(
      [
        "process GUNZIP {",
        "    input:",
        "    tuple val(meta), path(archive)",
        "    output:",
        "    tuple val(meta), path('out'), emit: gunzip",
        "    path 'versions.yml', emit: versions",
        "    script:",
        "    'gunzip -c $archive > out; touch versions.yml'",
        "}",
        "workflow {",
        "    ch_versions = Channel.empty()",
        "    ch_fasta = Channel.empty()",
        "    if (params.fasta.endsWith('.gz')) {",
        "        ch_fasta    = GUNZIP ( [ [:], params.fasta ] ).gunzip.map{ it[1] }",
        "        ch_versions = ch_versions.mix(GUNZIP.out.versions)",
        "    } else {",
        "        ch_fasta = Channel.value(file(params.fasta))",
        "    }",
        "    if (params.gtf) {",
        "        ch_versions = ch_versions.mix(channel.of('gtf'))",
        "    }",
        "    ch_versions.view()",
        "    ch_fasta.view()",
        "}",
        "",
      ].join("\n"),
    );
    const body = script.slice(script.indexOf("workflow {"));
    // When the fasta isn't gzipped, the second if and the view still read a channel.
    expect(body).toMatch(/\n {4}ch_versions(?:_\d+)? = channel\.empty\(\)\n[\s\S]*if \(params\.fasta/);
    // The step in its arm, given its file as written.
    expect(body).toMatch(/if \(params\.fasta\.endsWith\('\.gz'\)\) \{\n {8}GUNZIP\s*\(\s*\[ \[:\], params\.fasta \]\s*\)/);
    expect(body).not.toContain("channel.empty().mix(");
  });

  it("keeps a channel as it was where an if that sets it again with `.set` doesn't run", () => {
    const script = write(
      [
        process("QC", "qc.txt"),
        "workflow {",
        "    ch_bam = channel.fromPath(params.bams).map { bam -> [[id: bam.baseName], bam] }",
        "    QC(ch_bam)",
        "    if (params.with_control) {",
        "        ch_bam",
        "            .map { meta, bam -> [meta + [control: true], bam] }",
        "            .set { ch_bam }",
        "    }",
        "    ch_bam.view()",
        "}",
        "",
      ].join("\n"),
    );
    const body = script.slice(script.indexOf("workflow {"));
    const set = body.match(/\.set \{ (\w+) \}/)?.[1] ?? "";
    expect(set).not.toBe("");
    // Before the if, the channel it sets starts as the one coming in; the view reads it either way.
    const start = body.indexOf(`${set} = `);
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(body.indexOf("if (params.with_control)"));
  });

  it("reads a channel coming in only in the arms that read it, where it may be set only for them", () => {
    const script = write(`
process QC {
    input:
    val x
    output:
    path 'qc.txt', emit: txt
    script:
    "echo $x > qc.txt"
}

workflow INIT {
    main:
    ch_samplesheet = channel.fromPath(params.input)

    // Validate assemblies when supplied
    if (params.assembly_input) {
        ch_input_assemblies = channel.fromPath(params.assembly_input)
    }

    // Prepare ASSEMBLY input channel
    if (params.assembly_input) {
        ch_input_assemblies.map { fasta -> [fasta.baseName, fasta] }
    }
    else {
        ch_input_assemblies = channel.empty()
    }

    QC(ch_samplesheet)

    emit:
    input_assemblies = ch_input_assemblies
}

workflow {
    INIT()
    INIT.out.input_assemblies.view()
}
`);
    const start = script.indexOf("workflow INIT {");
    const init = script.slice(start, script.indexOf("\n}\n", start));
    const prepare = init.indexOf("// Prepare ASSEMBLY input channel");
    const [ifArm, elseArm] = init.slice(prepare).split(/\}\s*else\s*\{/);
    // Read where the script reads it: in the arm, which runs only when the first if set it.
    expect(init.slice(prepare, init.indexOf("if (", prepare))).not.toContain("ch_input_assemblies");
    expect(ifArm).toMatch(/\n {8}\w+ = ch_input_assemblies\n/);
    expect(elseArm).not.toContain("ch_input_assemblies");
    expect(elseArm).toContain("channel.empty()");
  });

  it("reads a value in a condition as the code before set it last, by the name the export gives it", () => {
    const script = write(`
process PREPARE {
    input:
    path db
    output:
    path 'db', emit: db
    script:
    "tar -xzf $db"
}

workflow CLASSIFY {
    take:
    val_db

    main:
    if (val_db.extension == 'gz') {
        PREPARE(val_db)
        ch_db = PREPARE.out.db
    }
    else {
        ch_db = channel.value(val_db)
    }

    emit:
    db = ch_db
}

workflow {
    db = params.skip ? false : params.db

    if (db) {
        db = file("\${db}", checkIfExists: true)
    }
    else {
        db = []
    }
    if (db) {
        CLASSIFY(db)
        CLASSIFY.out.db.view()
    }
}
`);
    const start = script.indexOf("workflow CLASSIFY {");
    const classify = script.slice(start, script.indexOf("\n}\n", start));
    // The condition reads the file the caller's if made, as the step reads it: one take, the same name.
    const condition = classify.match(/if \((\w+)\.extension == 'gz'\)/)?.[1] ?? "";
    expect(condition).not.toBe("");
    const prepare = classify.match(/PREPARE\((\w+)\)/)?.[1] ?? "";
    expect(condition).toBe(prepare);
    const takes = classify.slice(classify.indexOf("take:"), classify.indexOf("main:"));
    expect(takes.match(/\n {4}\w+/g)).toHaveLength(1);
  });

  it("reads a channel a chain sets again with `.set` as the channel coming in", () => {
    const script = write(
      [
        process("QC", "qc.txt"),
        "workflow {",
        "    ch_fastq = channel.fromPath(params.reads).map { file -> [file.baseName, file, 'x'] }",
        "    if (!params.skip_qc) {",
        "        ch_fastq",
        "            .map { ch -> [ ch[0], ch[1] ] }",
        "            .set { ch_fastq }",
        "        QC(ch_fastq)",
        "    }",
        "}",
        "",
      ].join("\n"),
    );
    const chain = script.slice(script.indexOf(".map { ch -> [ ch[0], ch[1] ] }") - 40);
    const [read] = chain.match(/(\w+)\s*\n\s*\.map \{ ch ->/)?.slice(1) ?? [];
    const [set] = chain.match(/\.set \{ (\w+) \}/)?.slice(1) ?? [];
    expect(read).toBe("ch_fastq");
    expect(set).not.toBe("ch_fastq");
  });
});
