import { expect, test } from "./fixtures";

// Find a step (#316): Ctrl+F or ⌘+F, type part of its name, choose it.

test("finds a step on a read-only example and goes to it", async ({ page }) => {
  await page.goto("./workflow/builtin:demo-basic");
  const map = page.locator('.react-flow__node[data-id="demo-map-uppercase"]');
  await expect(map).toBeVisible();

  // Listed with the other shortcuts.
  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("?");
  const shortcuts = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(shortcuts).toContainText("Find a step");
  await page.keyboard.press("Escape");
  await expect(shortcuts).toBeHidden();

  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("ControlOrMeta+f");
  const search = page.getByRole("combobox", { name: "Find a step" });
  await expect(search).toBeFocused();
  await search.fill("ma");
  const results = page.getByRole("listbox", { name: "Steps found" });
  await expect(results.getByRole("option")).toHaveCount(1);
  await expect(results.getByRole("option").first()).toContainText("Map");
  await search.press("Enter");
  await expect(search).toHaveCount(0);
  // Selected and outlined for a moment.
  await expect(map).toHaveClass(/selected/);
  await expect(map).toHaveClass(/find-flash/);
  await expect(map).not.toHaveClass(/find-flash/, { timeout: 4000 });

  // Nothing found says so; Escape closes it.
  await page.getByRole("button", { name: "Find a step" }).click();
  await search.fill("no such step");
  await expect(results).toContainText("No step is called that.");
  await search.press("Escape");
  await expect(search).toHaveCount(0);
});

const SCRIPT = [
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

test("a step in a folded group: the group opens first; a group is found too", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Import Workflow" }).click();
  await page.getByLabel("Nextflow File, Project Zip, Folder or DAW Model").setInputFiles({
    name: "qc.nf",
    mimeType: "text/plain",
    buffer: Buffer.from(SCRIPT),
  });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page).toHaveURL(/\/workflow\//);
  const clean = page.locator('.react-flow__node[data-id="n-clean"]');
  await expect(clean).toBeVisible();
  await page.getByRole("button", { name: "Fold all groups" }).click();
  await expect(clean).toBeHidden();

  const search = page.getByRole("combobox", { name: "Find a step" });
  // The group by its name.
  await page.getByRole("button", { name: "Find a step" }).click();
  await search.fill("qc");
  await expect(page.getByRole("option").first()).toContainText(/Group · \d+ steps/);
  await page.getByRole("option").first().click();
  await expect(page.locator('.react-flow__node[data-id="fold:QC"]')).toHaveClass(/find-flash/);

  // A step in it: stepped in, shown.
  await page.keyboard.press("ControlOrMeta+f");
  await search.fill("clea");
  await search.press("Enter");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Qc");
  await expect(clean).toBeVisible();
  await expect(clean).toHaveClass(/find-flash/);
});
