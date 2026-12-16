A workflow is a set of **nodes** on a canvas, connected from outputs to inputs. N-WAVE
writes the Nextflow script from it. What each node does is in the
[Node reference](https://github.com/HCIstudio/N-WAVE/wiki/Nodes).

## Starting a workflow

On the home page:

- **New Workflow** offers an **Empty workflow**, the **QC of FASTQ files** template (FastQC on
  two test samples and a MultiQC report), or an editable copy of a built-in demo. **Import
  Workflow…** at its top opens the import instead.
- **Import Workflow** reads a Nextflow script (`.nf`, pasted or from a file), a project zip or
  a project folder and draws it on the canvas; what it couldn't import as written is listed
  under **Import notes** in the workflow check
  ([Importing workflows](https://github.com/HCIstudio/N-WAVE/wiki/Importing-Workflows)).
- On a workflow card: **Edit** (name and description), **Duplicate** and **Delete**.

The three **built-in demos** are read-only. The first change you make asks whether to
**Make a copy**: the copy opens with your change, and the demo stays as it is. **Just look**
keeps it unchanged.

Workflows save automatically a couple of seconds after each change (**Save Workflow** in the
bottom bar saves at once).

## Adding and editing nodes

- **+** (*Add node*, top right) lists the nodes by kind, with a search. From there you also
  open the **nf-core Library**, the **Custom process** editor and **Node packs**.
- **Double-click** a node to open its panel. Its tabs: **Settings**, **Code** (the Nextflow it
  adds) and **Results** (what it produced in the last run).
- **Delete** a node with its panel's delete button, the **Delete** key, or by dragging it onto
  the bin, which appears at the bottom right (above **Runs**) while a node is dragged; the
  pointer decides. **Undo** brings a deleted node back. Hover a connection and click **×** to
  remove it.

The strip on top of each node says its kind, in its color: **Input** (light blue, where data
enters), **nf-core** (green, tested nf-core tools), **Custom step** (violet, processes written
by hand), **Text step** (teal, Filter lines, Change text and Join files: steps N-WAVE writes on
the contents of text files, each a process of its own), **Operator** (grey, channel code: it
reshapes the data between steps and runs no tool), **Logic** (fuchsia, Branch nodes that choose which steps run,
see [Branches](https://github.com/HCIstudio/N-WAVE/wiki/Nodes#branches-if--else-if--else))
and **Output** (yellow, where results come out). The legend
is on the home page and on the Help page, which the canvas's **?** button opens.

## Finding your way on a large canvas

- **Find a step** (top left of the canvas, or **Ctrl+F** / **⌘+F**): type part of a step's
  name, its process name in the code, or a group's name; the matches are listed as you type,
  best first. Choose one (click it, or the arrow keys and **Enter**) to zoom to it and outline it
  for a moment. A step in a [folded group](#folding-a-group-and-stepping-in) steps into the
  group first, and [hidden channel code](#hiding-channel-code) is shown again; a group goes to
  its frame or folded node. **Escape** closes it. It works in read-only examples and the
  browser demo too.
- **A step's path**: select one step and the canvas highlights where its data comes from (the
  steps and connections it depends on, upstream) and where its results go (what it affects,
  downstream); everything else is dimmed. A [folded group](#folding-a-group-and-stepping-in)
  is on the path when any of its steps is, and with
  [channel code hidden](#hiding-channel-code) the path follows the dotted lines through it.
  Clear the selection (click the empty canvas) to see everything again. While a run goes,
  nothing is dimmed, so its colors show. It can be switched off for everyone in
  [Global Settings → Features](https://github.com/HCIstudio/N-WAVE/wiki/Settings#features).
- **Fit view** (the first button at the bottom left) zooms to fit the whole workflow (where that
  shows the metro map, with room at its sides for the names at its edges, more on the right,
  where names run); the
  buttons next to it zoom in and out. A workflow opens fitted. The fit keeps the steps clear of
  what is drawn over the canvas (the minimap, the zoom buttons, the bars, the course card), as far
  as the steps stay readable: a large workflow keeps the zoom it fits at. Going to a step or a
  group does the same. When the run panel opens over steps of a workflow that is in view as a
  whole, the canvas zooms out to show them above it, and never zooms in.
- **Steps or map**: the bar at the top left of the canvas chooses how the workflow is drawn.
  **Auto** (the default) draws the steps and switches to the metro map when you zoom far out;
  **Steps** always draws the steps, however far out; **Map** always draws the metro map, however
  close in, to follow its lines step by step. The choice is kept in this browser.
- **Far out**, as when a large workflow is seen whole, the workflow is drawn as a **metro
  map**: each step is a station, each group a line in its color, and the connections run level,
  upright or at 45°. Lines into one step run **side by side** into it, ordered by where they come
  from, so none crosses another there, and the station is as tall as the lines meeting at it;
  lines out of a step leave it the same way. On their way, two lines never run over each other or
  through a station they don't stop at: no part of a line, level, upright or slanted, passes a
  station it isn't connected to, and none runs out past its ends and back (a spike) or around a
  group to reach a neighbor: where only crossing a station would avoid that, the line crosses it.
  Lines of one group side by side are drawn in a few shades of its color, so they can be told
  apart. Where a group's line meets another color, the station is drawn
  white, as an interchange; connections between groups are thin.
  - The map is **one view**: it is laid out once, for the zoom the whole workflow fits at, and
    zooming in or out only makes it larger or smaller (its lines, stations and names grow up to
    1.6 times their size, then keep it). Nothing moves or is drawn again differently as you zoom,
    except that stations of steps close together on the canvas are drawn smaller, so they don't
    cover each other, and grow to their full size as zooming in makes room.
  - **Every connection is drawn.** Connections between groups, through channel code or between
    steps far apart are thin. Those out of a step that feeds more than four others, or into one
    that gathers from more than four (a reference read by many steps, a report collecting from
    all), are also thin and faint, so the lines data flows along from step to step read first;
    a group's own lines are never faint. Every line is drawn whole, from the step it leaves to
    the step it reaches. Hover a station, point at a line, or select a step, and its connections
    are drawn in full on top.
  - **What a line carries**: point at a line and it lights up, the others fade, and a note beside
    the pointer names the two steps, each channel on it (the output it leaves by, the input it
    goes into, its name in the script where it has one) and the channel code it runs through. Two steps have one line between them,
    however many channels connect them.
  - **Junctions.** With channel code hidden, data that goes from several steps through the same
    channel code to several other steps (a pipeline's prepared references, read by most of its
    steps) meets at a **junction**: a small dot just right of the steps it comes from (never past
    the middle of the steps it reaches), one thin line in from each of them and one out to each
    step it reaches, instead of a line from every step to every other. A junction's lines share
    a few tracks, as trunks, and branch off near their steps. Hover a junction to see the code's name and light up its lines. Channel code is a small amber station, an
  [If](https://github.com/HCIstudio/N-WAVE/wiki/Nodes#branches-if--else-if--else) a small
  diamond. Small dashes move along the lines, from each step to the next, as data flows (along
  the lines only, stopping short of the stations) (in a
  very large workflow only along a selected or hovered station's lines and into and out of
  running steps; not with reduced motion).
  - The names that fit are drawn beside their stations, the most connected first, never over a
    station and off the lines where there is room; hover a station to see its name. Zoomed in on
    the map (with **Map** chosen), the names left out come back where they fit.
  - A small banner at the top says that the view is a simplified overview; its **Legend** explains
    the stations, lines, shades, faint lines, junctions and run colors. Into and out of the
    map, the map and the steps fade into each other, so it is clear the view changes.
  - **Export → Diagram → Metro map** saves the map as a PNG, with the groups' frames and names
    ([Exporting](https://github.com/HCIstudio/N-WAVE/wiki/Exporting-Projects)).
  - An nf-core subworkflow that **runs no tasks** (such as the template's `UTILS_NFCORE_PIPELINE`
    or `UTILS_NFVALIDATION_PLUGIN`, which check the parameters, print the help and a summary and
    check the Nextflow version) is a small dim station without a name, as channel code is; its
    step says "runs no tasks", and its panel explains why it has nothing inside.
  - Click a station to select its step (its [path](#finding-your-way-on-a-large-canvas) lights
    up); double-click it to zoom to the step (with **Map** chosen, this goes back to **Auto**,
    so the step is drawn). Drag anywhere else to pan.
  - During and after a run, each station shows its step's state: amber while running, green
    when done, red when failed. A step with an error from the
    [workflow check](#the-workflow-check) has a red ring.
  - Each group's name is on one line above its frame: click it to zoom to the group. Where it
    would cover a step, it moves along the frame's top; where it would still cover one, or run
    over a larger group's name, it is left out until you zoom in closer. On the metro map this is
    worked out once, as the map is laid out: a name left out stays out until the steps are drawn,
    so it never comes back over a station's name.
  - A [folded group](#folding-a-group-and-stepping-in) is a block in its color, its name on it,
    the lines ending at its sides.
  - Switched off in [Global Settings → Features](https://github.com/HCIstudio/N-WAVE/wiki/Settings#features),
    steps far out are plain blocks (steps bright, channel code dim) and connections thin lines.
- **Large workflows** (more than 150 nodes) keep only what is in view in the page, and draw
  every connection solid, not dashed (lines through hidden channel code are fainter instead):
  long dashed lines are what makes a browser slow. While the metro map is shown, the
  connections under it are not laid out at all. Zooming and panning stay smooth.
- **Canvas performance view**: switched on in
  [Global Settings → Verbose mode](https://github.com/HCIstudio/N-WAVE/wiki/Settings#verbose-mode)
  (off by default), a small panel above the minimap shows the frame rate, the slowest frame,
  how many nodes are in the page, how long the metro map takes, and what is simplified to stay
  fast (point at a label for more). When the canvas is slow, it names what helps most.
- **Long connections**, between steps far apart (an index prepared at the start and used near
  the end), are faint, so the lines between neighboring steps read first. On a selected step's
  path, or with the mouse on them, they are drawn in full.
- **Many lines into one input** (MultiQC collecting reports, with channel code hidden) run side by
  side before the step, ordered by where they come from, and only then into the input.
- **Minimap**: a small map of the whole canvas sits at the bottom left, above the zoom
  buttons, colored like the legend, each group in its color. During and after a run
  it colors the steps by what they did: running, done, failed, reused from the cache, or not run
  yet. Drag the map or click it to move the canvas. It can be switched off for everyone in
  [Global Settings → Features](https://github.com/HCIstudio/N-WAVE/wiki/Settings#features).
- **Steps inside**: an nf-core subworkflow node and a Pipeline node hold several steps, so they
  are drawn as a stack of cards with a **Step in** bar at the bottom. Like stepping into a
  function in a debugger, it opens the steps inside as a read-only graph, read from the
  workflow's `main.nf` (in nf-core/modules for a subworkflow, in the pipeline's repository at its
  version for a pipeline). Stacked steps in there have steps of their own and open in turn; the
  breadcrumb at the top leads back out, **Escape** closes it. During and after a run, each step
  shows what it did and how many of its tasks are done. Connections follow the channels the
  workflow passes from one step to the next; ones N-WAVE can't follow (built in a function, for
  example) are left out.
- **Copy into new workflow** (in the steps inside of an nf-core subworkflow, and in its
  node's panel) makes a new, editable workflow from the subworkflow's steps, to swap a tool, add
  a step or leave one out. The original node stays as it is
  ([Copying a subworkflow](https://github.com/HCIstudio/N-WAVE/wiki/nf-core-Library#copying-a-subworkflow)).
- **Zoom to the failing step** appears next to them after a run failed and goes to the step
  that failed.

### Hiding channel code

Channel code (the nodes that reshape channels between steps: `map`, `mix`, `join`,
`Channel.fromPath` and the like) is most of a large nf-core pipeline's canvas. It runs no tool:
it only regroups, filters or combines what one step hands to the next, inside Nextflow itself. So
to see *what the workflow does* (which tools run, and in which order) it can be hidden; to see
*how the data is shaped* on its way, or to debug a channel that is empty or has the wrong
shape, show it. The **(i)** next to the switch explains this too. The **Channel
code** switch, at the top left of the canvas, hides it when switched off, to see how the tools
connect. A workflow with more than 60 steps opens with it off; the switch is remembered per
workflow.

- Hidden, the canvas draws the steps only. A step whose data reaches another through channel
  code is connected to it straight, by a grey dotted line **through channel code**.
- A step that reads from six or more steps this way (a MultiQC report, for one) gets their lines
  as one bundle: they meet just before it and spread to its inputs from there, drawn faint.
  Hovering a line, or selecting a step on its path, draws it in full.
- Click such a line to list the channel code it goes through, in order; **Show channel code**
  shows it again and goes to the first of it. A problem on hidden channel code, or **Zoom to
  the failing step**, shows it again too.
- Hiding changes only what the canvas draws, never the code or what is saved. The choice is
  kept for each workflow, in this browser.
- It appears only in workflows with channel code, and can be switched off for everyone in
  [Global Settings → Features](https://github.com/HCIstudio/N-WAVE/wiki/Settings#features): then
  channel code is always drawn.

## The Project panel: what the workflow needs beside its flow

Under the canvas's bar, at the top left, is **Project**. It holds what the workflow needs that
no line carries: no data goes through it, but it changes what the steps do, and it goes into
the export and into every run. It is part of the workflow, not a setting of N-WAVE. Folded, it
is one line (`Project · 3 parameters · 2 code · 12 files`). It is on every canvas, empty when
there is nothing beside the flow. Opening it keeps the whole workflow in view, clear of it.

It has three parts.

**In the code**

- **Parameters**: one chip for each `params.<name>` the workflow sets or reads, with its value.
  It lists those of the Parameters node, those set in code (`params.x = …`, a `params { }`
  block) and those only read (given when the workflow runs). Click a chip to see where it is
  set and which nodes read it: they stay bright on the canvas, the rest dims. A node's name
  goes to it; **Edit in the Parameters node** or **Open the code that sets it** opens its
  settings. Click the chip again, or fold the panel, to stop.
- **Code outside the flow**: code that runs but takes no channel in and hands none on. That is
  code at the top of the script, after the workflow (`onComplete`, `onError`, publishing), and a
  line run for what it does (printing a banner, say). Click a chip for where it runs, and
  **Open its code**.

A Parameters node whose parameters are values only (text, numbers, true or false) is held here,
not on the canvas: values aren't data that flows. One with a reference file stays on the
canvas, connected to the steps that read it, and so does one a Branch reads, with its line to
the Branch. A node you have just added stays where you put it. When a node on the canvas moves into the panel, the panel opens and is outlined for a
moment. **Find a step** and a problem in the workflow check open the panel too, for a node it
holds.

**Files**

The project's other files, by folder: `lib/`, `bin/`, `assets/`, templates and the rest, as an
import keeps them ([Importing Workflows](https://github.com/HCIstudio/N-WAVE/wiki/Importing-Workflows)).
Click a file for its size, the nodes that use it, and **Open** to read it (text only). Where a
file is used comes from the code: a `bin/` script by its name, a `lib/` class by its own, a
template by its file name, any other file by its path. That is a good guess, not a proof: a
file the code reaches through another file, or through a path it puts together, shows no
user. **Add files** puts files into the folder you name (up to 50 MB each), and the bin icon
removes one. Neither is offered in a read-only example or during a run. Everything here goes
into **Download project** and into each run, next to `main.nf`.

Config files (`*.config`) are under **Configuration**, not here.

**Configuration**

- **`nextflow.config` written by N-WAVE**: the config every run and **Download project** use.
  **Open** shows it as it is now: the step settings of the nodes, the run profiles and the
  reports. It is there for every workflow. For an imported project, the box under it names
  what N-WAVE carries over from the project's own config: its plugins, its resources by label,
  its environment and shell, and the least Nextflow version it needs.
- **As imported**: an imported project's own config files, kept as they are and only shown. The
  tree starts at its `nextflow.config` and puts under each file the files it includes
  (`includeConfig`), marked when a profile or a condition chooses them. Below it are its
  profiles, the config files nothing includes, and those for nf-test. Click a file to read it.
  Runs don't read these files: what N-WAVE could take from them is in the nodes and in its own
  `nextflow.config` (see
  [Importing Workflows](https://github.com/HCIstudio/N-WAVE/wiki/Importing-Workflows#config-files)).
  A profile that sets parameters says how many, and **Use in runs** puts them into a
  Parameters node.

The parameters the imported `nextflow.config` sets show their values on the chips, and
`nextflow_schema.json` gives their descriptions. Those that no step reads are listed under the
chips, folded. A value from the imported config is not one runs use until it is in a Parameters
node: click the chip and **Use in runs**, or **Use the config's values in runs** for all the
parameters the workflow reads and nothing in it sets. The Parameters node they go to is the one
that sets the parameter already, the first one, or a new one.

The course **Beside the flow** (Courses page, Basics) walks through it.

## Views: the editor and the graphs of the code

The switch in the bottom bar (**Editor** | **Specification** | **Dependencies**) chooses what
the canvas shows:

- **Editor**: the workflow as you build it, every node, editable.
- **Specification** (the specification graph) and **Dependencies** (the process dependency
  graph): two read-only views of the code N-WAVE writes for the canvas, as
  [BioFlow-Insight](https://github.com/HCIstudio/N-WAVE/wiki/Workflow-Analysis) reads it. The
  specification graph has every process and channel operation and the channels between them;
  the process dependency graph only the processes, and which one depends on which. See
  [Workflow analysis](https://github.com/HCIstudio/N-WAVE/wiki/Workflow-Analysis#graph-views)
  for what each tells you.

The graph views are drawn as a blueprint (blue paper) with a title block, so they can't be
mistaken for the editor; nothing can be added, moved or connected there, and **Back to the
editor** returns to it. They need an installation (the analysis runs on its server): in the
browser demo they are greyed out and say so.

**Connected in code** (orange dashed lines): code in a node can call a step or read another
node's output that the canvas doesn't connect to it, for example an imported
`if (params.trim) { TRIM(ch_reads) }`. N-WAVE finds these in the code it writes for the
canvas, draws them dashed, and says so in the workflow check (a warning on the node whose code
makes them). What the canvas already shows another way isn't one: channel code that N-WAVE
writes into the step it feeds, the line that joins a channel set in an if/else's arms, a named
argument (`sort: true`), a closure's parameters and a Nextflow function such as `file()`. They work without a server, in the browser demo too, and follow the
**Connection hints** switch (Global Settings → Features).

Channel code that nothing connects to says why under its name:

- **Makes no channel: runs on its own**: code that only does something, such as a check of the
  parameters, a log message or an `onError` handler. Imported, it is named by its first comment,
  else by what it calls (`validateInputParameters()`).
- **Nothing reads this channel**: a channel no step or code reads. In an imported pipeline this
  is often a start value (`ch_logs = channel.empty()`) that every branch sets again before it is
  read.
- **Read in the settings of …**: a value a step's setting reads by name, written as code
  (`pre_help_text` for a help message): the setting, not a connection, reads it.

## Groups of steps

Steps that belong together (a quality check and its report, an alignment with its sorting and
statistics) can be grouped into a **subworkflow**. Each step keeps its node and its settings;
the group changes how the code is written and adds a way to see the workflow:

1. Select the steps (click one, then Ctrl+click, or ⌘+click on a Mac, the others) and click
   **Group into subworkflow…** above the canvas. Or take a suggestion of the
   [analysis](https://github.com/HCIstudio/N-WAVE/wiki/Workflow-Analysis#steps-that-belong-together).
2. Name it. The name is the subworkflow's in the code (`Read QC` → `READ_QC`); it can't be a
   step's name or another group's. Choose its **Color**: a new group starts with the first
   color no other group has.
3. On the canvas, a frame in the group's color shows its steps. Click its name to zoom to
   them, and the pencil next to it to edit the group: rename it, change its color, or
   **Ungroup** (the steps on their own again). In the
   [graph views](https://github.com/HCIstudio/N-WAVE/wiki/Workflow-Analysis#graph-views), the
   group is a subworkflow, in the same color, that can be collapsed to one box.

A group's color is saved with the workflow and is the same everywhere the group shows: its
frame, its [folded node](#folding-a-group-and-stepping-in), the minimap and the graph views.
There are eight colors, none of them the green and amber of a branch's arms; with more than
eight groups, colors repeat. An exported script keeps them in its layout line, so it imports
back in the same colors.

### Folding a group, and stepping in

A group can be **folded** into one node, drawn like an nf-core subworkflow: a stack of cards in
the group's color, with **Step in** at the bottom. Folding changes only what the canvas shows,
never the code, and it is saved with the workflow.

- **Fold** with the button next to a group's name, **Unfold** with the one on the folded node.
  **Fold all groups** and **Unfold all**, at the top left of the canvas, do it for every group
  at once (and fit the view).
- The folded node's inputs are what the group takes from the steps outside it, its outputs what
  the steps outside read from it. Its connections are combined: one per input or output, however
  many steps inside use it. Drag the folded node to move all its steps.
- It sums up its steps: how many, what the last run did in them (running, failed, done), and
  how many errors and warnings the workflow check found on them. Click those counts to open the
  check at the group's findings; a group's frame shows them next to its name too.
- **Step in** (or a double-click on the folded node) shows only the group's steps, with a
  breadcrumb at the top left and, faded, the nodes outside the group that they connect to.
  Edit them as anywhere else: settings, connections, adding steps (a step added while stepped
  in joins the group) and removing them. **Step out**, or the workflow's name in the
  breadcrumb, goes back to the whole workflow as it was.
- Groups and folding can be switched off for everyone in
  [Global Settings → Features](https://github.com/HCIstudio/N-WAVE/wiki/Settings#features): the
  canvas then shows every step, laid out again as one flat workflow.
- A step in a folded group is still found: **Zoom to the failing step**, a problem of the
  workflow check or the analysis, or **Show in the editor** from a graph view step into its
  group to show it.

In the code, the group is a named workflow the workflow calls: what its steps read from the
other steps becomes its inputs (`take:`), what the other steps read from it its outputs
(`emit:`). It runs as before; Nextflow names its tasks `READ_QC:FASTQC`, and N-WAVE shows them
on their steps as usual.

```groovy
workflow READ_QC {
    take:
    ch_samplesheet

    main:
    FASTQC_RAW_READS(ch_samplesheet)
    TRIM_GALORE(ch_samplesheet)

    emit:
    reads = TRIM_GALORE.out.reads
    zip = FASTQC_RAW_READS.out.zip
}

workflow {
    …
    READ_QC(ch_samplesheet)
    STAR_ALIGN(READ_QC.out.reads, …)
}
```

- Only steps can be grouped: inputs, outputs, Parameters and notes stay outside.
- Data can't leave a group and come back into it through a step or a branch (if/else)
  outside: add that step to the group, or leave out the steps after it. The workflow check says
  when that's the case.
- Channel code inside a group that names a channel outside it by name (not through a
  connection) can't see that channel in the subworkflow; connect it instead.
- [Importing](https://github.com/HCIstudio/N-WAVE/wiki/Importing-Workflows) a script or project
  N-WAVE wrote gives the groups back. A subworkflow written by hand imports as its steps, in a
  group named after it.

## Connecting

Drag from an output (the dots on a node's right) to an input (on the left).

- **Hover a node** to see what each port carries (for example `*.{bam}`) and whether it takes
  one connection or many.
- **While you drag**, inputs that fit are ringed green and inputs that don't are amber.
- **A connection that doesn't fit** is still made, but drawn dashed amber with a warning mark.
  Click the mark to see what the input expects and how to fix it.
- **Most inputs take one connection.** To bring several together, mix them in a **Channel
  Operator** first (or join text files into one with **Join files**). Inputs that gather files
  (a taller handle, such as Join files' input or MultiQC's) take any number.
- **Loops are refused**, as is connecting a node to itself.

## The workflow check

The button next to **Run** checks the workflow while you build it and shows how many
problems it found. Click it for the list; **Show** moves the canvas to the node, which also
carries a red (problem) or yellow (warning) mark.

- **Problems stop the run**, for example a required input that isn't connected, a File Input
  without a file, samplesheet errors, nf-core components that aren't installed, or a server
  without Docker.
- **Warnings don't**, for example unconnected nodes or a run that asks for more than the
  server allows.

**Check again** asks the server again, for example after starting Docker.

A large workflow can have many findings, often the same kind on different steps. Above five,
the list comes in sections, each with its number of errors and warnings; click one to see its
findings:

- **By kind**: "Inputs to connect", "Not connected", "Connections made in code", and so on.
- **By group**: the findings on each group's steps (its subworkflow), then those on steps in
  no group or about the whole workflow.

Each group's frame and folded node shows how many errors and warnings its steps have; a click
on them opens the check at that group. What an import couldn't do as written is listed under
**Import notes**.

## Undo, copy and paste, shortcuts

The undo and redo buttons are next to the zoom controls. Press **?** for all shortcuts:

| Keys (⌘ on macOS) | Action |
| --- | --- |
| Ctrl+Z / Ctrl+Shift+Z or Ctrl+Y | Undo / redo |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut, paste the selected nodes (also into another workflow) |
| Ctrl+D | Duplicate the selected nodes |
| Delete or Backspace | Delete the selection |
| Ctrl+A, Shift+click | Select all, select several |
| Ctrl+F | Find a step by its name, process name or group |
| F | Fit the workflow into view |
| Ctrl+S, Ctrl+Enter | Save, run |

Shortcuts don't fire while you type in a field. While a run goes, the workflow is locked
(an amber frame says so) until the run ends.

## Saving, and the same workflow in two tabs

The workflow saves itself two seconds after a change (or press the save button). A save never
overwrites a newer version saved in another tab: if the workflow was changed elsewhere since
you opened it, N-WAVE asks what to keep. You can load the saved version, keep yours as a copy,
or replace the saved version with yours. Changing or deleting a custom node also updates the
saved workflows that use it; a tab open on one of them shows that version when you come back
to it, or asks the same question if it has unsaved changes.

## Getting the Nextflow out

**Export** in the bottom bar saves the script, a runnable project or a DAW model. See
[Exporting projects](https://github.com/HCIstudio/N-WAVE/wiki/Exporting-Projects).

## See also

- [Running workflows](https://github.com/HCIstudio/N-WAVE/wiki/Running-Workflows)
- [Custom nodes](https://github.com/HCIstudio/N-WAVE/wiki/Custom-Nodes), for steps of your own
- The **Help** page in N-WAVE (its glossary), for terms such as *channel*, *tuple* or *meta*
