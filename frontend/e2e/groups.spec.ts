import { readFile } from "node:fs/promises";
import { canvasSettled, expect, test, exportAs, saveWorkflow } from "./fixtures";

// Grouping steps into a subworkflow (#221), in a copy of Demo 1.
test.describe("groups of steps", () => {
  test("groups selected steps, shows them framed and as one box, and writes a subworkflow", async ({ page }) => {
    await page.goto("./");
    const demoCard = page.getByRole("link", { name: /Demo 1 - Text basics/ });
    await demoCard.hover();
    await demoCard.getByRole("button", { name: "Duplicate" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    const nodes = page.locator(".react-flow__node");
    await expect(nodes).toHaveCount(6);

    // Filter (Barry) and Map: the branch that uppercases.
    const filter = page.locator('.react-flow__node[data-id="demo-filter-barry"]');
    const map = page.locator('.react-flow__node[data-id="demo-map-uppercase"]');
    await filter.click();
    await page.keyboard.down("ControlOrMeta");
    await map.click();
    await page.keyboard.up("ControlOrMeta");
    const bar = page.getByRole("toolbar", { name: "Selected steps" });
    await expect(bar).toContainText("2 steps selected");
    await bar.getByRole("button", { name: "Group into subworkflow…" }).click();

    const dialog = page.getByRole("dialog", { name: "Group into a subworkflow" });
    const name = dialog.getByLabel("Name");
    // A name a step already has says why it can't be used.
    await name.fill("Merge");
    await expect(dialog.getByRole("alert")).toContainText("already the name of a step");
    await name.fill("Barry uppercase");
    await expect(dialog.getByText("BARRY_UPPERCASE")).toBeVisible();
    await dialog.getByRole("button", { name: "Group", exact: true }).click();
    await expect(dialog).toBeHidden();

    // All: a frame around the two steps.
    const frame = page.getByRole("region", { name: "Group “Barry Uppercase”", exact: true });
    await expect(frame).toContainText("Barry Uppercase2 steps");
    await expect(frame.locator("header")).toHaveAttribute("title", "Subworkflow BARRY_UPPERCASE in the code");

    // The group's name opens its editor: its color can be changed there (#318).
    await expect(frame).toHaveAttribute("data-color", "#3b82f6");
    await frame.getByRole("button", { name: "Edit group “Barry Uppercase”" }).click();
    const editor = page.getByRole("dialog", { name: "Edit the group" });
    await expect(editor.getByRole("button", { name: "Ungroup" })).toBeVisible();
    await expect(editor.getByRole("radio", { name: "Blue" })).toBeChecked();
    await editor.getByRole("radio", { name: "Pink" }).check({ force: true });
    await editor.getByRole("button", { name: "Save" }).click();
    await expect(frame).toHaveAttribute("data-color", "#ec4899");

    // The script: the group is a workflow the entry workflow calls.
    const downloadPromise = page.waitForEvent("download");
    await exportAs(page, "Download script");
    const script = await readFile(await (await downloadPromise).path(), "utf8");
    expect(script).toContain("workflow BARRY_UPPERCASE {\n    take:\n    ch_files");
    expect(script).toContain("    BARRY_UPPERCASE(ch_files)");
    expect(script).toMatch(/MERGE\(BARRY_UPPERCASE\.out\.map/);
    // Its color goes with it, so it imports in the same color.
    expect(script).toMatch(/"Map" @BARRY_UPPERCASE#2/);

    // Folded (#313): one node with the group's input and outputs; the code stays the same.
    await frame.getByRole("button", { name: "Fold group “Barry Uppercase”" }).click();
    const folded = page.getByRole("region", { name: "Folded group “Barry Uppercase”" });
    await expect(folded).toContainText("2 steps");
    // In the group's color.
    await expect(page.locator('.react-flow__node[data-id="fold:BARRY_UPPERCASE"]')).toHaveAttribute("style", /--group-color: #ec4899/);
    await expect(filter).toBeHidden();
    await expect(map).toBeHidden();
    await expect(frame).toHaveCount(0);
    const foldedDownload = page.waitForEvent("download");
    await exportAs(page, "Download script");
    expect(await readFile(await (await foldedDownload).path(), "utf8")).toBe(script);

    // Step in: only its steps, and faded what they connect to; Step out: everything again.
    await folded.getByRole("button", { name: "Step in" }).click();
    const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(breadcrumb).toContainText("Barry Uppercase");
    await expect(filter).toBeVisible();
    await expect(map).toBeVisible();
    await expect(page.locator('.react-flow__node[data-id="demo-file-input"]')).toHaveClass(/group-context/);
    await expect(page.locator('.react-flow__node[data-id="demo-output"]')).toBeHidden();
    await page.getByRole("button", { name: "Step out" }).click();
    await expect(breadcrumb).toHaveCount(0);
    await expect(folded).toBeVisible();
    await expect(page.locator('.react-flow__node[data-id="demo-output"]')).toBeVisible();

    // Unfold all, from the bar of the groups.
    await page.getByRole("toolbar", { name: "Canvas" }).getByRole("button", { name: "Unfold all" }).click();
    await expect(folded).toHaveCount(0);
    await expect(filter).toBeVisible();

    // Saved: the same color after a reload.
    await saveWorkflow(page);
    await page.reload();
    // A slow machine takes a while to load the workflow again.
    await expect(frame).toHaveAttribute("data-color", "#ec4899", { timeout: 15_000 });

    // Ungroup, from the group's editor: the steps on their own again.
    await frame.getByRole("button", { name: "Edit group “Barry Uppercase”" }).click();
    await page.getByRole("dialog", { name: "Edit the group" }).getByRole("button", { name: "Ungroup" }).click();
    await expect(frame).toHaveCount(0);
  });

  test("groups what the analysis suggests", async ({ page }) => {
    await page.goto("./");
    const demoCard = page.getByRole("link", { name: /Demo 1 - Text basics/ });
    await demoCard.hover();
    await demoCard.getByRole("button", { name: "Duplicate" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    await expect(page.locator(".react-flow__node")).toHaveCount(6);

    // The demo's recorded analysis (its outputs are named after the workflow,
    // so under the demo's own name): Filter and Map are parallel branches.
    await page.getByRole("button", { name: "Demo 1 - Text basics Copy" }).dblclick();
    await page.getByLabel("Workflow name").fill("Demo 1 - Text basics");
    await page.getByLabel("Workflow name").press("Enter");
    await canvasSettled(page);
    await page.getByRole("button", { name: "Analyse the workflow" }).click();
    const analysis = page.getByRole("dialog", { name: /Analysis of/ });
    const suggested = analysis.getByRole("list", { name: "Suggested groups" });
    await expect(suggested).toContainText("Parallel branches");
    await expect(suggested).toContainText("Filter, Map");
    await suggested.getByRole("button", { name: "Group into subworkflow…" }).click();

    const dialog = page.getByRole("dialog", { name: "Group into a subworkflow" });
    await expect(dialog.getByLabel("Name")).toHaveValue("GROUP");
    await dialog.getByRole("button", { name: "Group", exact: true }).click();
    await expect(page.getByRole("region", { name: "Group “Group”" })).toContainText("2 steps");
  });
});

// Group subworkflows (#314): on import, and switched off and on in Global Settings.
const SUBWORKFLOW_SCRIPT = [
  ...["TRIM", "CLEAN"].map(
    (name) =>
      `process ${name} {\n    input:\n    path x\n    output:\n    path "${name.toLowerCase()}.txt", emit: result\n    script:\n    "touch ${name.toLowerCase()}.txt"\n}\n`,
  ),
  "workflow QC {",
  "    take:",
  "    reads",
  "    main:",
  "    TRIM(reads)",
  "    CLEAN(TRIM.out.result)",
  "    emit:",
  "    result = CLEAN.out.result",
  "}",
  "workflow {",
  "    QC(channel.fromPath(params.input))",
  "}",
  "",
].join("\n");

const importScript = async (page: import("@playwright/test").Page, group: boolean) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Import Workflow" }).click();
  await page.getByLabel("Nextflow File, Project Zip, Folder or DAW Model").setInputFiles({
    name: "qc.nf",
    mimeType: "text/plain",
    buffer: Buffer.from(SUBWORKFLOW_SCRIPT),
  });
  const option = page.getByRole("checkbox", { name: "Group subworkflows" });
  await expect(option).toBeChecked();
  if (!group) await option.uncheck();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page).toHaveURL(/\/workflow\//);
  await expect(page.locator('.react-flow__node[data-id="n-trim"]')).toBeVisible();
};

test("imports subworkflows as groups, or as one flat workflow", async ({ page }) => {
  const frame = page.getByRole("region", { name: "Group “Qc”", exact: true });
  await importScript(page, true);
  await expect(frame).toBeVisible();
  await importScript(page, false);
  await expect(frame).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Fold all groups" })).toHaveCount(0);
});

test("switching groups off draws their steps, laid out again, and on brings them back", async ({ page, context }) => {
  await importScript(page, true);
  const frame = page.getByRole("region", { name: "Group “Qc”", exact: true });
  await expect(frame).toBeVisible();
  const trim = page.locator('.react-flow__node[data-id="n-trim"]');
  const before = await trim.getAttribute("style");

  // Switched off in another tab: this one follows when it comes back into view.
  const settings = await context.newPage();
  await settings.goto("./settings");
  const box = settings.getByRole("region", { name: "Features" }).getByRole("checkbox", { name: /^Groups and folding/ });
  await box.uncheck();
  await expect(box).not.toBeChecked();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(frame).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Fold all groups" })).toHaveCount(0);
  await expect(trim).not.toHaveAttribute("style", before ?? "");

  await box.check();
  await expect(box).toBeChecked();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(frame).toBeVisible();
});

// Zoomed far out (#56): the steps as a metro map, each group a line of its own color.
test("zoomed far out, the steps are a metro map: a station selects its step, a double click zooms to it", async ({ page }) => {
  await importScript(page, true);
  const zoom = page.locator(".canvas-zoom");
  const zoomOut = page.locator("[data-canvas-controls]").getByRole("button", { name: "Zoom out" });
  for (let index = 0; index < 12 && (await zoom.getAttribute("data-zoom")) !== "far"; index += 1) await zoomOut.click();
  await expect(zoom).toHaveAttribute("data-zoom", "far");
  await canvasSettled(page);
  // Drawn: the canvas isn't blank.
  const map = page.locator("canvas.metro-layer");
  await expect(map).toBeVisible();
  await expect.poll(() => map.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL().length)).toBeGreaterThan(3000);

  // A click on TRIM's station selects TRIM.
  const trim = page.locator('.react-flow__node[data-id="n-trim"]');
  const box = await trim.boundingBox();
  if (!box) throw new Error("TRIM isn't on the canvas");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(trim).toHaveClass(/selected/);

  // A double click zooms to it: the step as ever.
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(zoom).toHaveAttribute("data-zoom", "near");
  await expect(map).toHaveCount(1);
  await expect(trim.getByText("TRIM", { exact: true })).toBeVisible();
});

// The view chosen in the bar: the map at any zoom, or the steps at any zoom.
test("the bar switches between the steps and the metro map, whatever the zoom", async ({ page }) => {
  await importScript(page, true);
  const zoom = page.locator(".canvas-zoom");
  const view = page.getByRole("group", { name: "Draw the workflow as" });
  await expect(zoom).not.toHaveAttribute("data-zoom", "far");

  await view.getByRole("button", { name: "Map", exact: true }).click();
  await expect(view.getByRole("button", { name: "Map", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(zoom).toHaveAttribute("data-zoom", "far");
  await expect(page.locator("canvas.metro-layer")).toBeVisible();

  await view.getByRole("button", { name: "Steps", exact: true }).click();
  await expect(page.locator("canvas.metro-layer")).toHaveCount(0);
  const zoomOut = page.locator("[data-canvas-controls]").getByRole("button", { name: "Zoom out" });
  for (let index = 0; index < 12; index += 1) await zoomOut.click();
  await expect(page.locator("canvas.metro-layer")).toHaveCount(0);
  await expect(page.locator('.react-flow__node[data-id="n-trim"]')).toBeVisible();

  // Back to Auto: zoomed this far out, the map.
  await view.getByRole("button", { name: "Auto", exact: true }).click();
  await expect(zoom).toHaveAttribute("data-zoom", "far");
  await expect(page.locator("canvas.metro-layer")).toBeVisible();

  // On Map, a double click on a station goes to the step itself: back to Auto, the step drawn.
  await view.getByRole("button", { name: "Map", exact: true }).click();
  await canvasSettled(page);
  const trim = page.locator('.react-flow__node[data-id="n-trim"]');
  const box = await trim.boundingBox();
  if (!box) throw new Error("TRIM isn't on the canvas");
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(view.getByRole("button", { name: "Auto", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(zoom).toHaveAttribute("data-zoom", "near");
  await expect(trim.getByText("TRIM", { exact: true })).toBeVisible();
});
