// The courses on the canvas: what each step explains, and what it asks the
// user to do (a step with `done` goes on once that holds). The canvas course
// runs in the user's copy of Demo 1 (made at the end of the home page course,
// or when it is started from the courses); the nf-core course in an empty
// workflow made for it.

import type { Node } from "@xyflow/react";
import { getCurrentTest, getParticipant } from "../activity/activityLog";
import type { NodeData } from "../components/nodes/BaseNode";
import { getNodeParameters } from "../registry/params";
import { currentFeatures } from "../settings/useFeatures";
import { ADVANCED_COURSE_STEPS } from "./advancedCourseSteps";
import type { CourseId } from "./courseState";
import type { CourseContext, CourseStep } from "./courses";

const node = (id: string) => `.react-flow__node[data-id="${id}"]`;
const ADD_NODE = "[data-tutorial-add-node]";
const BOTTOM_BAR = "[data-tutorial-bottom-bar]";
/** A node the user added to their copy of Demo 1 (its own nodes are demo-…). */
const NEW_NODE = '.react-flow__node:not([data-id^="demo-"])';
/** The first node on the canvas (in a workflow that started empty: the user's). */
const NEW_NODE_ANY = ".react-flow__node";

/** The nodes Demo 1 comes with: anything else, the user added. */
const isDemoNode = (id: string) => id.startsWith("demo-");
const added = ({ nodes }: CourseContext) => nodes.filter((entry) => !isDemoNode(entry.id));
const connected = ({ edges }: CourseContext, source: (id: string) => boolean, target: (id: string) => boolean) =>
  edges.some((edge) => source(edge.source) && target(edge.target));

const CANVAS: CourseStep[] = [
  {
    text: (
      <>
        This is <strong>your copy</strong> of Demo 1: change anything, the demo stays as it is. Data comes in at the{" "}
        <strong>File Input</strong> (a sample text file) and flows to the right, through the nodes, to the{" "}
        <strong>Display Output</strong>.
      </>
    ),
    target: node("demo-file-input"),
  },
  {
    text: (
      <>
        Every node has settings. <strong>Double-click the Map node</strong> (a Change text step) to open them.
      </>
    ),
    target: node("demo-map-uppercase"),
    done: ({ openPanels }) => openPanels.includes("demo-map-uppercase"),
  },
  {
    text: (
      <>
        Map changes each line. Set its <strong>Case to Lowercase</strong>: the nodes after it show the result straight
        away.
      </>
    ),
    target: node("demo-map-uppercase"),
    // The panel's Case setting (the demo's node starts without one: uppercase).
    done: ({ nodes }) =>
      nodes.some((entry) => entry.id === "demo-map-uppercase" && entry.data.mapChangeCase === "toLowerCase"),
  },
  {
    text: (
      <>
        Close the panel (its ×). Now <strong>remove the second Filter</strong> (the one outlined): select it and press
        Delete, or drag it onto the bin at the bottom right. Its connections go with it.
      </>
    ),
    target: node("demo-filter-bee"),
    done: ({ nodes }) => !nodes.some((entry) => entry.id === "demo-filter-bee"),
  },
  {
    text: (
      <>
        Let&apos;s add it back. <strong>Open the + menu</strong> at the top right: every node there is.
      </>
    ),
    target: ADD_NODE,
    done: ({ clicked }) => clicked.has("Add node"),
  },
  {
    text: (
      <>
        <strong>Pick Filter lines</strong> under Text files (or type its name in the search): a step that keeps the
        lines that match, like the Filter you removed.
      </>
    ),
    done: (context) => added(context).some((entry) => (entry.data as NodeData).label === "Filter lines"),
  },
  {
    text: (
      <>
        <strong>Connect it</strong>: drag from the File Input&apos;s output dot (on its right) to the new step&apos;s
        input dot (on its left). New nodes go where there is room; the canvas zooms out to show it.
      </>
    ),
    target: NEW_NODE,
    done: (context) =>
      connected(
        context,
        (id) => id === "demo-file-input",
        (id) => !isDemoNode(id),
      ),
  },
  {
    text: (
      <>
        And <strong>connect the new step to Merge</strong>, so its lines are joined with the other branch.
      </>
    ),
    target: NEW_NODE,
    done: (context) =>
      connected(
        context,
        (id) => !isDemoNode(id),
        (id) => id === "demo-merge",
      ),
  },
  {
    text: (
      <>
        The <strong>bottom bar</strong>: the workflow&apos;s name, the views (the Editor, and two read-only graphs of
        its code), the workflow check, <strong>Run</strong> (with an installation), <strong>Export</strong> and saving
        (automatic).
      </>
    ),
    target: BOTTOM_BAR,
  },
  {
    text: (
      <>
        Bottom left: zoom, undo and redo, the keyboard shortcuts and <strong>Help</strong>, where every term is
        explained.
      </>
    ),
    target: "[data-canvas-controls]",
  },
  {
    text: (
      <>
        <strong>That&apos;s the canvas.</strong> This copy is yours, under Your workflows. Next: build a workflow from
        nf-core tools, from scratch.
      </>
    ),
  },
];

/** A node of the nf-core module `name` (e.g. fastqc). */
const isModule = (entry: Node<NodeData>, name: string) =>
  String((entry.data as NodeData).nwaveNfCoreModuleId ?? (entry.data as NodeData).processType ?? "")
    .toLowerCase()
    .includes(name);
const idsOf = ({ nodes }: CourseContext, test: (entry: Node<NodeData>) => boolean) =>
  new Set(nodes.filter(test).map((entry) => entry.id));

const NFCORE: CourseStep[] = [
  {
    text: (
      <>
        An empty workflow, made for this course. You&apos;ll build a <strong>quality check of sequencing reads</strong>:
        the reads come in, <strong>FastQC</strong> checks each sample, <strong>MultiQC</strong> sums it up in one
        report. Both are tested tools from nf-core.
      </>
    ),
  },
  {
    text: (
      <>
        Reads come in through a <strong>Samplesheet</strong>: a table of samples and their FASTQ files. Open the{" "}
        <strong>+ menu</strong> and <strong>add a Samplesheet</strong> (under Inputs).
      </>
    ),
    target: ADD_NODE,
    done: ({ nodes }) => nodes.some((entry) => entry.type === "samplesheet"),
  },
  {
    text: (
      <>
        Now FastQC. In the + menu, open the <strong>nf-core Library</strong>, search <strong>fastqc</strong> and{" "}
        <strong>Install</strong> it. It then is in the menu like any node: <strong>add it to the canvas</strong>.
      </>
    ),
    target: ADD_NODE,
    done: ({ nodes }) => nodes.some((entry) => isModule(entry, "fastqc")),
  },
  {
    text: (
      <>
        <strong>Connect the Samplesheet to FastQC</strong>: from its output dot to FastQC&apos;s reads input. A
        connection that doesn&apos;t fit is marked while you drag.
      </>
    ),
    done: (context) => {
      const sheets = idsOf(context, (entry) => entry.type === "samplesheet");
      const fastqc = idsOf(context, (entry) => isModule(entry, "fastqc"));
      return connected(
        context,
        (id) => sheets.has(id),
        (id) => fastqc.has(id),
      );
    },
  },
  {
    text: (
      <>
        The same for <strong>MultiQC</strong>: install it from the nf-core Library and <strong>add it</strong>.
      </>
    ),
    target: ADD_NODE,
    done: ({ nodes }) => nodes.some((entry) => isModule(entry, "multiqc")),
  },
  {
    text: (
      <>
        <strong>Connect FastQC to MultiQC</strong>: FastQC&apos;s reports (zip) go into MultiQC&apos;s files.
      </>
    ),
    done: (context) => {
      const fastqc = idsOf(context, (entry) => isModule(entry, "fastqc"));
      const multiqc = idsOf(context, (entry) => isModule(entry, "multiqc"));
      return connected(
        context,
        (id) => fastqc.has(id),
        (id) => multiqc.has(id),
      );
    },
  },
  {
    text: (
      <>
        The <strong>workflow check</strong> (next to Run) says what is still missing before it can run: here, the
        Samplesheet has no samples yet. Its button lists the problems; <strong>Show</strong> goes to the node.
      </>
    ),
    target: 'button[aria-label^="Workflow check"]',
  },
  {
    text: (
      <>
        The workflow is real Nextflow. <strong>Open Export</strong> in the bottom bar: the script, or a whole project
        that runs with plain Nextflow, anywhere.
      </>
    ),
    target: 'button[aria-label="Export"]',
    done: ({ clicked }) => clicked.has("Export"),
  },
  {
    text: (
      <>
        <strong>You built a workflow from nf-core tools.</strong> To run it on your data, and for the advanced courses
        (running, analysing, pipelines), N-WAVE needs to be installed on your machine.
      </>
    ),
  },
];

/** Whether a control whose name starts with `prefix` was clicked during the step. */
const clickedStart = ({ clicked }: CourseContext, prefix: string) =>
  [...clicked].some((name) => name.startsWith(prefix));
const onWorkflow = ({ path }: CourseContext) => path.startsWith("/workflow/");
const EXPORT = 'button[aria-label="Export"]';

// #242: in a copy of Demo 1 made for it.
const IMPORT_EXPORT: CourseStep[] = [
  {
    text: (
      <>
        Your copy of Demo 1, made for this course. A workflow built in N-WAVE is real Nextflow: it goes out as code
        anyone can run, and Nextflow comes in as a canvas.
      </>
    ),
  },
  {
    text: (
      <>
        <strong>Open Export</strong> in the bottom bar.
      </>
    ),
    target: EXPORT,
    done: ({ clicked }) => clicked.has("Export"),
  },
  {
    text: (
      <>
        <strong>Download project</strong>: a folder (as a zip) that runs with plain Nextflow, without N-WAVE. Its README
        says how; your inputs and settings are in it.
      </>
    ),
    done: ({ clicked }) => clicked.has("Download project"),
  },
  {
    text: (
      <>
        Now just the code: open Export again and <strong>Download script</strong>, the workflow&apos;s{" "}
        <code>main.nf</code>. It reads like hand-written Nextflow, named after your nodes.
      </>
    ),
    target: EXPORT,
    done: ({ clicked }) => clicked.has("Download script"),
  },
  {
    text: (
      <>
        One more: <strong>Download DAW model</strong>, the workflow in a format that doesn&apos;t depend on Nextflow,
        for other tools. It imports back into N-WAVE too.
      </>
    ),
    target: EXPORT,
    done: ({ clicked }) => clicked.has("Download DAW model"),
  },
  {
    text: (
      <>
        Now the other way: bring the script you downloaded back in. <strong>Go to the home page</strong> (the house in
        the bottom bar).
      </>
    ),
    done: ({ path }) => path === "/",
  },
  {
    text: (
      <>
        <strong>Import Workflow</strong> (at the top), choose the <code>main.nf</code> you downloaded (or paste its
        code), and <strong>Import</strong>. A whole project zip or the DAW model works the same way.
      </>
    ),
    page: "home",
    target: '[data-tutorial="import"]',
    done: (context) => context.clicked.has("Import") && onWorkflow(context),
  },
  {
    text: (
      <>
        The same canvas, read back from the code: the nodes, their settings and connections, where they were. A script
        written by hand comes in the same way; code N-WAVE has no node for is kept in <strong>Channel code</strong>{" "}
        nodes, and what it couldn&apos;t read is listed at the top.
      </>
    ),
  },
  {
    text: (
      <>
        <strong>You can take workflows out and bring them in.</strong> The imported copy is under Your workflows.
      </>
    ),
  },
];

// #243: in an empty workflow made for it.
const OWN_STEPS: CourseStep[] = [
  {
    text: (
      <>
        An empty workflow, made for this course. When N-WAVE has no node for a tool, you write the step yourself: a{" "}
        <strong>custom process</strong>, a Nextflow process with your own inputs, outputs and script.
      </>
    ),
  },
  {
    text: (
      <>
        Open the <strong>+ menu</strong> and choose <strong>Custom process</strong>.
      </>
    ),
    target: ADD_NODE,
    done: ({ clicked }) => clicked.has("Custom process"),
  },
  {
    text: (
      <>
        It starts from a working example: the first lines of a file. Give it a <strong>Name</strong> (say,{" "}
        <em>Head lines</em>) and <strong>Save Node</strong>. Its inputs, outputs and settings come from the code on the
        right.
      </>
    ),
    done: ({ clicked }) => clicked.has("Save Node"),
  },
  {
    text: (
      <>
        It is a node now, in the <strong>+ menu</strong> under Custom, in every workflow. <strong>Add it</strong> to the
        canvas.
      </>
    ),
    target: ADD_NODE,
    done: ({ nodes }) => nodes.some((entry) => Boolean(entry.data.customNodeId)),
  },
  {
    text: (
      <>
        Double-click it and open its <strong>Code</strong> tab: the process and how the workflow calls it. Change a
        setting and the code follows.
      </>
    ),
    target: NEW_NODE_ANY,
    done: ({ clicked }) => clicked.has("Code"),
  },
  {
    text: (
      <>
        Share it: <strong>+ menu → Node packs → Export</strong>, tick your node, name the pack and{" "}
        <strong>Download pack</strong>.
      </>
    ),
    target: ADD_NODE,
    done: ({ clicked }) => clicked.has("Download pack"),
  },
  {
    text: (
      <>
        <strong>You wrote a step of your own and shared it.</strong> Others install the pack under Node packs → Import,
        from the file or a link; nf-core nodes can be turned into custom nodes too (their Code tab).
      </>
    ),
  },
];

// #244: in a copy of Demo 3 (nf-core/rnaseq rebuilt from nodes) made for it.
const LARGE: CourseStep[] = [
  {
    text: (
      <>
        Your copy of Demo 3: nf-core/rnaseq rebuilt from 14 nodes. Its nf-core components may not be installed yet: open
        the workflow check next to <strong>Run</strong> and click <strong>Install them</strong> first.
      </>
    ),
  },
  {
    text: (
      <>
        <strong>Fit view</strong> (bottom left) shows the whole workflow; the <strong>minimap</strong> above it too,
        colored by node kind. Drag the minimap to move around.
      </>
    ),
    target: '[data-canvas-controls] button[aria-label="Fit view"]',
    done: ({ clicked }) => clicked.has("Fit view"),
  },
  {
    text: (
      <>
        <strong>Find a step</strong> (top left, or Ctrl+F / ⌘+F) finds a step by its name, process name or group. Type{" "}
        <strong>salmon</strong> and choose <strong>Salmon quantification</strong>: the canvas goes to it.
      </>
    ),
    target: '[role="toolbar"][aria-label="Canvas"]',
    // The results open below the bar.
    dock: "right",
  },
  {
    text: (
      <>
        <strong>Click Salmon quantification</strong> to select it. Its path stands out: the steps it depends on, before
        it, and the steps it affects, after it. The rest is dimmed until you click the empty canvas.
      </>
    ),
    target: node("salmon_quant"),
    done: ({ nodes }) => nodes.some((entry) => entry.selected),
  },
  {
    text: (
      <>
        A stacked node holds steps: <strong>SAMtools sort, index, stats</strong> is an nf-core subworkflow.{" "}
        <strong>Step in</strong> (the bar at its bottom) to see them.
      </>
    ),
    target: node("bam_sort_stats"),
    done: (context) => clickedStart(context, "Step in"),
  },
  {
    text: (
      <>
        Its steps, and how they connect; the path at the top leads back out. <strong>Copy into new workflow</strong>{" "}
        there would make them a workflow of your own to change. Close it to go on.
      </>
    ),
  },
  {
    text: (
      <>
        Your own steps can be grouped too. Select <strong>FastQC</strong> and <strong>Trim Galore</strong> (click one,
        Ctrl+click or ⌘+click the other), choose <strong>Group into subworkflow…</strong> above the canvas, name it, pick
        a <strong>Color</strong>, and <strong>Group</strong>.
      </>
    ),
    target: node("fastqc_raw"),
    done: ({ nodes }) => nodes.some((entry) => Boolean((entry.data as { group?: unknown }).group)),
  },
  {
    text: (
      <>
        A frame in its color shows the group: click its name to zoom to it, the pencil next to it to rename it, change
        its color or ungroup it. In the code it is a subworkflow of its own, and it runs as before.{" "}
        <strong>Fold</strong> it (the button on its frame, or <strong>Fold all groups</strong> at the top left) to draw
        it as one node.
      </>
    ),
    done: ({ nodes }) => nodes.some((entry) => (entry.data as { groupFolded?: unknown }).groupFolded === true),
  },
  {
    text: (
      <>
        Folded, the group is one stacked node, like an nf-core subworkflow: <strong>Step in</strong> shows its steps,{" "}
        <strong>Unfold</strong> draws them again. Folding changes only the canvas, never the code. An imported pipeline
        comes in with its subworkflows as groups (the import&apos;s <strong>Group subworkflows</strong> option), each
        one ready to fold.
      </>
    ),
  },
  {
    text: (
      <>
        <strong>Collect QC reports</strong> is channel code: it gathers the reports for MultiQC. Switch{" "}
        <strong>Channel code</strong> (top left) off to hide it: the steps then connect straight, dashed, through it.
        The code stays the same.
      </>
    ),
    target: '[role="toolbar"][aria-label="Canvas"]',
    done: (context) => clickedStart(context, "Channel code"),
  },
  {
    text: (
      <>
        The <strong>workflow check</strong> (next to Run) lists what may go wrong. With many findings it sorts them{" "}
        <strong>by kind</strong> or <strong>by group</strong>; a group with findings shows a count on its frame or
        folded node that opens them.
      </>
    ),
    target: 'button[aria-label^="Workflow check"]',
  },
  {
    text: (
      <>
        <strong>That&apos;s finding your way in a large workflow.</strong> Global Settings → Features switches groups and
        folding, hiding channel code and a step&apos;s path off. With an installation, the Process dependency graph
        shows the workflow&apos;s parts too (the course Read a workflow&apos;s structure).
      </>
    ),
  },
];

/** The Branch nodes on the canvas. */
const branchNodes = ({ nodes }: CourseContext) => nodes.filter((entry) => entry.type === "branch");
/** The arm a node is in (its branch is on the canvas). */
const armOfNode = (context: CourseContext, id: string): string | null => {
  const membership = context.nodes.find((entry) => entry.id === id)?.data.branch as { id?: string; arm?: string } | undefined;
  return membership && branchNodes(context).some((entry) => entry.id === membership.id) ? (membership.arm ?? null) : null;
};
/** The aligner the Parameters node sets. */
const alignerValue = ({ nodes }: CourseContext): unknown =>
  nodes
    .filter((entry) => entry.type === "parameters")
    .flatMap((entry) => getNodeParameters(entry.data))
    .find((parameter) => parameter.name === "aligner")?.value;

// In a workflow imported for it: two aligners, both into REPORT.
const BRANCHES: CourseStep[] = [
  {
    text: (
      <>
        A workflow imported for this course: TRIM, then <strong>two aligners</strong>, both mixed into REPORT. So
        REPORT runs once for each aligner, and the <strong>workflow check</strong> (next to Run) can&apos;t tell that
        only one should run. The parameter <code>aligner</code> should choose one.
      </>
    ),
    target: 'button[aria-label^="Workflow check"]',
  },
  {
    text: (
      <>
        Open the <strong>+ menu</strong>. Under <strong>Branches</strong>, add <strong>If / else</strong>: the
        workflow then runs one of two sets of steps. Branches are <strong>Logic</strong> nodes, fuchsia diamonds in the
        legend.
      </>
    ),
    target: ADD_NODE,
    done: (context) => branchNodes(context).length > 0,
  },
  {
    text: (
      <>
        Double-click the <strong>Branch</strong> node. For its <strong>if</strong>, choose the parameter{" "}
        <strong>aligner</strong>, keep <strong>is</strong> and type <strong>star</strong>. In the code that is{" "}
        <code>params.aligner == &apos;star&apos;</code>.
      </>
    ),
    target: "[data-branch]",
    done: (context) =>
      branchNodes(context).some((entry) =>
        (Array.isArray(entry.data.conditions) ? entry.data.conditions : []).some((condition) =>
          /^params\.aligner\s*==\s*['"]star['"]$/.test(String(condition).trim()),
        ),
      ),
  },
  {
    text: (
      <>
        Each arm has an exit on the right of the Branch node. Draw a line from the <strong>if</strong> exit to the
        top of <strong>ALIGN_STAR</strong>, where a point lights up (the data ports grey out): the step goes into
        that arm, framed in its lane.
      </>
    ),
    target: "[data-branch]",
    done: (context) => armOfNode(context, "n-align_star") === "if",
  },
  {
    text: (
      <>
        And from the <strong>else</strong> exit to <strong>ALIGN_HISAT</strong>. Now only one aligner runs, so REPORT
        reads one at a time, and the workflow check still finds no problems.
      </>
    ),
    target: "[data-branch]",
    done: (context) => armOfNode(context, "n-align_hisat") === "else",
  },
  {
    text: (
      <>
        The Branch shows which arm <strong>runs now</strong>. Double-click <strong>Parameters</strong> and set{" "}
        <code>aligner</code> to <code>hisat2</code>: the else arm runs, and ALIGN_STAR greys out.
      </>
    ),
    target: node("n-params"),
    done: (context) => alignerValue(context) === "hisat2",
  },
  {
    text: (
      <>
        <strong>Open Export</strong> and look at the script: the Branch is an <code>if</code> / <code>else</code>, and
        REPORT reads a channel each arm sets. Other Nextflow tools read it as any script.
      </>
    ),
    target: EXPORT,
    done: ({ clicked }) => clicked.has("Export"),
  },
  {
    text: (
      <>
        More choices: <strong>Add else if</strong> in the Branch&apos;s settings tests conditions in order;{" "}
        <strong>Switch on a parameter</strong> (+ menu, Branches) takes a value per arm and is written as{" "}
        <code>if</code> / <code>else if</code>, since Nextflow&apos;s strict syntax has no <code>switch</code>. A Branch
        in another&apos;s arm nests, and an <code>if</code> whose else has no steps is a skip flag, like nf-core&apos;s{" "}
        <code>skip_qc</code>.
      </>
    ),
  },
  {
    text: (
      <>
        Importing reads all of these from a script, <code>switch</code> too. <strong>Loops</strong> (<code>for</code>,{" "}
        <code>while</code>) stay code, with a warning: Nextflow&apos;s strict syntax rejects them, as a channel already
        runs a step once per item.
      </>
    ),
  },
  {
    text: (
      <>
        <strong>That&apos;s choices in a workflow.</strong> The Nodes page of the wiki has Branches in full, and
        Importing Workflows what comes in how.
      </>
    ),
  },
];

// #245: on Global Settings, no workflow needed.
const STUDIES: CourseStep[] = [
  {
    text: (
      <>
        For studies and teaching: switch N-WAVE&apos;s help features on and off, and record what happens. This is Global
        Settings.
      </>
    ),
    page: "settings",
  },
  {
    text: (
      <>
        Under <strong>Features</strong>, switch off <strong>Connection hints</strong>. It goes for everyone on this
        N-WAVE: compare with and without it in a study.
      </>
    ),
    page: "settings",
    target: '[data-feature="connectionHints"]',
    done: () => !currentFeatures().connectionHints,
  },
  {
    text: (
      <>
        And <strong>switch it on</strong> again. (Switches an installation fixes with <code>NWAVE_FEATURES</code>{" "}
        can&apos;t be changed here.)
      </>
    ),
    page: "settings",
    target: '[data-feature="connectionHints"]',
    done: () => currentFeatures().connectionHints,
  },
  {
    text: (
      <>
        <strong>Verbose mode</strong> records what happens: clicks, changes, runs, the help opened. Tick{" "}
        <strong>Record what happens</strong>. A marker at the top of every page shows it records.
      </>
    ),
    page: "settings",
    done: () => currentFeatures().verbose,
  },
  {
    text: (
      <>
        Give this browser a <strong>Participant ID</strong> (a code like P01, never a name), and press Enter.
      </>
    ),
    page: "settings",
    done: () => getParticipant() !== "",
  },
  {
    text: (
      <>
        Mark a test: <strong>Start test</strong> in the marker at the top, give it a label if you like, and{" "}
        <strong>Start</strong>. Everything until <strong>End test</strong> belongs to it.
      </>
    ),
    page: "settings",
    done: () => getCurrentTest() !== null,
  },
  {
    text: (
      <>
        <strong>End test</strong> in the marker.
      </>
    ),
    page: "settings",
    done: (context) => context.clicked.has("End test") && getCurrentTest() === null,
  },
  {
    text: (
      <>
        <strong>Download ZIP</strong> in Verbose mode: the events as JSON Lines and CSV, with the workflows as they
        were. Choose your test, or a time span.
      </>
    ),
    page: "settings",
    done: ({ clicked }) => clicked.has("Download ZIP"),
  },
  {
    text: (
      <>
        <strong>That&apos;s N-WAVE for studies.</strong> Untick Record what happens when you are done;{" "}
        <strong>Clear log</strong> removes what was recorded.
      </>
    ),
    page: "settings",
  },
];

const PROJECT_PANEL = "[data-project-panel]";
/** The Parameters node's value of a parameter. */
const parameterValue = ({ nodes }: CourseContext, name: string) =>
  nodes
    .filter((node) => node.type === "parameters")
    .flatMap((node) => getNodeParameters(node.data))
    .find((parameter) => parameter.name === name)?.value;
const panelOpen = () => document.querySelector(`${PROJECT_PANEL} [aria-expanded][aria-controls="project-panel-body"]`)?.getAttribute("aria-expanded") === "true";

const PROJECT: CourseStep[] = [
  {
    text: (
      <>
        A workflow imported for this course: it reads a list of names, <strong>GREET</strong> greets each, and{" "}
        <strong>LOUD</strong> shouts when a parameter says so. That is its <strong>flow</strong>: what the lines
        carry. Top left, under the canvas&apos;s bar, is <strong>Project</strong>: what the workflow needs beside its
        flow.
      </>
    ),
    target: PROJECT_PANEL,
    dock: "right",
  },
  {
    text: (
      <>
        Click <strong>Project</strong> to open it. It is part of the workflow, not a setting of N-WAVE: what it holds
        goes into the export and into each run. Folded, it is one line, and it is there for every workflow, empty when
        there is nothing beside the flow.
      </>
    ),
    target: PROJECT_PANEL,
    dock: "right",
    done: () => panelOpen(),
  },
  {
    text: (
      <>
        <strong>In the code</strong>, under <strong>Parameters</strong>, click <strong>greeting</strong>. No line
        carries a parameter, but steps read it: GREET stays bright on the canvas, the rest dims. The list under it
        names every node that reads it, print too, which runs as code.
      </>
    ),
    target: PROJECT_PANEL,
    dock: "right",
    done: ({ clicked }) => clicked.has("Parameter greeting"),
  },
  {
    text: (
      <>
        Click <strong>Edit in the Parameters node</strong> and set greeting to <strong>Hi</strong>. The Parameters
        node isn&apos;t on the canvas: values aren&apos;t data that flows. A reference file (a genome, say) is: a
        Parameters node with one stays on the canvas, connected to the steps that read it.
      </>
    ),
    target: PROJECT_PANEL,
    dock: "right",
    done: (context) => (parameterValue(context, "greeting") ?? "").trim() === "Hi",
  },
  {
    text: (
      <>
        <strong>Code outside the flow</strong> runs, but no data goes in or out of it.{" "}
        <strong>Code after the workflow</strong> runs when the workflow is done (<code>onComplete</code>), and{" "}
        <strong>Script code</strong> sets <code>params.names</code> before the processes. Click <strong>print</strong>,
        then <strong>Open its code</strong>: a line that prints a banner, run for what it does.
      </>
    ),
    target: PROJECT_PANEL,
    dock: "right",
    done: ({ nodes, openPanels }) =>
      openPanels.some((id) => nodes.find((node) => node.id === id)?.data.label === "print"),
  },
  {
    text: (
      <>
        <strong>Files</strong> are the project&apos;s other files. Open the folder <strong>bin/</strong> and click{" "}
        <strong>greet.sh</strong>: GREET runs it, so GREET lights up. Nextflow puts <code>bin/</code> on the path of
        every task. <strong>Open</strong> shows what it says.
      </>
    ),
    target: PROJECT_PANEL,
    dock: "right",
    done: ({ clicked }) => clicked.has("File bin/greet.sh"),
  },
  {
    text: (
      <>
        <strong>lib/Banner.groovy</strong> is the class print calls, and <strong>assets/names.txt</strong> the list of
        names that <code>params.names</code> points at. Where a file is used is found in the code: a good guess, not a
        proof. <strong>Add files</strong> puts your own into a folder, and the bin icon removes one.
      </>
    ),
    target: PROJECT_PANEL,
    dock: "right",
  },
  {
    text: (
      <>
        <strong>Configuration</strong> has two. The <code>nextflow.config</code> <strong>written by N-WAVE</strong> is
        the one runs and the export use: <strong>Open</strong> shows it. <strong>As imported</strong> is the
        project&apos;s own, kept as it is, with the files it includes and its profiles. Click{" "}
        <strong>As imported</strong>. The step settings N-WAVE could read from it went into the nodes; the import
        notes name the rest.
      </>
    ),
    target: PROJECT_PANEL,
    dock: "right",
    done: ({ clicked }) => clicked.has("As imported"),
  },
  {
    text: (
      <>
        <strong>That&apos;s beside the flow.</strong> An imported nf-core pipeline brings its <code>lib/</code>,{" "}
        <code>bin/</code> and <code>assets/</code> along, and they show here. <strong>Export project</strong> writes
        them next to <code>main.nf</code>, and a run gets them next to its script. Building Workflows in the wiki has
        the Project panel in full.
      </>
    ),
    dock: "right",
  },
];

/** The canvas part of each course (the home page course has none: pages/home/HomeTutorial.tsx). */
export const COURSE_STEPS: Record<Exclude<CourseId, "home">, CourseStep[]> = {
  canvas: CANVAS,
  "import-export": IMPORT_EXPORT,
  "own-steps": OWN_STEPS,
  "large-workflows": LARGE,
  branches: BRANCHES,
  project: PROJECT,
  studies: STUDIES,
  "nfcore-modules": NFCORE,
  ...ADVANCED_COURSE_STEPS,
};
