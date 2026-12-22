N-WAVE can open Nextflow code as a workflow on the canvas: scripts N-WAVE exported, and
scripts written by hand. **Import Workflow** on the home page takes:

| What | How |
| --- | --- |
| A script (`.nf`) | **Choose File**, or paste it into **Nextflow Source** |
| A project zip | **Choose File** with the zip, for example one from **Export** → **Download project** |
| A project folder | **Choose Folder** |

For a project, N-WAVE reads `main.nf` (or, without one, the top-most script with a
`workflow { … }` block), the scripts its includes point to, `nextflow.config` and the files in
`inputs/`.

The project's other files are kept with the workflow as they are: `lib/` (Groovy classes such
as `WorkflowMain`), `bin/` (scripts the processes call), `assets/` (schemas, MultiQC
configuration), module templates, `nextflow_schema.json` and the rest. Each run gets them next
to its script, where the code finds them (`projectDir`), and **Download project** writes them
back. Scripts no include reaches (a module the pipeline no longer calls, a test script) are
kept the same way. Hidden files and folders (`.git`, `.github`, …) and Nextflow's `work/` folder are left
out. So are files larger than 50 MB, or past 512 MB for the whole project; the import notes
name them. Deleting the workflow deletes its files, and **Duplicate** copies them. The
config files are kept too, under **Configuration** in the Project panel; see
[Config files](#config-files). The
**Files** part of the canvas's **Project** panel lists them, with the nodes that use each
([Building Workflows](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows#the-project-panel-what-the-workflow-needs-beside-its-flow)).

### Config files

N-WAVE reads `nextflow.config` as Nextflow does for a run without a profile. A file it includes
(`includeConfig 'conf/modules.config'`) is read in its place, and so are the files that file
includes. Only files of the project count, named by a plain path. A file a profile includes
(`test { includeConfig 'conf/test.config' }`) isn't read, nor is one a condition chooses
(`params.x ? 'a.config' : 'b.config'`).

The step settings come from every `withName:` block that picks a step. N-WAVE matches its
selector as Nextflow does: against the step's name, or the calls that lead to it through the
project's subworkflows (`.*:ALIGN_STAR:STAR_ALIGN`). Of several blocks, the last one wins. The
node takes what it can hold and write back as it was:

- the arguments (`ext.args`) and the prefix (`ext.prefix`), as a string;
- CPUs, memory and time as a number, a size or a duration;
- whether the step publishes its outputs: a `publishDir` that isn't `enabled: false`.

An expression (`{ [ '--a', params.b ? '--c' : '' ].join(' ') }`, `{ 6.GB * task.attempt }`)
or arguments that read a parameter the workflow doesn't set are left out, and the import notes
count them. When the project's config goes into runs and the export as written, such a setting
still applies there: the nf-core node's panel shows it, read-only, under **Settings from the
project's config**.

These parts of the config go into every run and into the export as they are:

- the `plugins` block, with the versions it pins (`id 'nf-schema@2.7.3'`);
- the `process` settings for all steps and by label (`withLabel:process_high { … }`): the
  resources nf-core modules ask for through their labels. A run's own limits come after, so
  a step never gets more than the execution settings allow;
- `env`, `process.shell` and the `validation` block;
- the least Nextflow version `manifest.nextflowVersion` asks for (`'!>=25.04.0'`). A run uses
  that version when the one chosen in the execution settings is older, and says so in its
  output. The exported README names it.

Left out are the settings N-WAVE makes itself: the error strategy, the executor, where steps
publish, and the `withName:` blocks (they are in the nodes). A setting that calls a function the
config defines (`check_max(…)` in older nf-core pipelines) is left out too, because runs don't
read the config that defines it. The Project panel names what was left out.

The config's parameters and profiles stay with the project. A run doesn't read them until
they are in a Parameters node: **Use in runs** puts a parameter's value there, and **Use the
config's values in runs** does it for every parameter the workflow reads and nothing in it
sets. A profile with parameters (`test`, `test_full`) has its own **Use in runs** under
**As imported**. A value that is code (`"${projectDir}/assets/x"`) can't be taken; the panel
says so. A profile's other settings choose containers or a cluster: that is a run profile in
the execution settings.

N-WAVE writes its own `nextflow.config` from all of this; the Project panel shows it and the
project's own files. A run leaves the project's `nextflow.config` out, because Nextflow would
read it from the script's folder by itself. **Download project** writes N-WAVE's
`nextflow.config` in its place, and the other config files go along as they are.

### nf-core modules and subworkflows

A pipeline brings its own copies of the nf-core modules and subworkflows it uses
(`modules/nf-core/…`): the versions its `modules.json` pins, with its patches in place. Its
steps become nf-core nodes from N-WAVE's catalog, and they still run the project's copies:
runs and **Download project** use those files, not the catalog's. A step runs the catalog's
version instead when the project's copy takes other inputs than the node, or lacks an output
the workflow reads from it. The import notes name those steps, and the step's panel says which
version it runs.

## What becomes what

| In the code | On the canvas |
| --- | --- |
| A process the script defines or includes from the project | A step that keeps its code: open it to read or edit it, its inputs and outputs are ports |
| A named workflow (subworkflow) the script defines or includes from the project | Its steps, each a node of its own (see [Pipelines made of subworkflows](#pipelines-made-of-subworkflows)) |
| An nf-core module or subworkflow (`modules/nf-core/…`) | The nf-core node, with its settings from `nextflow.config` (`ext.args`, …). A value the call gives as code (`params.skip_qc \|\| !params.fasta`, a variable) is kept as that code: its setting is a Groovy expression. A value given as channel code (a branch's output, `ch.map { … }.collect()`) gets an input on the node, connected to a node with that code. A value that is a channel set in an if/else (a genome size a step works out, or the parameter's value) gets an input on the node, connected to where it is set in each arm. A value an arm sets by channel code (`labels = a.mix(b).collect()`) is connected to a node with that code, and a value one node makes in another workflow (passed down as a take) is connected to that node. A variable set in several places in another way can't be read there: the setting keeps its text and the import notes say which to check. An nf-core subworkflow that takes values only (no channels) runs on its own |
| A step from your node library, unchanged | That custom node |
| `STEP(ch_reads)`, `STEP.out.reads` | Connections between steps. So are `STEP { ch_reads }` and `(a, b) = WORKFLOW(…)` |
| `if` / `else if` / `else` and `switch` whose arms call steps | A **Branch** node with each arm's steps, connected as the code reads (see [Branches and loops](#branches-and-loops)) |
| `for` and `while` loops | Code nodes, with a warning (see [Branches and loops](#branches-and-loops)) |
| Other channel code (`channel.fromPath(…)`, `.map { … }`, `.branch { … }`, `.view()`) | Channel operator nodes, one per block of code, with the script's variable names |
| A channel collected a line at a time (`ch_versions = ch_versions.mix(FASTQC.out.versions)` after each step) | One channel operator node, `ch_versions = ….mix(…)`, with an input for each step it collects from (see below) |
| `params.x = 5`, `'text'`, `true` | A Parameters node |
| File Input, Samplesheet, Filter lines, Change text, Join files and Display Output code N-WAVE wrote | Those nodes again, with their settings and, from a project, their files |
| Comments above a step, `/* Note: … */` | Kept with the step; notes |
| Everything else: functions, plugin includes, params set from code, a `params { }` block, the `output { }` block, `publish:`, `onComplete:` and `onError:` | **Code nodes** that keep the code as written and say where in the script it goes |

Pipelines collect from many steps into one channel, a line at a time: tool versions, or
MultiQC's files. When every line after the first only adds to the channel (`x = x.mix(…)`, or
all `x = x.concat(…)`) and nothing reads it before the last one, the lines import as one node,
written back as one `mix` (or `concat`) where the last line was. An `if` that only adds to the
channel stays a branch, and its arm's steps connect to that node. Where something reads the
channel in between, or an assignment does more than add, the lines stay as they are.

Nothing is dropped: when N-WAVE has no node for something, it keeps the code. A call to a
process N-WAVE can't read (its file wasn't part of the import) stays as channel code, and the
workflow check lists it under **Import notes**.

A DSL1 pipeline (processes that read and write channels by name with `from` and `into`, and no
`workflow` block) imports with its processes connected by those names. The channels its code
makes outside processes aren't drawn, and the workflow check doesn't ask for its inputs to be
connected. Nextflow 22.12 and later don't run DSL1, so N-WAVE can't run or export it as it is:
port it to DSL2 to run it.

## Pipelines made of subworkflows

Most pipelines, and all nf-core pipelines, are made of subworkflows in several files:
`main.nf` calls a workflow in `workflows/`, which calls subworkflows in `subworkflows/local/`,
which run the modules. Import the **whole project folder** (or a zip of it) to see their steps;
`main.nf` on its own can only show the calls, and the workflow check's **Import notes** say
which files are missing.

On import, each call of the project's own subworkflows is written out as the steps it runs:

| In the code | On the canvas |
| --- | --- |
| A subworkflow that calls no other subworkflow of the project | Its steps, in a **group** named after it |
| A subworkflow that calls others (the pipeline's main workflow) | Its own steps, outside the groups |
| What the call gives the subworkflow (its `take:`) | Connections into the steps that read it |
| What the caller reads from it (`ALIGN.out.bam`, its `emit:`) | Connections from the steps that make it |
| Variables or steps with the same name in two subworkflows | Told apart: `ch_versions_align_star`, `FASTQC_2` |
| A subworkflow with `publish:`, `onComplete:` or `onError:`, or one N-WAVE placed as one node | One step that keeps its code |
| An nf-core subworkflow from the catalog | The nf-core node |
| Functions from the project's files (`nfCoreLogo`, …) | Code nodes, each function once |

The nf-core pipelines rnaseq, chipseq, atacseq and sarek import this way with every step they
call as a node, in a few seconds for sarek's 340 steps.

**Group subworkflows**, in the import dialog, is on by default: each subworkflow's steps come in
as a group you can
[fold](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows#folding-a-group-and-stepping-in)
into one node. The pipeline opens unfolded, and with more than 60 steps its
[channel code hidden](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows#hiding-channel-code). Switch it off to get every step side by side, as one flat workflow without groups
(the same steps, written without subworkflows). A subworkflow's steps in an if block stay in
their branch, outside the group. Its steps after such a block, when the block reads the group's
output, stay outside the group too, and the import says so: a subworkflow is called in one
statement, before the block. With
[Groups and folding](https://github.com/HCIstudio/N-WAVE/wiki/Settings#features) switched off, the
option isn't shown.

Unfolded, such a pipeline opens fitted: far out, it is a metro map, each group a line in its color with its
name readable above its frame. Click a station to select its step, double-click it or click a group's name to
zoom in (see
[Finding your way on a large canvas](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows#finding-your-way-on-a-large-canvas)).

However long the pipeline, it is laid out in one line, left to right: its inputs on the left, its
outputs on the right, and every connection running to the right (see [Positions](#positions)). Zoom
out to see it whole, or zoom in on a part.
**Fold all groups**, at the top left, shows each subworkflow as one node; **Step in** on one
shows and edits its steps (see
[Folding a group, and stepping in](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows#folding-a-group-and-stepping-in)).

## Branches and loops

Nextflow chooses steps with Groovy's `if` on the parameters, as nf-core pipelines do for a
tool (`params.aligner`) or an optional step (`params.skip_qc`). On import:

| In the code | On the canvas |
| --- | --- |
| `if (…) { STAR(…) } else { HISAT2(…) }` | A Branch node, a step in each arm |
| `else if (…)` | One more arm of the same Branch |
| `if (!params.skip_qc) { FASTQC(…) }` | A Branch whose else arm has no steps (a skip flag) |
| An `if` inside an arm | A Branch in that arm (nested) |
| `switch (params.aligner) { case 'star': … }` | A Branch with an arm per case (`case 'a': case 'b':` is one arm, `default` the else), and a warning: it is written back as `if` / `else if`, since Nextflow's strict syntax has no `switch` |
| `ch_bam = STAR.out.bam` in each arm, `REPORT(ch_bam)` after | A connection from each arm's step into REPORT; only one arm runs, so REPORT reads one |
| `ch_versions = ch_versions.mix(FASTQC.out.versions)` in an arm | A connection from FASTQC's versions to where `ch_versions` goes, when FASTQC runs |
| `ch_trimmed = ch_reads` in an arm | A connection that holds in that arm only (dashed in its color) |
| A channel set in several `if` blocks one after another (`if (a) { ch = A.out } … if (b) { ch = B.out }`) | A connection from each block. A block's value holds only where no later block sets the channel again: its connection is dashed and says in which arms (`Only in the arms else (not a) and else (not b)`). The export writes each later block taking over from the one before (`} else { ch_2 = ch }`) |
| Other channel code in an arm (`.map { … }`) | A channel operator node in the arm |
| The same step called in two arms | Two nodes, the second named `…_2` |
| `for (…) { … }`, `while (…) { … }`, `.recurse()` | Code nodes, with a warning |

Branches stay code when N-WAVE can't show them as steps and connections: an `if` that calls no
step, or an arm whose step's inputs it can't connect. The export writes branches as `if` /
`else if` / `else`, each channel the arms set starting as `channel.empty()` before them; it
passes `nextflow lint`, and import, export, import gives the same script.

**Loops.** Nextflow runs a step once per item of a channel, so a workflow rarely needs a loop:
`channel.of('a', 'b') | STEP` runs STEP twice. The strict syntax (`nextflow lint`, and Nextflow
from 26.04) rejects `for` and `while`. N-WAVE keeps an imported loop as code, as written, and
says so; rewrite it as a channel to run it with a strict Nextflow. Building branches on the
canvas is on the [Nodes](https://github.com/HCIstudio/N-WAVE/wiki/Nodes#branches-if--else-if--else)
page.

## Positions

Scripts N-WAVE wrote end with one comment line, `// N-WAVE layout: …`, with each step's place
and label. Import puts the steps back there. Without that line, steps are laid out left to
right in the order they run: each group's steps together in its box, each branch arm's steps
together in its lane, and next to what feeds them. An input goes just before the step that
reads it, not at the far left. Each step moves as far left as what feeds it allows, so a wide
node doesn't leave a gap next to the narrow ones in its column, and a node gets the room its
longest line of text takes.

A long pipeline stays one line, however wide: it isn't wrapped into rows, and no step is placed
above or below to save room, so data always runs to the right. Each step is level with the
steps it connects to where there is room, so a chain of steps is a straight line. Where data
leaves a group and comes back into it, the group goes where most of its data is, and the line
that comes back runs to the left. Code that nothing connects (code run for its effect, a check
of the parameters) is in rows below the pipeline.

## Import, export, import

Export and import give each other's results back: importing what N-WAVE exported gives the
same canvas, and exporting it again gives the same code. This holds for the single script
(**Download script**) and for the project (**Download project**), where processes and named
workflows live in `modules/local/` and `subworkflows/local/`. Groups of steps come back as
groups: the layout line marks their steps with their group and its color
(`FASTQC 380,80 "FastQC" @READ_QC#2`), and their steps import as nodes of their own, in the
group's color.

Imported code with an entry `workflow { }` (a script, a folder, a zip or GitHub) is run and
exported as a project
[as written](https://github.com/HCIstudio/N-WAVE/wiki/Exporting-Projects#an-imported-project-as-written),
with the edits made on the canvas in its own code. **Download script** writes it in N-WAVE's
layout (steps called by name, outputs read as `STEP.out.x`, code N-WAVE has no node for in its
place); from then on that code stays the same. A project made of several files can be exported as one script; its
helper functions then move to the top of that script.

## Demo 4: nf-core/rnaseq imported from GitHub

The built-in **Demo 4 - nf-core/rnaseq imported from GitHub** is what this import makes of
nf-core/rnaseq 3.27.0, from its release zip on GitHub: the same pipeline that Demo 2 runs as one
node and Demo 3 rebuilds from library nodes, here with every process, module, subworkflow and
channel step as a node (about 350). It opens with
[channel code hidden](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows#hiding-channel-code)
and, zoomed out, as a [metro map](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows#finding-your-way-on-a-large-canvas).
Its import warnings and `main.nf` are kept, as for any import. Like the other demos it is
read-only: duplicate it to change it. It is made by importing the zip in N-WAVE with
`frontend/scripts/demo/importDemoWorkflow.ts`, so it stays what an import makes.

## See also

- [DAW model](https://github.com/HCIstudio/N-WAVE/wiki/DAW-Model): importing a workflow that
  isn't Nextflow code, or was only sketched
- [Exporting projects](https://github.com/HCIstudio/N-WAVE/wiki/Exporting-Projects): what
  the exported code and project look like
- [Building workflows](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows)
- [Workflow analysis](https://github.com/HCIstudio/N-WAVE/wiki/Workflow-Analysis): what
  BioFlow-Insight finds in a workflow's code
