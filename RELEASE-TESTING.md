# Testing a release on a local machine

The automated tests (unit, end-to-end in the browser demo, Nextflow lint of the generated code)
run on every pull request. They don't cover the installed N-WAVE: Docker on your own machine,
real Nextflow runs, the analysis images, browser notifications, two tabs, a restart. Before a
milestone is closed, go through this list on a real installation, then bump to the next minor
version (see [Releases](CONTRIBUTING.md#releases)).

Copy the list into the release's testing issue and tick what works. For anything that doesn't,
open an issue (or fix it) and link it next to the item. The release waits until each item works
or has an issue that is explicitly moved to a later release.

## Setup

- Test the **release candidate**: the images built from `main` before the bump. Pull them with
  `latest.yml` from `main` (or build them with `docker compose build`).
- At least one machine each: **Linux**, **macOS** (Apple silicon, the `linux/arm64` images) and
  **Windows** with Docker Desktop (WSL 2). On the others, a quick pass is enough: install, Demo 1
  run, an import, Analyse.
- Two browsers: Chrome or Edge, and Firefox or Safari.
- Keep a workflow file and an exported project from the **previous release** ready (for
  [Upgrading](#upgrading-from-the-previous-release)).
- Switch **verbose mode** on for the session (Global Settings → Verbose mode). Export the log
  at the end and attach it to the issue: it shows what happened when something went wrong.

## Install and start

- [ ] A fresh install as the [wiki](https://github.com/HCIstudio/N-WAVE/wiki/Installation) says
      (download `latest.yml`, `docker compose -f latest.yml up -d`) starts. N-WAVE opens on
      `http://localhost:5173`.
- [ ] The version on the home page and in Global Settings is the release candidate's.
- [ ] Stopping and starting again (`stop`, `up -d`) keeps workflows, installed nf-core
      components, custom nodes, settings and run history.
- [ ] `down` and `up -d` keep them too; `down -v` removes the saved workflows, as documented.
- [ ] With `NWAVE_BIND_ADDRESS=0.0.0.0`, N-WAVE is reachable from another machine; without it,
      only from this one.
- [ ] With Docker stopped, N-WAVE says that runs and the analysis need Docker, and the canvas
      still works.

## Upgrading from the previous release

- [ ] Upgrading an installation of the previous release (new `latest.yml`, `pull`, `up -d`)
      keeps its workflows, installed components, custom nodes, node packs, settings and runs.
- [ ] Workflows saved with the previous release open, look as before, and generate the same
      code (or cleaner code that runs the same).
- [ ] A workflow file exported from the previous release imports.
- [ ] Resuming a run started with the previous release works, or says why it can't.

## Home page, help and demo

- [ ] On the first visit, a box between the title and the demos offers the first course
      (**Start the first course**, **All courses**, **Not now**). It tours the home page and
      ends with the user's own **New Workflow** from Demo 1 (the dialog says so); that workflow
      opens with **The canvas** course, in a card on the canvas: each task (open Map, set it to
      lowercase, remove a Filter, add it from the + menu, connect it) goes on once done.
      **Courses** lists the basics and the advanced courses (greyed in the demo); the canvas
      course started there makes its own copy; **Next course** starts the nf-core course,
      which builds Samplesheet → FastQC → MultiQC. A finished course is marked done.
- [ ] Workflow cards show their buttons (rename, duplicate, delete) without hovering.
- [ ] A node added from the + menu is in view; while a connection is drawn, the other nodes'
      inputs show their names, and the ones that fit (MultiQC's files too) are green.
- [ ] **Built-in demos** lists four cards and nothing else under the heading (no boxes below
      it): Demo 1, Text basics, and Demos 2–4, nf-core/rnaseq three ways. Each card's
      description says which way it shows: **Use a pipeline as it is** (Demo 2, one Pipeline
      node), **Build your own** (Demo 3, rebuilt from library nodes), **Understand existing
      code** (Demo 4, imported from GitHub).
- [ ] Each built-in demo opens read-only; duplicating it gives an editable copy.
- [ ] Demo 4 (about 350 nodes) opens fitted, on the metro map, with channel code hidden. Its
      workflow check lists the nf-core components it needs and offers to install them.
- [ ] Workflow cards show the last run and its result. Editing the name and description,
      duplicating and deleting work.
- [ ] The **Help**, **Glossary** and **Roadmap** pages open, and their links (wiki, issues)
      work. The roadmap shows the release under test.
- [ ] The **References** page opens from the home page's footer; its DOI, website and wiki
      links work.
- [ ] Term hover cards on the canvas and in panels show their explanation and docs link.
- [ ] The [browser demo](https://hcistudio.github.io/N-WAVE/) (after the release): demos open, the basics courses work, Analyse shows the recorded analysis. What needs a server (Run, Resume,
      the run cache, Runs) is shown greyed out and says it needs a full install.
- [ ] The browser demo keeps workflows in IndexedDB (browser devtools → Application): an
      imported nf-core sarek saves without "The quota has been exceeded", and a duplicated demo
      and the import are still there after a reload. **Clear N-WAVE's browser storage** removes
      them.

## Courses

- [ ] Every course on the **Courses** page works from start to end
      ([#241](https://github.com/HCIstudio/N-WAVE/issues/241)): the basics in the demo and on
      the installation, the advanced ones on the installation (greyed out in the demo, with the
      way to install N-WAVE). A finished course is marked done.
- [ ] The basics after the nf-core course: **Import and export** (its downloads, and the
      script imported back on the home page), **Your own steps** (a custom process and a node
      pack), **Large workflows** (v1.8, in a copy of Demo 3: Fit view, Find a step, a step's
      path, Step in, a group in a chosen color, folded, channel code hidden, the check by group;
      the card never covers the bar at the top left or the results of Find a step), **Choices in
      a workflow** (a Branch from the + menu, its condition, an aligner in each arm, the check
      error gone, the parameter switched, the `if` / `else` in the export) and **N-WAVE
      for studies** (in Global Settings: a feature switch, verbose mode, a test, the ZIP). On a
      page other than the step's, the card says where to go.
- [ ] The advanced courses on the installation, each from start to end: **Run a workflow**,
      **When a run fails** (the run fails, its explanation, the typo fixed in Edit custom node,
      Resume with the first step cached, a full run with Resume off),
      **Run an nf-core pipeline** (a full run on the test data from its input nodes),
      **Run limits and clusters** (a SLURM profile saved and in the exported project) and
      **Read a workflow's structure** (the Branch node and its parameter, Analyse, an error
      and its fix, both graph views, the
      **if** badges, a group) and
      **Run Insight** (v1.7: a run of its workflow, the Performance tab's bytes, what limited
      the run with COUNT_BASES in the chain, the chain on the canvas, with the I/O monitor on
      COUNT_BASES's files, What if?, and the prediction in Execution Settings).

## Building a workflow

- [ ] A new workflow from each template, and an empty one.
- [ ] Adding nodes from the library: search, categories and the legend. New nodes don't land on
      top of existing ones.
- [ ] Connecting: compatible inputs are marked while dragging; an incompatible connection warns.
      An input that takes one connection doesn't take a second; a "many" input does.
- [ ] Connection hints label the edges without overlapping (for example on Demo 3's STAR step).
- [ ] Undo and redo of adding, deleting, connecting, moving and typing a setting.
- [ ] Dragging a node onto the bin (above the Runs bar while a node is dragged) deletes it.
      Deleting a node from its panel says that Undo brings it back, and it does.
- [ ] Copy and paste nodes within a workflow and into another one. Keyboard shortcuts as listed
      in the shortcuts dialog.
- [ ] Minimap, zoom to fit, and a large workflow (Demo 3) stay smooth.
- [ ] The workflow check lists problems with **Show**, marks their nodes, and blocks **Run**
      with the reason (for example a File Input without a file).
- [ ] **Parameters** node: text, number, boolean and reference-file parameters; the reference
      connects to other nodes and ends up in the exported project.
- [ ] **File Input**: upload a text file and a binary `.fastq.gz`; connect it before uploading.
- [ ] **Samplesheet**: paired-end and single-end, edited in the panel and uploaded as CSV.
- [ ] **Channel operators**: each operator's settings, its code, and its templates (Branch,
      Group). The generated code matches what the panel says.
- [ ] Saving is automatic. The same workflow open in two tabs: editing in one tab shows the
      conflict dialog in the other, and each choice in it does what it says.

## nf-core and your own nodes

- [ ] The nf-core library lists modules and subworkflows. Install one, use it, uninstall it.
- [ ] A workflow that needs components that aren't installed (Demo 4, a copy of Demo 3 after
      uninstalling one): the workflow check's button shows a package icon, and a notice at the
      top of the check lists them with **Install them**. Pressing **Run**, or opening the first
      such step, asks in a dialog that **Not now** closes; an install goes on after it is
      closed. Failures are listed by reason with **Try again**; once all are installed, the
      dialog closes by itself and the marks on the steps are gone.
- [ ] A module node's docs (inputs, outputs, links) and value settings.
- [ ] A **subworkflow** node: its nested view opens with a breadcrumb; **Copy into new workflow**
      gives an editable workflow with its takes as inputs and emits as outputs.
- [ ] A **Pipeline** node (Demo 2: nf-core/rnaseq fed the test data by its Samplesheet and
      Reference genome nodes, without the test profile): the schema form, a run, and its results.
- [ ] **Custom nodes**: create one, edit its code in the Code tab, convert an nf-core node into a
      custom node, reload the page and find it again.
- [ ] **Node packs**: export your custom nodes as a pack, import it from a file and from a URL,
      and resolve a name conflict.

## Running

- [ ] Demo 1 runs; each node's status follows the run live, and its Results view shows its files.
- [ ] Demo 2 and Demo 3 run on their test data (the first run downloads the containers).
- [ ] The run panel: live log, copying the log, run history, reopening an earlier run.
- [ ] **Cancel** stops the run, and its containers are gone (`docker ps`).
- [ ] Run limits (CPUs, memory, time limit) from Global Settings apply, to each step and to
      all steps at once (with 2 CPUs, at most two 1-CPU tasks run at the same time); a run over
      the time limit stops and says so.
- [ ] A failing run (for example a custom process that exits with an error): the failure
      explanation next to the log, with its evidence lines (**Show in log**), how sure it is,
      the failing node marked, and the wiki link.
- [ ] **Error Handling Strategy** (Execution Settings → Advanced): with **Ignore**, a failing step
      doesn't stop the others. **Cleanup on Failure** deletes a failed run's work directory, and
      Resume then runs every step.
- [ ] **Resume** after fixing the failure: the finished steps are cached, only the rest runs.
      The run cache size in Global Settings, and clearing it.
- [ ] Closing the tab or going Home during a run warns. Reopening the workflow reattaches to the
      running run.
- [ ] Restarting the backend during a run (`docker compose restart backend`): N-WAVE waits for
      it and shows how the run ended.
- [ ] The runs overview on the home page, and **Stop all**.
- [ ] Performance tab, execution report and timeline after a run.
- [ ] Bytes read and written (v1.7): after Demo 1 and Demo 3, the Performance tab has **Read**
      and **Wrote** per step (with *from disk* and *to disk* below), and the run's total in the
      line above the table. A node's **Results** tab starts with one line such as "2 tasks, 12 s,
      peak 4.0 MB, read 1.2 MB, wrote 300 KB". The numbers match `execution_trace.txt` in
      `nwave_reports/<run>/` (`rchar`, `wchar`, `read_bytes`, `write_bytes`). A run from the
      previous release still opens, without the two columns.
- [ ] I/O monitor (v1.7, off by default): **Global Settings → I/O monitor** says whether it can
      run here. On an installation from `latest.yml`, switch it on: the section says it downloads
      `hcistudio/nwave-iomonitor:<version>` (once) and then that it can run; nothing is built.
      Run Demo 1 and Demo 3: the log says the monitor started and what it recorded, the
      **Performance** tab says it too, and `nwave_monitor/<run>/` holds `file-bpf.csv`,
      `cgroups.csv`, `monitor.log` and `monitor.json`. `docker ps` shows no monitor after the run,
      also after **Cancel** and after restarting the backend during a run.
- [ ] With the I/O monitor on, the **Performance** tab says how many recorded accesses are
      linked to steps, and why the rest isn't. Every task of Demo 1 and Demo 3 is linked.
- [ ] A monitored run's node **Results**: **Files read and written** lists the task's files
      with bytes, **When** and **How** (bulk, streaming, in parts); **Follow** on a file the
      next step reads (Demo 3: Trim Galore's `*_val_2.fq.gz`, read by STAR alignment) shows both
      steps' reads and writes over time, with a hover note. A run without the monitor says how
      to switch it on. The views credit Witzke et al. and link the paper.
- [ ] The check of the work folders (I/O monitor): after a monitored Demo 1 and Demo 3, the log
      and **Performance** say how many of the files in the steps' work folders the monitor saw
      no open of; each step's **Files read and written** says how many of its own files it saw
      and names a few it missed, under the **Beta** note. The numbers match
      `nwave_monitor/<run>/monitor.json` (`workFolders`). In the browser demo, Demo 1's MAP says
      "7 of the 9 files".
- [ ] The I/O monitor on each platform: Linux (a distribution kernel), Docker Desktop on Windows
      (WSL 2) and on macOS. Where it can't run, the run goes on and says why.
- [ ] The I/O monitor is a beta feature: **Global Settings → I/O monitor** has the **Beta** label
      and says what is under test (Docker Desktop and WSL 2: the whole machine, missed accesses);
      a monitored run's note in the run panel (**Steps** and **Performance**) has it too, and
      **Report how it works on yours** opens the Beta feature test report form titled
      "[Beta] I/O monitor". Send a report from each platform tested.
- [ ] **Clear** in the run cache keeps a run's monitor logs (they aren't cache); deleting the
      run's folder under `results/` removes them with it.
- [ ] BottleMod (v1.7): `pnpm exec vitest run src/insight` passes: the port matches the
      recorded results of BottleMod's Python on the paper's examples, and the models of the
      recorded Demo 1 and Demo 3 runs predict their runtimes within 15 % and 25 %.
- [ ] **What limited this run** (Performance, after Demo 1 and Demo 3): predicted next to
      measured runtime, a bar per step coloured by what limited it with a sentence under it,
      the chain that set the runtime, and **Show the chain on the canvas** outlining its nodes.
      Credits BottleMod and links the paper.
- [ ] **What if?** (Performance, below What limited this run): **Maximum CPU Cores**, memory, a
      step first and a run profile change the predicted runtime at once; settings far from the
      run's say **Less certain**. **Execution Settings → Resources** shows the prediction for the
      workflow's limits after **Show on canvas**. Compare it with a real run with those limits:
      with Maximum CPU Cores at 2, the run's tasks share 2 CPUs, and its own model (What limited
      this run) predicts it within about 20 %.
- [ ] **Show on canvas** (History): an earlier run's nodes show **Results ready**, their
      **Results** tab its line, and the **Performance** tab opens for it. Not offered while a run
      goes.
- [ ] In the browser demo: Demo 1 and Demo 3 have one recorded run each under **History**, with
      **Show on canvas**; a file of a recorded task says the demo keeps numbers, not files.
- [ ] Browser notifications at the end of a run, and when the backend is lost and back.
- [ ] A **run profile** (SLURM, if a cluster or a test setup is available): the profile's config,
      a run through it, and the profile in the exported project.

## Export and import

- [ ] **Export** in the bottom bar opens one dialog: **Download script**, **Copy script** (the
      script on the clipboard), **Download project** and **Download DAW model** each do what it says.
- [ ] **Diagram** in the Export dialog: SVG, PNG, Mermaid and Dot of the canvas open in a browser,
      an image viewer, mermaid.live and Graphviz; after **Analyse**, the same for the specification graph and the process dependency graph.
- [ ] **Export** → **Download project**: the zip runs with plain Nextflow (`nextflow run main.nf -profile docker`)
      without N-WAVE, and gives the same results. Its README is right.
- [ ] Exporting the same workflow twice gives identical files.
- [ ] The exported `main.nf` reads like hand-written Nextflow: names from labels, `PROC.out`
      references, no leftover boilerplate.
- [ ] **Import**: a downloaded script imports back into the same graph (nodes, settings,
      connections, positions); exporting again gives the same script.
- [ ] Import of a project zip and of a folder (local modules included).
- [ ] Import of hand-written pipelines (a training example, an nf-core style pipeline with
      `if` blocks and subworkflows): a sensible canvas, kept code where N-WAVE has no node, and
      an export that passes `nextflow lint` and runs.
- [ ] An imported project runs **as written**: the run publishes the same files as
      `nextflow run` of the original, also with files in `inputs/`, `bin/`, `lib/` and plain
      relative paths in the code. The Project panel's **Configuration** says that runs use the
      project's own `nextflow.config`; a parameter put into a Parameters node and changed there
      reaches the run and the export.
- [ ] An edit to an imported project (a setting, a removed step, a reconnected input) changes
      only the code it touches; the other files in **Download project** are as they were.
- [ ] A file that isn't a Nextflow workflow, and an empty zip, are refused with a reason.
- [ ] Import notes (what was kept as code or left out) are in the workflow check, as advisory
      warnings that don't block Run, and make sense.

## Analysis (v1.6)

- [ ] **Analyse** on a built-in example: no problems, and its buttons open both graph views.
      **Export** → **Diagram** of either graph as Mermaid and Dot. The first analysis downloads
      the images.
- [ ] An error added to a custom process shows on its node, in the workflow check, with the
      tool and line. It doesn't block Run.
- [ ] Changing the code removes the analysis's problems; moving nodes doesn't.
- [ ] An imported nf-core style pipeline analyses, including its nf-core modules.
- [ ] With no network for the containers (unplug, or a firewall): the analysis still works.
- [ ] `NWAVE_BIOFLOW=off` and `NWAVE_LINT=off`: the panel says which tool isn't available.
- [ ] **Canvas views**: connections made in code show as dashed lines with a warning.
      Channel code nothing connects to says why under its name ("Makes no channel: runs on
      its own", "Nothing reads this channel", "Read in the settings of …").
      A large import (nf-core chipseq) zooms and pans smoothly; group names zoomed far out
      don't run under the next group's frame.
      **Specification** and **Dependencies** show BioFlow-Insight's graphs of the code, read-only
      on blueprint paper (analysing first if needed): selecting a process shows what it depends
      on and what a change affects, subworkflows collapse to one box, the side panel's numbers
      and longest chain make sense, **Show in the editor** and **Back to the editor** work. In
      the browser demo both are greyed out and say a full install is needed.
- [ ] **When a step runs**: in an imported script with `if (params.aligner == …)`, the steps
      have **if** badges. Changing the parameter's value greys out the other branch straight
      away, and the panel's **When it runs** says which condition holds.
- [ ] **Branches (if/else)**: an imported `if (params.x == …) { … } else { … }` whose arms
      call steps is a Branch node with its condition, a lane per arm and dashed lines to the
      arms' steps; the step after it reads either arm. Switching the parameter changes which
      arm runs (on the node, and greyed out) without a warning in the workflow check. Both
      arms run as chosen, the export passes `nextflow lint`, and import, export, import gives
      the same script.
- [ ] **Building branches**: the + menu's **Branches** group has If / else and Switch on a
      parameter, as Logic nodes (fuchsia). While an arm's line is drawn, the tops of the steps
      light up ("Into the if arm"), their data ports are greyed out, the line is dashed in the
      arm's color, no text gets selected and no message pops up; a line to the top puts the step
      in that arm (inputs and notes are refused). A condition is set in its form (parameter,
      comparison, value), **New parameter…** adds one to the Parameters node (or makes one),
      and **Write it as code** takes any condition; **Add else if**, the bin and the × work; a
      switch's parameter and cases become `params.x == …` conditions. The home page's preview
      shows dashed lines from the Branch to its arms' steps. Two steps of different arms can feed one input; of the same arm, not. The
      workflow check flags an empty condition and a step reading another arm. The export
      passes `nextflow lint` and runs the arm the parameter chooses.
- [ ] **Importing control flow**: scripts with `else if`, `switch`, nested `if`s with skip
      flags and `ch_versions.mix(…)`, a step called in two arms, and a `for` loop (in
      `frontend/src/workflows/import/fixtures/branches/`). Each imports as Branches (the
      switch and the loop with a warning, the loop as code), and import, export, import gives
      the same script.
- [ ] **Group steps into a subworkflow**: grouping a suggested group, and steps selected by
      hand. The grouped workflow runs as before, its export passes `nextflow lint`, and it
      imports back grouped. Clicking a group's name renames or ungroups it; in the graph views
      the group is a subworkflow that collapses to one box.
- [ ] **DAW model**: **Export** → **Download DAW model**, import the file, and get the same canvas (and the
      same file when exported again). A model written by hand with tasks that have no
      implementation opens as placeholders, and the workflow check lists them.

## Large workflows (v1.8)

- [ ] **nf-core pipelines as a whole project**: rnaseq, chipseq, atacseq and sarek (from their
      release zips) import with **Group subworkflows** on and off. On, each subworkflow is a
      group, opened unfolded with channel code hidden; off, one flat workflow. Each
      opens in seconds, no nodes overlap, connections are short, and the export passes
      `nextflow lint` as far as it did in v1.7. A smaller one runs on its test profile.
      In chipseq and atacseq, MACS3/MACS2 get the genome size by a connection (not the text
      `ch_macs_gsize`), the export writes the collated versions before the MultiQC `if`, and
      the check lists only real code connections (chipseq: `if (make_bed)`).
- [ ] **Folding** ([#313](https://github.com/HCIstudio/N-WAVE/issues/313)): fold and unfold a
      group from its frame, its folded node and the bar (**Fold all groups**, **Unfold all**);
      **Step in** shows its steps with what they connect to faded, the breadcrumb and **Step
      out** lead back. The code doesn't change; folding is kept after a reload.
- [ ] **Group subworkflows** ([#314](https://github.com/HCIstudio/N-WAVE/issues/314)): the
      import option, and **Global Settings → Features → Groups and folding**: off, no frames,
      nothing folded, the workflow laid out again; on again, the groups are back.
- [ ] The **Channel code** switch ([#315](https://github.com/HCIstudio/N-WAVE/issues/315)):
      hidden, the steps connect straight through it (dashed in a workflow of up to 150 nodes,
      fainter in a larger one); kept per workflow; the code is the same. In an imported nf-core/chipseq, the lines into MULTIQC meet just before it as
      one faint bundle, drawn in full on hover and on MULTIQC's path.
- [ ] **Find a step** ([#316](https://github.com/HCIstudio/N-WAVE/issues/316)): the button and
      Ctrl+F / ⌘+F, by name, process name and group, with the keyboard and the mouse; it goes to
      steps in folded groups and in hidden channel code.
- [ ] **A step's path** ([#317](https://github.com/HCIstudio/N-WAVE/issues/317)): selecting a
      step highlights what it depends on and affects and dims the rest; the empty canvas
      clears it; nothing is dimmed during a run.
- [ ] **Group colors** ([#318](https://github.com/HCIstudio/N-WAVE/issues/318)): chosen when
      grouping and in the group's editor, the same on the frame, folded node, minimap and graph
      views, kept after reload and export → import.
- [ ] **Layout** ([#319](https://github.com/HCIstudio/N-WAVE/issues/319)): imported pipelines
      read left to right in one line (not wrapped into rows), inputs left, outputs right, without
      overlapping nodes, folded and unfolded; a chain of steps is a straight line; a large
      import opens fitted, the whole pipeline in view.
- [ ] **Collected channels** ([#320](https://github.com/HCIstudio/N-WAVE/issues/320)): a
      `ch_versions = ch_versions.mix(...)` collected line by line (some in an `if`) imports as
      one node, and exports to code that runs.
- [ ] **The check by kind and group** ([#321](https://github.com/HCIstudio/N-WAVE/issues/321)):
      with more than five findings, **By kind** and **By group** sections with counts; a group
      with findings has a count on its frame and folded node that opens them.
- [ ] **Metro map** ([#323](https://github.com/HCIstudio/N-WAVE/issues/323)): fit an
      imported nf-core sarek, chipseq and rnaseq: far out, the steps are stations on lines in
      their groups' colors, dashes flow along the lines and stop short of the stations, group
      names don't overlap, station names don't overlap each other or group names. Click a
      station: its step is selected and its path lights up; double-click: zoomed to the step;
      drag anywhere: the map pans smoothly.
      During a run the stations show running, done and failed. Lines into one station run side
      by side (the station as tall as they are), none through a station it doesn't stop at;
      station names never cover a station, no station covers another (sarek's Cram Qc No Md row and reference indexes: small, apart, full size zoomed in), group
      names move along their frame or wait,
      and never cover a station's name (rnaseq: CUSTOM_GETCHROMSIZES not under Prepare Genome's);
      Fit view shows every name at the map's edges (sarek BWAMEM2_INDEX, FILTERVARIANTTRANCHES_2;
      rnaseq CUSTOM_DUMPSOFTWAREVERSIONS).
      Every connection is drawn whole, from step to step (between groups thin, into or out of a
      step with more than four thin and faint); sarek's calling steps (MUTECT2_PAIRED, MSISENSORPRO_MSISOMATIC) are visibly connected, and in sarek (channel code hidden) the
      references meet at a junction right of Prepare Genome and run out of it on a few trunks,
      no junction sits right of every step, and no bright
      bands cross the map; hover the junction: its name and lines; zoomed in, no two station names
      run over each other; no line passes through a station it
      isn't connected to (chipseq: GUNZIP_FASTA to CHROMAP_INDEX not through GFFREAD). Zoom in
      and out on the map: it only grows and shrinks, no line or name jumps. With channel code
      shown: no spikes or odd shapes in the lines. A banner says the view is simplified; going
      in and out of the map, it and the steps fade. Export → Diagram → Metro map: a PNG of the
      map with group frames and names. chipseq's Pipeline Initialisation steps are dim stations,
      "runs no tasks" on the step and in its panel. Hover MultiQC: all its inputs drawn
      side by side into it. Zoomed in on MultiQC (channel code hidden): its many lines run
      side by side, then into its input.
- [ ] **Steps or map**: **Auto**, **Steps** and **Map** in the bar at the top left of the
      canvas. **Auto** draws the steps and switches to the map when zoomed far out; **Steps**
      never shows the map, however far out; **Map** shows it at any zoom, and zoomed in on it,
      names left out come back where they fit. The choice is kept after a reload.
      Double-clicking a station with **Map** chosen switches back to **Auto** and zooms to the
      step, drawn as a step.
- [ ] **Lines on the map**: point at a line: it lights up, the others fade, and a note names
      the two steps, each channel on it (output, input, its name in the script) and the channel
      code it runs through. Lines of one group side by side are in shades of its color. The
      banner's **Legend** explains the stations, lines, shades, faint lines, junctions and run
      colors, and has no option for shared inputs.
- [ ] **Shared inputs and lines between groups** (a prepared genome read by many steps, in
      Demo 4 and an imported sarek): drawn whole, thin and faint, from the step they leave to
      the step they reach, never cut into stubs at their ends.
- [ ] **Large workflows** (more than 150 nodes: Demo 4, an imported sarek): every connection is
      drawn solid, none dashed; lines through hidden channel code are fainter instead. Zooming
      and panning stay smooth, on the map and zoomed in.
- [ ] **Canvas performance view** (**Global Settings → Verbose mode**, off by default): on, a
      small panel above the minimap, as wide as it, shows the fps and the slowest frame, the
      nodes in the page of all nodes, the metro map's timings, and labels for what is simplified
      (`large`, `N hidden`, `map`, `flow on hover`, `no motion`; pointing at one says more).
      When the canvas is slow, one hint names what helps most. With the minimap switched off,
      the panel takes its place. Off, there is no panel.
- [ ] Each v1.8 switch in Global Settings → Features (Groups and folding, Hiding channel code,
      Path of a selected step, Metro map zoomed out) removes what it says and brings it back.

## Global Settings and studies

- [ ] A **Beta** feature's switch has the Beta label, says what is under test, and **Report
      how it works on yours** opens the Beta feature test report form on GitHub.
- [ ] Each **feature switch** in Global Settings → Features removes what it says, and brings it
      back. Switches fixed for the installation (`NWAVE_FEATURES`) can't be changed in the UI.
- [ ] **Verbose mode**: events are recorded for each area above, the recording indicator shows,
      a participant ID and marked tests are kept, the export ZIP has the session, and **Clear**
      empties the log. With verbose mode off, nothing is recorded.
- [ ] **Clear N-WAVE's browser storage** (Global Settings): asks first, then reloads the page.
      On an installation, workflows, settings and runs stay, and only this browser's choices go
      (course progress, notifications, panel sizes); in the browser demo, everything made there
      goes. Other sites' data stays.

## Accessibility and browsers

- [ ] The canvas, panels and dialogs work with the keyboard alone (Tab, Enter, Escape), and focus
      is visible. Focus stays in an open dialog and returns to where it was. (Contrast, names and
      landmarks are checked by `frontend/e2e/accessibility.spec.ts`.)
- [ ] A screen reader (VoiceOver or NVDA) reads the bottom bar, the panels, the workflow check
      and the run panel sensibly.
- [ ] The second browser: a pass over building, running, import and Analyse.
- [ ] A small window (1280 × 720) and zoom at 200 %: nothing important is cut off.

## Release

- [ ] Every item above works, or has a linked issue moved to a later release.
- [ ] The wiki pages of the release's features match what N-WAVE does.
- [ ] The bump pull request: the next minor version in `frontend/package.json` and
      `backend/package.json`, the roadmap (this release `released`, `ROADMAP_UPDATED_FOR` the
      next minor version, the next release `in-progress`).
