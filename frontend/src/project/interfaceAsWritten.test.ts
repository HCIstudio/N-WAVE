// #403: an imported project's subworkflows keep their takes and emits as written, through
// the real import and the real export (the canvas as imported, and the canvas edited).
import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { NodeData } from "../components/nodes/BaseNode";
import { generateNextflowScript } from "../generators/core/generateNextflowScript";
import { registerDynamicNodeDefinitions } from "../registry/nodeDefinitions";
import { importNextflowScript } from "../workflows/import/importScript";
import { readProject } from "../workflows/import/readProject";
import { withoutGroup } from "../groups/groups";
import { importedSourceFor, preservedExport, preserveSource } from "./preservedSource";
import { workflowInterface } from "./projectComponents";

const FILES: Record<string, string> = {
  "main.nf": `include { PREP } from './subworkflows/local/prep'
include { QC as QC_RAW; QC as QC_TRIMMED } from './subworkflows/local/qc'

params.input = 'reads/*.fastq'
params.skip_trim = false
params.mapping = [status: 'strict']

workflow {
    ch_reads = channel.fromPath(params.input)
    QC_RAW(ch_reads)
    PREP(ch_reads, params.skip_trim, params.mapping)
    QC_TRIMMED(PREP.out.reads)
}
`,
  // A channel take, a value take, a take read only by a field, and an emit set only through an if block.
  "subworkflows/local/prep/main.nf": `include { TRIM } from '../../../modules/local/trim'

workflow PREP {
    take:
    reads       // channel: reads
    skip_trim   // value: boolean
    mapping     // value: map

    main:
    ch_trimmed = reads
    if (!skip_trim) {
        TRIM(reads, mapping.status)
        ch_trimmed = TRIM.out.reads
    }

    emit:
    reads = ch_trimmed
}
`,
  // Called twice, under two names.
  "subworkflows/local/qc/main.nf": `include { COUNT } from '../../../modules/local/count'

workflow QC {
    take:
    reads

    main:
    COUNT(reads)

    emit:
    counts = COUNT.out.counts
}
`,
  "modules/local/trim/main.nf": `process TRIM {
    input:
    path reads
    val status

    output:
    path "*.trim", emit: reads

    script:
    """
    trim --mode \${status} \${reads} > \${reads}.trim
    """
}
`,
  "modules/local/count/main.nf": `process COUNT {
    input:
    path reads

    output:
    path "*.count", emit: counts

    script:
    """
    wc -l \${reads} > \${reads}.count
    """
}
`,
};

const importFiles = (files: Record<string, string>) => {
  const project = readProject(files);
  const result = importNextflowScript(project.source.trim(), { files: project.files, path: project.path, inputs: project.inputs, groupSubworkflows: true });
  registerDynamicNodeDefinitions(result.definitions);
  const source = importedSourceFor({ rawSource: project.source, files: project.files, path: project.path, groupOrigins: result.groupOrigins, nodes: result.nodes, edges: result.edges });
  return { nodes: result.nodes, edges: result.edges, source };
};

const generate = (nodes: Node<NodeData>[], edges: Edge[]) => generateNextflowScript(nodes, edges, "interfaces", "results", "{workflow_name}");

/** Each subworkflow file's takes and emits in the export, by the original's paths. */
const interfacesOf = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).flatMap(([path, text]) => (path.startsWith("subworkflows/") ? [[path, workflowInterface(text)]] : [])));

describe("subworkflows keep their takes and emits as written (#403)", () => {
  const original = interfacesOf(FILES);

  it("reads the original's interfaces: value takes, a take read by a field, an emit set in an if block", () => {
    expect(original).toEqual({
      "subworkflows/local/prep/main.nf": { takes: ["reads", "skip_trim", "mapping"], emits: ["reads"] },
      "subworkflows/local/qc/main.nf": { takes: ["reads"], emits: ["counts"] },
    });
  });

  it("exports each subworkflow with the same takes and emits, in the same order", () => {
    const { nodes, edges, source } = importFiles(FILES);
    const exported = preservedExport(source, nodes, edges, generate);
    expect(exported).not.toBeNull();
    const files = { ...exported?.preserved.files, "main.nf": exported?.script ?? "" };
    expect(interfacesOf(files)).toEqual(original);
    // The subworkflow called twice is written once, and called by both names.
    expect(files["main.nf"]).toContain("QC as QC_RAW; QC as QC_TRIMMED");
  });

  /** Channel code added after a step, in its group and its if block, as the canvas adds it. */
  const withView = (nodes: Node<NodeData>[], edges: Edge[], trim: Node<NodeData> | undefined, output: string) => {
    const view = {
      id: "view",
      type: "channelOperator",
      position: { x: (trim?.position.x ?? 0) + 200, y: trim?.position.y ?? 0 },
      data: {
        label: "ch_view",
        channelOperatorTemplate: "custom",
        channelOperatorCode: "output.ch_view = input.in.view()",
        inputs: [{ name: "in" }],
        outputs: [{ name: "ch_view" }],
        channelNames: { ch_view: "ch_view" },
        channelLocalsAsWritten: true,
        group: trim?.data.group,
        groupColor: trim?.data.groupColor,
        ...(trim?.data.groupParents ? { groupParents: trim.data.groupParents } : {}),
        ...(trim?.data.branch ? { branch: trim.data.branch } : {}),
      } as NodeData,
    } as Node<NodeData>;
    const edge = { id: "e-view", source: trim?.id ?? "", sourceHandle: output, target: "view", targetHandle: "in" };
    return { nodes: [...nodes, view], edges: [...edges, edge] };
  };

  it("keeps them through an edit inside a subworkflow", () => {
    const { nodes, edges, source } = importFiles(FILES);
    const trim = nodes.find((node) => node.data.label === "TRIM");
    expect(trim).toBeDefined();
    const edited = withView(nodes, edges, trim, "reads");
    const exported = preservedExport(source, edited.nodes, edited.edges, generate);
    const files = { ...exported?.preserved.files, "main.nf": exported?.script ?? "" };
    expect(files["subworkflows/local/prep/main.nf"]).toMatch(/ch_view = TRIM\.out\.reads\.view\(\)/);
    expect(interfacesOf(files)).toEqual(original);
  });

  it("writes a subworkflow called twice and edited in one call as a copy for that call, the other call as written", () => {
    const { nodes, edges, source } = importFiles(FILES);
    const count = nodes.find((node) => node.data.label === "COUNT" && node.data.group === "QC_RAW");
    expect(count).toBeDefined();
    const edited = withView(nodes, edges, count, "counts");
    const exported = preservedExport(source, edited.nodes, edited.edges, generate);
    const files: Record<string, string> = { ...exported?.preserved.files, "main.nf": exported?.script ?? "" };
    expect(files["main.nf"]).toContain("include { QC as QC_TRIMMED } from './subworkflows/local/qc'");
    expect(files["main.nf"]).toMatch(/include \{ QC_RAW \} from '\.\/subworkflows\/local\/qc_raw(\/main(\.nf)?)?'/);
    expect(files["subworkflows/local/qc/main.nf"]).toBe(FILES["subworkflows/local/qc/main.nf"]);
    expect(files["subworkflows/local/qc_raw/main.nf"]).toMatch(/workflow QC_RAW \{[\s\S]*ch_view = COUNT\.out\.counts\.view\(\)/);
    expect(files["subworkflows/local/prep/main.nf"]).toBe(FILES["subworkflows/local/prep/main.nf"]);
    expect(workflowInterface(files["subworkflows/local/qc_raw/main.nf"])).toEqual(original["subworkflows/local/qc/main.nf"]);
  });

  it("an export imported again keeps them", () => {
    const { nodes, edges, source } = importFiles(FILES);
    const exported = preservedExport(source, nodes, edges, generate);
    const files = { ...FILES, ...exported?.preserved.files, "main.nf": exported?.script ?? "" };
    const again = importFiles(files);
    const second = preservedExport(again.source, again.nodes, again.edges, generate);
    expect(interfacesOf({ ...second?.preserved.files, "main.nf": second?.script ?? "" })).toEqual(original);
  });
});

describe("a subworkflow ungrouped into its caller (#410)", () => {
  // Its file includes a step in an if block and sets a value in script code its workflow reads.
  const files: Record<string, string> = {
    ...FILES,
    "main.nf": `include { PREP } from './subworkflows/local/prep'

params.input = 'reads/*.fastq'
params.fast = false

workflow {
    ch_reads = channel.fromPath(params.input)
    PREP(ch_reads)
}
`,
    "subworkflows/local/prep/main.nf": `if (params.fast) {
    include { COUNT as SUMMARY } from '../../../modules/local/count'
} else {
    include { TRIM as SUMMARY } from '../../../modules/local/trim'
}

def mode = params.mode ?: 'strict'

workflow PREP {
    take:
    reads

    main:
    SUMMARY(reads, mode)

    emit:
    summary = SUMMARY.out
}
`,
  };

  it("takes the include block and the script code its code needs into the caller", () => {
    const { nodes, edges, source } = importFiles(files);
    const exported = preservedExport(source, withoutGroup(nodes, "PREP"), edges, generate);
    const main = exported?.script ?? "";
    expect(main).toContain("if (params.fast) {\n    include { COUNT as SUMMARY } from './modules/local/count'\n} else {\n    include { TRIM as SUMMARY } from './modules/local/trim'\n}");
    expect(main).toContain("def mode = params.mode ?: 'strict'");
    expect(main).toMatch(/SUMMARY\(ch_reads, mode\)/);
    expect(main).not.toContain("include { PREP }");
  });

  it("includes a step the caller calls too by the alias the subworkflow's code calls it in the caller", () => {
    const shared: Record<string, string> = {
      ...FILES,
      "main.nf": `include { PREP } from './subworkflows/local/prep'
include { COUNT } from './modules/local/count'

params.input = 'reads/*.fastq'

workflow {
    ch_reads = channel.fromPath(params.input)
    COUNT(ch_reads)
    ch_trimmed =
        PREP (
            ch_reads
        ).trimmed
    ch_trimmed.view()
}
`,
      "subworkflows/local/prep/main.nf": `include { TRIM  } from '../../../modules/local/trim'
include { COUNT } from '../../../modules/local/count'

workflow PREP {
    take:
    reads

    main:
    TRIM(reads, 'strict')
    COUNT(TRIM.out.reads)

    emit:
    trimmed = TRIM.out.reads
}
`,
    };
    const { nodes, edges, source } = importFiles(shared);
    const project = preserveSource(source, withoutGroup(nodes, "PREP"), edges, generate);
    expect(project?.rewritten).toEqual([]);
    const main = project?.script ?? "";
    expect(main).toContain("include { COUNT as COUNT_2 } from './modules/local/count'");
    expect(main).toMatch(/^ {4}COUNT\(ch_reads\)$/m);
    expect(main).toMatch(/^ {4}COUNT_2\(TRIM\.out\.reads\)$/m);
    expect(main).toMatch(/^ {4}ch_trimmed = TRIM\.out\.reads$/m);
    expect(main).not.toMatch(/ch_trimmed =\s*\n\s*TRIM/);
  });
});

describe("a pipeline that picks a subworkflow in an if block and calls shared ones from two arms", () => {
  // As nf-core/viralrecon does: the subworkflow its platform needs, included in an if block; steps
  // and nested subworkflows called again in another arm; a loop in an operator's closure.
  const files: Record<string, string> = {
    "main.nf": `include { PIPE } from './workflows/pipe'

params.input = 'reads/*.fastq'
params.platform = 'short'

workflow {
    PIPE(channel.fromPath(params.input))
}
`,
    "workflows/pipe.nf": `if (params.platform == 'short') {
    include { PREP_SHORT as PREP } from '../subworkflows/local/prep_short'
} else {
    include { PREP_LONG as PREP } from '../subworkflows/local/prep_long'
}
include { ALPHA } from '../subworkflows/local/alpha'
include { BETA  } from '../subworkflows/local/beta'
include { TRIM  } from '../modules/local/trim'

workflow PIPE {
    take:
    reads

    main:
    PREP(reads)
    if (params.platform == 'short') {
        ch_sized = PREP.out.reads
            .map { file ->
                def size = 0
                for (line in file.readLines()) { size += 1 }
                [ file, size ]
            }
        TRIM(PREP.out.reads, 'short')
        ALPHA(TRIM.out.reads)
    } else {
        TRIM(PREP.out.reads, 'long')
        BETA(TRIM.out.reads)
    }
}
`,
    "subworkflows/local/prep_short/main.nf": `include { COUNT } from '../../../modules/local/count'

workflow PREP_SHORT {
    take:
    reads

    main:
    COUNT(reads)

    emit:
    reads = reads
}
`,
    "subworkflows/local/prep_long/main.nf": `workflow PREP_LONG {
    take:
    reads

    main:
    ch_reads = reads

    emit:
    reads = ch_reads
}
`,
    "subworkflows/local/alpha/main.nf": `include { REPORT } from '../report'

workflow ALPHA {
    take:
    reads

    main:
    REPORT(reads)
}
`,
    "subworkflows/local/beta/main.nf": `include { REPORT } from '../report'

workflow BETA {
    take:
    reads

    main:
    REPORT(reads)
}
`,
    "subworkflows/local/report/main.nf": `include { SUMMARY } from '../summary'

workflow REPORT {
    take:
    reads

    main:
    SUMMARY(reads)
}
`,
    "subworkflows/local/summary/main.nf": `include { COUNT } from '../../../modules/local/count'

workflow SUMMARY {
    take:
    reads

    main:
    COUNT(reads)
}
`,
    "modules/local/trim/main.nf": FILES["modules/local/trim/main.nf"],
    "modules/local/count/main.nf": FILES["modules/local/count/main.nf"],
  };
  /** Channel code reading a step's output, in its group and its if block, as the canvas adds it. */
  const viewed = (nodes: Node<NodeData>[], edges: Edge[], step: Node<NodeData>, output: string) => {
    const view = {
      id: "view",
      type: "channelOperator",
      position: { x: step.position.x + 200, y: step.position.y },
      data: {
        label: "ch_view",
        channelOperatorTemplate: "custom",
        channelOperatorCode: "output.ch_view = input.in.view()",
        inputs: [{ name: "in" }],
        outputs: [{ name: "ch_view" }],
        channelNames: { ch_view: "ch_view" },
        channelLocalsAsWritten: true,
        group: step.data.group,
        groupColor: step.data.groupColor,
        ...(step.data.groupParents ? { groupParents: step.data.groupParents } : {}),
        ...(step.data.branch ? { branch: step.data.branch } : {}),
      } as NodeData,
    } as Node<NodeData>;
    return { nodes: [...nodes, view], edges: [...edges, { id: "e-view", source: step.id, sourceHandle: output, target: "view", targetHandle: "in" }] };
  };

  it("shows the included subworkflow and both arms' steps, the loop in a closure kept in its operator", () => {
    const { nodes } = importFiles(files);
    const labels = nodes.map((node) => `${node.type}:${node.data.label}:${node.data.group ?? ""}`);
    // PREP_SHORT, included in the if block, is PREP's code.
    expect(labels).toContain("process:COUNT:PREP");
    // Both arms of the if block, as branches.
    expect(labels.filter((label) => label === "process:TRIM:PIPE")).toHaveLength(2);
    expect(labels.filter((label) => /^process:COUNT_\d+:SUMMARY(_\d+)?$/.test(label))).toHaveLength(2);
    expect(labels).toContain("channelOperator:ch_sized:PIPE");
  });

  it("writes an edit in the second call of a nested shared subworkflow as copies up to a caller of its own", () => {
    const { nodes, edges, source } = importFiles(files);
    const groups = [...new Set(nodes.map((node) => String(node.data.group ?? "")))];
    const second = groups.find((group) => /^SUMMARY_\d+$/.test(group));
    const count = nodes.find((node) => node.type === "process" && node.data.group === second);
    expect(count).toBeDefined();
    const edited = viewed(nodes, edges, count as Node<NodeData>, "counts");
    const exported = preserveSource(source, edited.nodes, edited.edges, generate);
    expect(exported?.rewritten).toEqual([]);
    const out: Record<string, string> = { ...files, ...exported?.files, "main.nf": exported?.script ?? "" };
    // The shared files stay as written; the copies get files of their own, not the shared ones'.
    expect(out["subworkflows/local/report/main.nf"]).toBe(files["subworkflows/local/report/main.nf"]);
    expect(out["subworkflows/local/summary/main.nf"]).toBe(files["subworkflows/local/summary/main.nf"]);
    const copies = Object.keys(exported?.files ?? {}).filter((path) => /subworkflows\/local\/(report|summary)_\d+\/main\.nf$/.test(path));
    expect(copies).toHaveLength(2);
    const summaryCopy = copies.find((path) => path.includes("summary_")) as string;
    const reportCopy = copies.find((path) => path.includes("report_")) as string;
    expect(out[summaryCopy]).toMatch(/workflow SUMMARY \{[\s\S]*ch_view = COUNT\.out\.counts\.view\(\)/);
    expect(out[reportCopy]).toMatch(new RegExp(`include \\{ SUMMARY \\} from '\\.\\./${summaryCopy.split("/")[2]}`));
    // The caller of its own (one of ALPHA, BETA) includes the report's copy; the other the shared one.
    const callers = ["alpha", "beta"].map((name) => out[`subworkflows/local/${name}/main.nf`]);
    expect(callers.filter((text) => text.includes(`'../${reportCopy.split("/")[2]}`))).toHaveLength(1);
    expect(callers.filter((text) => text.includes("include { REPORT } from '../report'"))).toHaveLength(1);
  });

  it("writes an edit after a step called in both arms by the step's name as written", () => {
    const { nodes, edges, source } = importFiles(files);
    const copy = nodes.find((node) => node.type === "process" && node.data.label === "TRIM" && (node.data.branch as { arm?: string } | undefined)?.arm === "else");
    expect(copy).toBeDefined();
    const edited = viewed(nodes, edges, copy as Node<NodeData>, "reads");
    const exported = preserveSource(source, edited.nodes, edited.edges, generate);
    expect(exported?.rewritten).toEqual([]);
    const pipe = exported?.files["workflows/pipe.nf"] ?? "";
    expect(pipe).toMatch(/ch_view = TRIM\.out\.reads\.view\(\)/);
    expect(pipe).not.toMatch(/TRIM_\d/);
    // The include block as written.
    expect(pipe).toContain("if (params.platform == 'short') {\n    include { PREP_SHORT as PREP } from '../subworkflows/local/prep_short'");
  });
});
