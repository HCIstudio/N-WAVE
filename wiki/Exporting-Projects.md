N-WAVE can hand a workflow over as plain Nextflow, to run without N-WAVE: on a server, a
cluster or a colleague's computer. **Export** in the bottom bar opens a dialog with the
choices; they work in the [browser demo](https://hcistudio.github.io/N-WAVE/) too.

| Choice | You get |
| --- | --- |
| **Download script** | The generated script (`<workflow>.nf`) on its own. **Copy script** puts it on the clipboard. |
| **Download project** | A zip with everything the run needs. |
| **Download DAW model** | The workflow as a [DAW model](https://github.com/HCIstudio/N-WAVE/wiki/DAW-Model), for other tools. |
| **Diagram** | A picture of the workflow: **SVG** or **PNG** for papers and slides, or **Mermaid** and **Dot** text that Mermaid and Graphviz draw. Of the **Editor** (the canvas as drawn, notes left out, one arrow per pair of steps); with the [metro map](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows#finding-your-way-on-a-large-canvas) on, of the **Metro map** (PNG only: the overview with its groups' frames and names); after **Analyse**, also of the **Specification graph** and the **Process dependency graph**, laid out as in their views, subworkflows framed ([Graph views](https://github.com/HCIstudio/N-WAVE/wiki/Workflow-Analysis#graph-views)). |

## The project

```
<workflow>/
├─ main.nf                # the workflow
├─ nextflow.config        # parameters, node settings, run profiles, and the execution report, timeline and trace
├─ modules/local/         # its own processes, one folder each
├─ subworkflows/local/    # its own named workflows, if any
├─ modules/nf-core/       # the nf-core modules it uses, at N-WAVE's pinned version
├─ subworkflows/nf-core/  # the nf-core subworkflows it uses, if any
├─ inputs/                # the uploaded files and samplesheets
├─ lib/, bin/, assets/, … # an imported project's other files, as they were
└─ README.md              # how to run it, and which inputs it expects
```

With [Nextflow](https://www.nextflow.io/docs/latest/install.html) and Docker installed:

```bash
unzip <workflow>.zip && cd <workflow>
nextflow run main.nf -profile docker
```

- Results go to `results/`; add `--outdir <folder>` to change that, and `-resume` to continue
  a run.
- Input files N-WAVE couldn't include (too large to keep, or not uploaded) are listed in the
  README as **not included**: put them in `inputs/` before running.
- A workflow imported from a project gets its other files back (`lib/`, `bin/`, `assets/`,
  …), with the `bin/` scripts executable. Where N-WAVE writes a file of its own (`main.nf`,
  `nextflow.config`, `README.md`), its file takes the place of the project's.
- Parameters from a Parameters node can be changed on the command line, for example
  `--fasta genome.fa`.
- The workflow's [run profiles](https://github.com/HCIstudio/N-WAVE/wiki/Run-Profiles) can be
  used in place of `docker`, for example `-profile slurm`.

## The code

The script reads like Nextflow written by hand:

- Steps are named after their labels (`FASTQC_RAW_READS`) and called by name; outputs are
  read as `FASTQC_RAW_READS.out.zip`. Channels are named after their nodes (`ch_samplesheet`).
- Code that adapts one step's output to the next step's input is written only where the two
  differ.
- Notes become `/* Note: … */` comments, and the last line, `// N-WAVE layout: …`, keeps the
  canvas positions, so [importing](https://github.com/HCIstudio/N-WAVE/wiki/Importing-Workflows)
  the code gives the same canvas back.
- [Groups of steps](https://github.com/HCIstudio/N-WAVE/wiki/Building-Workflows#groups-of-steps)
  are named workflows (subworkflows) the workflow calls.
- In a project, processes and named workflows are in `modules/local/` and
  `subworkflows/local/` and included from `main.nf`. Steps that use N-WAVE's helper functions
  (Filter lines, Change text) stay in `main.nf`, where those functions are.

## An imported project, as written

Imported code with an entry `workflow { }` (a script, a folder, a zip or GitHub) is exported
(and [run](https://github.com/HCIstudio/N-WAVE/wiki/Running-Workflows)) as its own code, not
rewritten in N-WAVE's layout:

- Workflows not edited on the canvas are written as they were: the same files, comments,
  names and order.
- An edit is made in the workflow's own code, in its place: a changed setting changes that
  argument, a removed step takes its call out (with what read only its outputs, such as its
  versions), and code changed in a node changes that statement. The rest of the file stays
  as it was.
- A renamed group keeps its file and is included under the new name
  (`include { ALIGN_STAR as ALIGN_STAR_2 } from …`).
- Steps grouped become a workflow in a file of their own
  (`subworkflows/local/<group>/main.nf`); where they were, their workflow is called, and what
  read their outputs reads the group's (`GROUP.out.bam`), also in the emits.
- A group ungrouped is written out in the workflow that called it: its code as written in place
  of its call, what the call passed in place of its takes, and what read its outputs reading
  what it emitted. Its own names that the calling workflow has too get the group's name added
  (`ch_versions_align_star`), and its includes come along.
- A reconnected input changes that argument, also where the code writes the channel inline
  (`CREATE(intervals.map { … })` becomes `CREATE(intervals)`).
- Only a workflow whose takes or emits change, or whose edit can't be placed in its code, is
  written in N-WAVE's layout, with the workflows that call it.
- The project's `nextflow.config` is kept as written; N-WAVE's changes (run profiles, node
  resources, reports) come after it.

## A workflow with an nf-core Pipeline node

The project holds the launch instead of a script: `run.sh`, `params.json`, the inputs, a README
and, with run profiles, `profiles.config`. Nextflow downloads the pipeline on the first run:

```bash
bash run.sh
```

The script download is a single launch script that writes `params.json` and starts the
pipeline.

## See also

- [DAW model](https://github.com/HCIstudio/N-WAVE/wiki/DAW-Model): the workflow in a form
  that doesn't belong to Nextflow, for other tools
- [Importing workflows](https://github.com/HCIstudio/N-WAVE/wiki/Importing-Workflows): opening
  an exported project, or any Nextflow script, on the canvas
- [Running workflows](https://github.com/HCIstudio/N-WAVE/wiki/Running-Workflows) in N-WAVE
  itself
- [nf-core library](https://github.com/HCIstudio/N-WAVE/wiki/nf-core-Library): how modules
  become nodes
