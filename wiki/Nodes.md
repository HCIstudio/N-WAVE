Every node from the **+** (*Add node*) menu, by kind. Double-click a node to open its panel:
**Settings**, **Code** (the Nextflow it adds) and **Results** (what its tasks produced in the
last run). Every node also has a **Label**.

**Kinds:** [Inputs](#inputs) · [Operators](#operators) · [Text files](#text-files) ·
[nf-core steps](#nf-core-steps) · [Custom steps](#custom-steps) ·
[Branches](#branches-if--else-if--else) · [Output](#output) · [Note](#note)

## Inputs

### File Input

Files from your computer. Click **Upload File(s)** on the node, or drop files into its panel,
which also lists, selects and removes them. A file with the same name replaces the old one.
Files up to 256 KB are saved with the workflow; larger ones must be uploaded again after a
reload. Binary files such as `.fastq.gz` arrive unchanged.

### Samplesheet

An nf-core-style samplesheet (`sample,fastq_1,fastq_2,…`), typed in, loaded from a `.csv`
or started from the **rnaseq template**. Each row becomes one sample, as nf-core modules
expect it: `[ meta, [ reads ] ]`. Choose which columns hold the sample id and the reads; the
panel lists the parsed samples and any problems. Reads are names of files uploaded to a File
Input, URLs, or (where Nextflow runs on the computer itself) absolute paths.

### Parameters

Named values (**Text**, **Number**, **True/false**) and **Reference files** such as a genome
FASTA, GTF or index. Each becomes `params.<name>`, so it can be changed when the exported
project runs (`--fasta …`), and node settings can use it as `${params.name}`. Every reference
file is an output to connect; its value is an uploaded file name, a path or a URL. A
Parameters node with values only is held in the canvas's **Project** panel, not drawn on the
canvas: its chips show where each value is read
([Building Workflows](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows#the-project-panel-what-the-workflow-needs-beside-its-flow)).

## Operators

### Channel Operator

Nextflow channel code between nodes, for what plain connections can't do: join a BAM with its
index by sample, mix reports for MultiQC, filter samples, branch, combine, group or collect. It
runs no tool: the code is part of the workflow, and costs no task. Start from a **Template** and
edit the **Channel code**; it reads `input.<port>` and assigns `output.<port>`. The ports are
set in **Inputs** and **Outputs**.

There is a template for each of Nextflow's
[channel operators](https://www.nextflow.io/docs/latest/reference/operator.html), most written
for samplesheet rows (`[ meta, files ]`):

| Group | Operators |
| --- | --- |
| Filtering | `filter`, `unique`, `distinct`, `first`, `last`, `take`, `randomSample`, `until` |
| Transforming | `map`, `flatMap`, `flatten`, `transpose`, `groupTuple`, `buffer`, `collate`, `collect`, `toList`, `toSortedList`, `reduce`, `toInteger` |
| Combining | `join`, `mix`, `concat`, `combine`, `cross`, `merge` (Nextflow advises against it: join by a key instead) |
| Forking | `branch`, `multiMap`, `tap`, `set` |
| Splitting files | `splitCsv`, `splitText`, `splitFasta`, `splitFastq`, `splitJson` |
| Counting and maths | `count`, `countLines`, `countFasta`, `countFastq`, `countJson`, `min`, `max`, `sum` |
| Other | `collectFile`, `ifEmpty`, `view`, `dump`, `subscribe` |

The ones used most are in the node menu on their own: **Filter**, **Map**, **Flat map**,
**Join** and **Collect** add a Channel Operator that starts from that template.

The templates for `filter`, `map` and `flatMap` take each item apart. When the node's input is
connected to an output whose items are known (a step's `tuple val(id), path(tif)`, a
samplesheet's `[ meta, reads ]`, single files), choosing the template writes the closure for
those parts (`{ id, tif -> … }`), and **Fit the code to them** does so for code already there.
Parts the code doesn't use are written with a leading `_` (`_tif`), as Nextflow asks.

A `filter` that compares one part with a value (`id == 'gv'`, `!meta.single_end`,
`row.depth >= 10`) shows a form above the code: **Keep the items where** a part (or a property
of it), a comparison and a value. Text is compared as text, numbers as numbers. Anything more
(`||`, a method call) stays code.

Channel code from an imported script is a Channel Operator too. When the script didn't name it
(code given straight to a step, or code that names no channel, such as `.view()`), its label
says which operators it applies (`filter`, `channel.fromPath → map`) and its subtitle what the
first is given; a named channel keeps its name, with that below it.

## Text files

Steps N-WAVE writes for you that work on the **contents of text files**, for small text
workflows and the tutorial. Each runs as a process of its own, one task per file (with
`grep`, `sed`/`tr` or `cat`), and its strip on the canvas says **Text step**. To filter,
change or gather a channel's items without running anything, use a
[Channel Operator](#channel-operator) instead: it is plain Nextflow and costs no task.

### Filter lines

Keeps the lines of text files that match **Filter Text**: **Contains**, **Starts With**,
**Ends With** or **Matches (Regex)**; upper and lower case count as different. **Negate**
keeps the other lines. **File Selection** limits it to some of the incoming files (none
ticked: all); that part is a channel `filter` by file name, before the step. For a channel's
items, use the Channel Operator's `filter`.

### Change text

Changes the text in files: **Change Case** (upper or lower case) or **Replace Text**
(**Find** → **Replace With**). For a channel's items, use the Channel Operator's `map`.

### Join files

Joins the text files it receives into one, with a **Separator** between them. Its input
takes any number of connections. To gather a channel's items without joining files, use the
Channel Operator's `collect` or `mix`.

## nf-core steps

Installed from the [nf-core library](https://github.com/HCIstudio/N-WAVE/wiki/nf-core-Library).

### nf-core module

One tool, such as FastQC, Trim Galore or STAR. Its ports are the module's inputs and outputs,
explained under **About this nf-core module** with links to its documentation. Settings:

- **Module inputs**: the values the module takes.
- **Extra arguments**: options passed to the tool (`ext.args`).
- **Output prefix**: the output file names; `${meta.id}` is the sample.
- **Save outputs**: copies the outputs to `results/<node name>/` (on by default).
- **Resources**: CPUs, memory and time for this step (**Override defaults**).

In a workflow imported from a project, the panel says which version the step runs: the
project's own copy of the module (the version it pins, with its patches) or N-WAVE's catalog
version (see [Importing Workflows](https://github.com/HCIstudio/N-WAVE/wiki/Importing-Workflows#nf-core-modules-and-subworkflows)).
The same goes for an nf-core subworkflow.

### nf-core subworkflow

Several modules wired together by nf-core, such as `bam_sort_stats_samtools`. Its settings are
the subworkflow's values, what an unconnected input gets, **Process config** for the processes
inside, and **Save outputs**.

### nf-core Pipeline

A complete nf-core pipeline, such as nf-core/rnaseq, run unchanged. The workflow then runs
that pipeline instead of a generated script, so it holds only the Pipeline node and the
inputs feeding it (Samplesheet, Parameters, File Input). Its settings come from the
pipeline's parameter schema; **Use the pipeline's test profile** runs it on its own test data.
See [Running the nf-core/rnaseq example](https://github.com/HCIstudio/N-WAVE/wiki/Running-the-nf-core-rnaseq-Example).

## Custom steps

Your own processes, made in the **Custom process** editor or with **Convert to custom node**
on any node's **Code** tab. Their settings are the ones you declared. See
[Custom nodes](https://github.com/HCIstudio/N-WAVE/wiki/Custom-Nodes) and
[Node packs](https://github.com/HCIstudio/N-WAVE/wiki/Node-Packs).

## Branches (if / else if / else)

A **Branch** runs one of several sets of steps, chosen by conditions on the workflow's
parameters: the first arm whose condition holds runs, and when none does, the **else** arm
(which may have no steps). It is how nf-core pipelines choose a tool (`aligner`) or skip a step
(`skip_qc`). Branches are **Logic** nodes (fuchsia, a diamond in the previews): they run no
tool and change no data, they decide which steps run.

**On the canvas**

- The Branch node lists its arms: **if** with its condition, each **else if** with its own,
  and **else**. The arm that runs with the Parameters node's values now says **runs now**; the
  others are greyed out, and so are their steps. A dashed fuchsia line comes in from the
  Parameters node the conditions read.
- Each arm's exit has its color (if green, else if sky, indigo or teal, else amber). Dashed
  lines in that color lead to the arm's steps, and a lane of that color frames them.
- Where the arms meet again, the next step has a connection from each arm into the same input.
  Only one arm runs, so it counts as one connection (the workflow check doesn't flag it).
- A connection that holds in one arm only, a channel from before the branch that the arm passes
  on (`else { ch_reads_out = ch_reads }`), is dashed in the arm's color.
- A branch can be in an arm of another branch (nested). Its steps are in both.

**Building one**

1. In the + menu, under **Branches**: **If / else**, or **Switch on a parameter** (one arm
   per value of a parameter).
2. Double-click it and set each condition in its form: a parameter, a comparison and a value
   (**aligner** **is** `star`, **min_depth** **is more than** `10`, **skip_qc** **is off**).
   The form lists the Parameters node's parameters; **New parameter…** adds one there (and
   makes the Parameters node if the workflow has none). For anything else, **Write it as
   code** takes any Groovy condition, such as `params.depth > 10 && params.trim`.
   **Add else if** adds an arm; the bin removes one. For a switch, choose the parameter and
   give each case its value.
3. Draw a line from an arm's exit (on the right of the Branch node) to the top of a step: the
   step goes into that arm. While the line is drawn, the points on top of the steps light up
   and say which arm; the data ports are greyed out, as the line can't go there. The panel
   lists each arm's steps; the × takes one out.
4. Connect the steps as usual. The step after the branch takes a connection from each arm.

The workflow check says when an arm has no condition, a switch has no parameter or an empty
case, a branch has no steps, or a step reads a step of another arm of the same branch (only one
of them runs).

**In the code**

```nextflow
ch_bam = channel.empty()
if (params.aligner == 'star') {
    STAR(ch_reads)
    ch_bam = STAR.out.bam
} else if (params.aligner == 'hisat2') {
    HISAT2(ch_reads)
    ch_bam = HISAT2.out.bam
} else {
    BOWTIE2(ch_reads)
    ch_bam = BOWTIE2.out.bam
}
REPORT(ch_bam)
```

Each channel the arms set starts empty before the branch and is set in the arm that runs. A
switch is written this way too: Nextflow's strict syntax has no `switch`.

**Importing** (see [Importing Workflows](https://github.com/HCIstudio/N-WAVE/wiki/Importing-Workflows#branches-and-loops)):
`if` / `else if` / `else`, nested `if`s, `switch` (read as if / else if), arms with channel code
(`ch_versions = ch_versions.mix(FASTQC.out.versions)`), and arms that pass on a channel from
before become branches. A step called in two arms is two nodes (the second named `…_2`).
Blocks that can't be shown this way stay code: an `if` that calls no step, a loop.

**Limits:** steps in a branch can't be grouped, and a group can't be put in an arm. A
connection that holds in one arm only comes from an import; on the canvas, put the step that
passes the channel on in the arm instead.

## Output

### Display Output

Shows what reaches it. After a run, **Results of the last run** shows the real files; choose
one under **View File** or all of them, and download it as text, CSV or JSON.

## Note

Text on the canvas that explains the workflow. Notes have no ports and add no code.
