import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { addNode, connect, connectHandles, exportAs } from "./fixtures";

// A fresh browser: the courses haven't been offered yet.
test.describe("courses", () => {
  test("the home page, then the canvas: the user makes a workflow from Demo 1 and works in it", async ({ page }) => {
    await page.goto("./");
    const offer = page.getByRole("region", { name: "Tutorial" });
    await offer.getByRole("button", { name: "Start the first course" }).click();
    for (let step = 1; step < 6; step++) await offer.getByRole("button", { name: "Next" }).click();

    // The last task: New Workflow, then Demo 1 in its dialog.
    await expect(offer).toContainText("click New Workflow");
    await page.getByRole("button", { name: "New Workflow" }).click();
    const dialog = page.getByRole("dialog", { name: "Start a new workflow" });
    await expect(dialog.getByRole("status")).toContainText("Choose Demo 1 - Text basics");
    await dialog.getByRole("button", { name: "Demo 1 - Text basics" }).click();

    // An editable copy, not the read-only demo; the canvas course starts there, docked.
    await expect(page).toHaveURL(/\/workflow\//);
    await expect(page).not.toHaveURL(/builtin:demo-basic/);
    const card = page.getByRole("region", { name: "Course" });
    await expect(card).toContainText("The canvas");
    await expect(card).toContainText("your copy");
    await card.getByRole("button", { name: "Next" }).click();

    // Each task goes on once it is done.
    const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
    await expect(card).toContainText("Double-click the Map node");
    await expect(node("demo-map-uppercase")).toHaveClass(/tutorial-target/);
    await node("demo-map-uppercase").dblclick();
    await expect(card).toContainText("Case to Lowercase");
    await page.getByLabel("Case", { exact: true }).selectOption("toLowerCase");

    await expect(card).toContainText("remove the second Filter");
    await page.getByRole("button", { name: "Close Panel" }).click();
    await expect(node("demo-filter-bee")).toHaveClass(/tutorial-target/);
    await node("demo-filter-bee").click();
    await page.keyboard.press("Delete");

    await expect(card).toContainText("Open the + menu");
    await page.getByRole("button", { name: "Add node" }).click();
    await expect(card).toContainText("Pick Filter lines");
    await page.getByRole("button", { name: /^Filter lines/ }).click();

    // The canvas moved to show the new node.
    await expect(card).toContainText("Connect it");
    const added = page.locator('.react-flow__node:not([data-id^="demo-"])');
    await expect(added).toBeInViewport();
    await connect(page, node("demo-file-input"), added);
    await expect(card).toContainText("connect the new step to Merge");
    await connect(page, added, node("demo-merge"));

    await expect(card).toContainText("bottom bar");
    await card.getByRole("button", { name: "Next" }).click();
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card.getByRole("button", { name: "Next course: Build with nf-core modules" })).toBeVisible();
    await card.getByRole("link", { name: "All courses" }).click();

    // Done, on the courses page; the offer isn't made again.
    await expect(page).toHaveURL(/\/courses$/);
    await expect(page.getByRole("listitem", { name: "The home page" })).toContainText("Done");
    await expect(page.getByRole("listitem", { name: "The canvas" })).toContainText("Done");
    await page.goto("./");
    await expect(offer).toHaveCount(0);
  });

  test("the canvas course started on its own makes its copy of Demo 1", async ({ page }) => {
    await page.goto("./courses");
    await page.getByRole("listitem", { name: "The canvas" }).getByRole("button", { name: "Start" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    await expect(page).not.toHaveURL(/builtin:demo-basic/);
    await expect(page.getByRole("region", { name: "Course" })).toContainText("your copy");
    await expect(page.locator('.react-flow__node[data-id="demo-map-uppercase"]')).toBeVisible();
  });

  test("the nf-core course starts in an empty workflow made for it", async ({ page }) => {
    await page.goto("./courses");
    await page.getByRole("listitem", { name: "Build with nf-core modules" }).getByRole("button", { name: "Start" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    const card = page.getByRole("region", { name: "Course" });
    await expect(card).toContainText("An empty workflow, made for this course");
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("add a Samplesheet");
    await addNode(page, "Samplesheet");
    await expect(card).toContainText("nf-core Library");
    await card.getByRole("button", { name: "Leave course" }).click();
    await expect(card).toHaveCount(0);
  });

  test("import and export: out as a project, a script and a DAW model, and the script back in", async ({ page }) => {
    await page.goto("./courses");
    await page.getByRole("listitem", { name: "Import and export" }).getByRole("button", { name: "Start" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    const card = page.getByRole("region", { name: "Course" });
    await expect(card).toContainText("Your copy of Demo 1");
    await card.getByRole("button", { name: "Next" }).click();

    await expect(card).toContainText("Open Export");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await expect(card).toContainText("Download project");
    const dialog = page.getByRole("dialog", { name: "Export workflow" });
    let download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download project" }).click();
    await download;
    await expect(card).toContainText("Download script");
    download = page.waitForEvent("download");
    await exportAs(page, "Download script");
    const script = await download;
    await expect(card).toContainText("Download DAW model");
    download = page.waitForEvent("download");
    await exportAs(page, "Download DAW model");
    await download;

    // The home page: the card says where to go, then follows the user there.
    await expect(card).toContainText("Go to the home page");
    await page.getByRole("link", { name: "Home" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(card).toContainText("Import Workflow");
    await expect(page.locator('[data-tutorial="import"]')).toHaveClass(/tutorial-target/);
    await page.getByRole("button", { name: "Import Workflow" }).click();
    await page.getByLabel("Nextflow File, Project Zip, Folder or DAW Model").setInputFiles(await script.path());
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    await expect(card).toContainText("read back from the code");
    await expect(page.locator(".react-flow__node")).toHaveCount(6);
  });

  test("your own steps: a custom process, its code, and a node pack", async ({ page }) => {
    await page.goto("./courses");
    await page.getByRole("listitem", { name: "Your own steps" }).getByRole("button", { name: "Start" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    const card = page.getByRole("region", { name: "Course" });
    await card.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Add node" }).click();
    await page.getByRole("button", { name: "Custom process" }).click();
    await expect(card).toContainText("Save Node");
    await page.getByRole("textbox", { name: "Name", exact: true }).first().fill("Head lines");
    await page.getByRole("button", { name: "Save Node" }).click();
    await expect(card).toContainText("Add it");
    await page.getByRole("button", { name: /^Head lines/ }).first().click();
    await expect(card).toContainText("Code");
    await page.locator(".react-flow__node").first().dblclick();
    await page.getByRole("tab", { name: "Code" }).click();
    await expect(card).toContainText("Download pack");
    await page.getByRole("button", { name: "Close Panel" }).first().click();
    await page.getByRole("button", { name: "Add node" }).click();
    await page.getByRole("button", { name: "Node packs" }).click();
    await page.getByRole("tab", { name: "Export" }).click();
    await page.getByRole("checkbox", { name: /Head lines/ }).check();
    await page.getByRole("textbox", { name: "Pack name" }).fill("Text tools");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download pack" }).click();
    await download;
    await expect(card).toContainText("You wrote a step of your own");
  });

  test("large workflows: the overview, finding a step and its path, a subworkflow's steps, a folded group, channel code", async ({ page }) => {
    test.slow();
    await page.goto("./courses");
    await page.getByRole("listitem", { name: "Large workflows" }).getByRole("button", { name: "Start" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    await expect(page).not.toHaveURL(/builtin:/);
    const card = page.getByRole("region", { name: "Course" });
    const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
    await expect(card).toContainText("Demo 3");
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Fit view");
    await page.locator("[data-canvas-controls]").getByRole("button", { name: "Fit view" }).click();

    await expect(card).toContainText("Find a step");
    await page.getByRole("button", { name: "Find a step" }).click();
    await page.getByRole("combobox", { name: "Find a step" }).fill("salmon");
    await page.getByRole("option", { name: /Salmon quantification/ }).click();
    await card.getByRole("button", { name: "Next" }).click();

    await expect(card).toContainText("Click Salmon quantification");
    await node("salmon_quant").click();
    await expect(card).toContainText("Step in");
    // Found, the canvas is zoomed in on Salmon quantification: the whole workflow again.
    await page.locator("[data-canvas-controls]").getByRole("button", { name: "Fit view" }).click();
    await page.getByRole("button", { name: /^Step in/ }).first().click();
    await expect(card).toContainText("Copy into new workflow");
    await card.getByRole("button", { name: "Skip this step" }).or(card.getByRole("button", { name: "Next" })).click();
    await page.keyboard.press("Escape");

    await expect(card).toContainText("Group into subworkflow");
    await node("fastqc_raw").click();
    await page.keyboard.down("ControlOrMeta");
    await node("trim_galore").click();
    await page.keyboard.up("ControlOrMeta");
    await page.getByRole("toolbar", { name: "Selected steps" }).getByRole("button", { name: "Group into subworkflow…" }).click();
    const dialog = page.getByRole("dialog", { name: "Group into a subworkflow" });
    await dialog.getByLabel("Name").fill("Reads");
    await dialog.getByRole("button", { name: "Group", exact: true }).click();

    await expect(card).toContainText("Fold it");
    await page.getByRole("toolbar", { name: "Canvas" }).getByRole("button", { name: "Fold all groups" }).click();
    await expect(page.getByRole("button", { name: "Unfold group “Reads”" })).toBeVisible();
    await expect(card).toContainText("Group subworkflows");
    await card.getByRole("button", { name: "Next" }).click();

    await expect(card).toContainText("Collect QC reports");
    const channelCode = page.getByRole("switch", { name: "Channel code" });
    await channelCode.click();
    await expect(channelCode).not.toBeChecked();
    await expect(node("qc_reports")).toHaveCount(0);
    await expect(card).toContainText("by group");
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("That's finding your way");
    await expect(card.getByRole("button", { name: "Next course: Choices in a workflow" })).toBeVisible();
  });

  test("choices in a workflow: a Branch from the + menu lets a parameter choose the aligner", async ({ page }) => {
    await page.goto("./courses");
    await page.getByRole("listitem", { name: "Choices in a workflow" }).getByRole("button", { name: "Start" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    const card = page.getByRole("region", { name: "Course" });
    const check = page.getByRole("button", { name: /^Workflow check/ });
    // Two aligners mixed into REPORT: one channel, so no error.
    await expect(card).toContainText("two aligners");
    await expect(check).toHaveAttribute("aria-label", "Workflow check: No problems found");
    await card.getByRole("button", { name: "Next" }).click();

    await expect(card).toContainText("Under Branches, add If / else");
    await addNode(page, "If / else");
    // Lanes come and go as nodes of their own: find the Branch by what it shows.
    const branch = page.locator(".react-flow__node:has([data-branch])");
    await expect(branch).toHaveCount(1);
    await page.keyboard.press("Escape");

    await expect(card).toContainText("choose the parameter aligner");
    await branch.dblclick();
    // The form: the parameter, the comparison, the value.
    await page.getByLabel("Parameter of the if arm").selectOption("aligner");
    await expect(page.getByLabel("Comparison of the if arm")).toHaveValue("is");
    await page.getByLabel("Value of the if arm").fill("star");
    await expect(page.locator("[data-condition]").first()).toContainText("params.aligner == 'star'");
    await page.getByRole("button", { name: "Close Panel" }).click();

    // A line from each arm's exit to an aligner.
    const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
    const drawArm = async (arm: string, id: string) => {
      await connectHandles(page, branch.locator(`.react-flow__handle[data-handleid="${arm}"]`), node(id).locator('.react-flow__handle[data-handleid="branch"]'));
    };
    await expect(card).toContainText("from the if exit to the top of ALIGN_STAR");
    await drawArm("if", "n-align_star");
    await expect(card).toContainText("from the else exit to ALIGN_HISAT");
    await drawArm("else", "n-align_hisat");
    await expect(page.locator('[data-branch-lane="if"]')).toBeVisible();
    await expect(page.locator('[data-branch-lane="else"]')).toBeVisible();
    await expect(check).toHaveAttribute("aria-label", "Workflow check: No problems found");

    await expect(card).toContainText("set aligner to hisat2");
    await expect(branch.locator("[data-branch-now]")).toHaveAttribute("data-branch-now", "if");
    await node("n-params").dblclick();
    await page.getByLabel("Value").first().fill("hisat2");
    await expect(branch.locator("[data-branch-now]")).toHaveAttribute("data-branch-now", "else");
    await page.getByRole("button", { name: "Close Panel" }).click();

    await expect(card).toContainText("Open Export");
    const download = page.waitForEvent("download");
    await exportAs(page, "Download script");
    const script = await readFile(await (await download).path(), "utf8");
    expect(script).toContain("if (params.aligner == 'star') {");
    expect(script).toContain("} else {");
    await page.keyboard.press("Escape");
    await expect(card).toContainText("Add else if");
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Loops");
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("That's choices in a workflow");
  });

  test("beside the flow: the Project panel's parameters, code and files", async ({ page }) => {
    await page.goto("./courses");
    await page.getByRole("listitem", { name: "Beside the flow" }).getByRole("button", { name: "Start" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    const card = page.getByRole("region", { name: "Course" });
    const project = page.getByRole("region", { name: "Project" });
    // The flow on the canvas; the Parameters node and the code outside the flow in the panel.
    await expect(page.locator('.react-flow__node[data-id="n-greet"]')).toBeVisible();
    await expect(page.locator('.react-flow__node[data-id="n-params"]')).toHaveCount(0);
    await expect(project).toContainText("4 parameters · 3 code · 3 config files · 3 files");
    await expect(card).toContainText("what the workflow needs beside its flow");
    await card.getByRole("button", { name: "Next" }).click();

    await expect(card).toContainText("Click Project to open it");
    await project.getByRole("button", { name: /^Project/ }).click();

    await expect(card).toContainText("click greeting");
    await project.getByRole("button", { name: "Parameter greeting" }).click();
    const about = project.getByRole("region", { name: "About the parameter greeting" });
    await expect(about.getByRole("list", { name: "Used by" })).toContainText("GREET");
    // GREET reads it: the rest of the flow dims.
    await expect(page.locator('.react-flow__node[data-id="n-greet"]')).not.toHaveClass(/path-dim/);
    await expect(page.locator('.react-flow__node[data-id="n-loud"]')).toHaveClass(/path-dim/);

    await expect(card).toContainText("set greeting to Hi");
    await about.getByRole("button", { name: "Edit in the Parameters node" }).click();
    await page.getByLabel("Value", { exact: true }).first().fill("Hi");
    await page.getByRole("button", { name: "Close Panel" }).click();
    await expect(project.getByRole("button", { name: "Parameter greeting" })).toContainText("= Hi");

    await expect(card).toContainText("Click print");
    await project.getByRole("button", { name: "Code print" }).click();
    await project.getByRole("region", { name: "About the code print" }).getByRole("button", { name: "Open its code" }).click();
    await expect(page.getByText("Banner.print(params.greeting)").first()).toBeVisible();
    await page.getByRole("button", { name: "Close Panel" }).click();

    await expect(card).toContainText("Open the folder bin/");
    await project.getByRole("button", { name: "Folder bin/" }).click();
    await project.getByRole("button", { name: "File bin/greet.sh" }).click();
    const file = project.getByRole("region", { name: "About the file bin/greet.sh" });
    await expect(file.getByRole("list", { name: "Used by" })).toContainText("GREET");
    await file.getByRole("button", { name: "Open" }).click();
    await expect(project.locator('[data-project-file-content="bin/greet.sh"]')).toContainText('echo "$1, $2!"');

    await expect(card).toContainText("lib/Banner.groovy is the class print calls");
    await card.getByRole("button", { name: "Next" }).click();

    await expect(card).toContainText("Configuration shows the nextflow.config");
    const configuration = project.getByRole("region", { name: "Configuration" });
    await configuration.getByRole("button", { name: "As imported" }).click();
    const included = configuration.getByRole("list", { name: "Config files as included" });
    await expect(included.getByRole("button", { name: "Config conf/base.config" })).toBeVisible();
    await expect(included.getByRole("button", { name: "Config conf/test.config" })).toContainText("profile test");
    await expect(configuration.getByRole("list", { name: "Profiles" })).toContainText("test1 parameter");
    await configuration.getByRole("button", { name: "Open" }).click();
    await expect(configuration.locator('[data-project-file-content="written nextflow.config"]')).toContainText("// Generated by N-WAVE.");
    await expect(card).toContainText("That's beside the flow");
  });

  test("N-WAVE for studies: feature switches and verbose mode in Global Settings", async ({ page }) => {
    await page.goto("./courses");
    await page.getByRole("listitem", { name: "N-WAVE for studies" }).getByRole("button", { name: "Start" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    const card = page.getByRole("region", { name: "Course" });
    await card.getByRole("button", { name: "Next" }).click();
    const hints = page.locator('[data-feature="connectionHints"]');
    await expect(hints).toHaveClass(/tutorial-target/);
    await hints.getByRole("checkbox").uncheck();
    await expect(card).toContainText("switch it on");
    await hints.getByRole("checkbox").check();
    await expect(card).toContainText("Record what happens");
    await page.getByRole("checkbox", { name: /Record what happens/ }).check();
    await expect(card).toContainText("Participant ID");
    await page.getByLabel("Participant ID (this browser)").fill("P01");
    await page.getByLabel("Participant ID (this browser)").press("Enter");
    await expect(card).toContainText("Start test");
    await card.getByRole("button", { name: "Leave course" }).click();
    await expect(card).toHaveCount(0);
  });

  test("the courses page: the basics in the browser, then the advanced ones with an installation", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("region", { name: "Tutorial" }).getByRole("button", { name: "Not now" }).click();
    await page.getByRole("link", { name: "Courses", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Courses", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: "Basics" }).getByRole("button", { name: "Start" })).toHaveCount(9);
    await expect(page.getByRole("region", { name: "Install N-WAVE" })).toContainText("How to install N-WAVE");
    const advanced = page.getByRole("region", { name: "Advanced" });
    await expect(advanced).toContainText("Needs a full install of N-WAVE.");
    await expect(advanced.getByRole("button", { name: "Start" })).toHaveCount(0);
    // All five are written: none is "coming soon", each needs an installation.
    await expect(advanced.getByText("Coming soon")).toHaveCount(0);
    await expect(advanced.getByText("Needs a full install", { exact: true })).toHaveCount(6);
    await page.goto("./");
    await expect(page.getByRole("region", { name: "Tutorial" })).toHaveCount(0);
  });
});

test("the course Run Insight is under Advanced: what it teaches, and that it needs an installation", async ({ page }) => {
  await page.goto("./courses");
  const advanced = page.getByRole("region", { name: "Advanced" });
  const card = advanced.getByRole("listitem", { name: "Run Insight" });
  await expect(card).toContainText("See how each step reads and writes its data, what limited a run");
  for (const topic of ["Bytes read and written", "I/O monitor", "What limited a run", "What if"]) {
    await expect(card).toContainText(topic);
  }
  await expect(card).toContainText("Needs a full install");
  // It comes after Read a workflow's structure.
  const names = await advanced.locator("li[aria-label]").evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
  expect(names.slice(-2)).toEqual(["Read a workflow's structure", "Run Insight"]);
});
