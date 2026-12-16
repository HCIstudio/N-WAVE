import { describe, expect, it } from "vitest";
import { generateNextflowScript } from "../../generators/core/generateNextflowScript";
import { findExtraConnections } from "../../registry/portArity";
import { expandWorkflows } from "./expandWorkflows";
import { importNextflowScript, splitArguments } from "./importScript";
import { closureParameterAt, hoistStepCalls, joinOutputReferences, maskSource, splitWorkflowStatements } from "./nextflowSource";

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

  it("groups the steps of a workflow that calls no other one", () => {
    expect(expanded.groups.get("TRIM")).toBe("PREPARE");
    expect(expanded.groups.get("CLEAN")).toBe("PREPARE");
    // PIPELINE calls PREPARE: its own steps aren't in a group.
    expect(expanded.groups.has("REPORT")).toBe(false);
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
