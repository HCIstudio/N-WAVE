import { readFile } from "node:fs/promises";
import { expect, exportAs, test } from "./fixtures";

// Channel code shown or hidden (#315): steps connected straight through it;
// the code stays the same, and the choice is kept for the workflow.
const SCRIPT = [
  ...["TRIM", "ALIGN"].map(
    (name) =>
      `process ${name} {\n    input:\n    path reads\n    output:\n    path "${name.toLowerCase()}.txt", emit: result\n    script:\n    "cat $reads > ${name.toLowerCase()}.txt"\n}\n`,
  ),
  "workflow {",
  "    ch_reads = Channel.fromPath(params.reads)",
  "    TRIM(ch_reads)",
  "    ch_trimmed = TRIM.out.result.mix(ch_reads).map { it }",
  "    ALIGN(ch_trimmed)",
  "}",
  "",
].join("\n");

const script = async (page: import("@playwright/test").Page) => {
  const download = page.waitForEvent("download");
  await exportAs(page, "Download script");
  return readFile(await (await download).path(), "utf8");
};

test("hides channel code, connects the steps through it, and shows it again", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Import Workflow" }).click();
  await page.getByLabel("Nextflow File, Project Zip, Folder or DAW Model").setInputFiles({
    name: "align.nf",
    mimeType: "text/plain",
    buffer: Buffer.from(SCRIPT),
  });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page).toHaveURL(/\/workflow\//);
  const code = page.locator('.react-flow__node[data-id="n-ch_trimmed"]');
  const trim = page.locator('.react-flow__node[data-id="n-trim"]');
  await expect(code).toBeVisible();
  const before = await script(page);

  // Shown by default; hidden: the steps only, connected dashed through it.
  const toggle = page.getByRole("button", { name: /^Channel code:/ });
  await expect(toggle).toHaveText("Channel code: shown");
  await toggle.click();
  await expect(toggle).toHaveText("Channel code: hidden");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(code).toBeHidden();
  await expect(trim).toBeVisible();
  const through = page.locator('g[data-derived="through"]');
  await expect(through).toHaveCount(1);
  expect(await script(page)).toBe(before);

  // Kept for the workflow.
  await page.reload();
  await expect(page.getByRole("button", { name: "Channel code: hidden" })).toBeVisible();
  await expect(code).toBeHidden();

  // The connection lists the channel code it goes through, and shows it.
  // A click on the line itself, halfway along it.
  const point = await through.locator("path").first().evaluate((path) => {
    const line = path as SVGPathElement;
    const at = line.getPointAtLength(line.getTotalLength() / 2);
    const screen = new DOMPoint(at.x, at.y).matrixTransform(line.getScreenCTM() ?? undefined);
    return { x: screen.x, y: screen.y };
  });
  await page.mouse.click(point.x, point.y);
  const popover = page.getByRole("dialog", { name: "Through channel code" });
  await expect(popover).toContainText("ch_trimmed");
  await popover.getByRole("button", { name: "Show channel code" }).click();
  await expect(code).toBeVisible();
  await expect(page.getByRole("button", { name: "Channel code: shown" })).toBeVisible();
  expect(await script(page)).toBe(before);
});

test("switched off in Global Settings, channel code is always drawn", async ({ page }) => {
  await page.goto("./settings");
  const box = page.getByRole("region", { name: "Features" }).getByRole("checkbox", { name: /^Hiding channel code/ });
  await box.uncheck();
  await expect(box).not.toBeChecked();
  await page.goto("./");
  await page.getByRole("button", { name: "Import Workflow" }).click();
  await page.getByLabel("Nextflow File, Project Zip, Folder or DAW Model").setInputFiles({
    name: "align.nf",
    mimeType: "text/plain",
    buffer: Buffer.from(SCRIPT),
  });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.locator('.react-flow__node[data-id="n-ch_trimmed"]')).toBeVisible();
  await expect(page.getByRole("button", { name: /^Channel code:/ })).toHaveCount(0);
});
