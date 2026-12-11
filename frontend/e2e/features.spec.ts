import type { Locator, Page } from "@playwright/test";
import { canvasSettled, expect, installMissingComponents, test } from "./fixtures";

// Global Settings → Features: a switched-off feature is hidden everywhere,
// and workflows still open.

const features = (page: Page) => page.getByRole("region", { name: "Features" });

const switchOff = async (page: Page, label: string) => {
  const box = features(page).getByRole("checkbox", { name: new RegExp(`^${label}`) });
  await box.uncheck();
  await expect(box).not.toBeChecked();
};

test("switched-off features are hidden, and workflows that use them still open", async ({ page }) => {
  await page.goto("./settings");
  for (const label of ["Templates and built-in examples", "Custom code", "Node packs", "Glossary and Help", "Run profiles"]) {
    await switchOff(page, label);
  }
  await features(page).getByRole("radio", { name: /^Off/ }).check();
  await expect(page.getByRole("link", { name: "Help" })).toHaveCount(0);

  // Kept after a reload.
  await page.reload();
  await expect(features(page).getByRole("checkbox", { name: /^Custom code/ })).not.toBeChecked();
  await expect(features(page).getByRole("radio", { name: /^Off/ })).toBeChecked();

  await page.getByRole("link", { name: "Workflows" }).click();
  await expect(page.getByRole("heading", { name: "Workflows", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Built-in demos" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Help" })).toHaveCount(0);

  // New Workflow starts empty, without the template choice.
  await page.getByRole("button", { name: "New Workflow" }).click();
  await expect(page).toHaveURL(/\/workflow\//);
  await expect(page.getByRole("button", { name: /^Workflow check/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Help" })).toHaveCount(0);

  await page.getByRole("button", { name: "Add node" }).click();
  await expect(page.getByRole("button", { name: "nf-core Library" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Custom process" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Node packs" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Execution Settings" }).click();
  await expect(page.getByRole("button", { name: "Execution", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Profiles" })).toHaveCount(0);

  // A built-in example still opens by its link.
  await page.goto("./workflow/builtin:demo-basic");
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
});

const handle = (page: Page, nodeId: string, type: "source" | "target", name: string): Locator =>
  page.locator(`[data-id="${nodeId}"] .react-flow__handle.${type}[data-handleid="${name}"]`);

test("without connection hints, inputs aren't marked while dragging", async ({ page }) => {
  test.setTimeout(120_000);
  await page.route("https://raw.githubusercontent.com/nf-core/modules/**", (route) =>
    route.fulfill({ contentType: "text/plain", body: "process STAND_IN {\n}\n" }),
  );
  await page.goto("./settings");
  await switchOff(page, "Connection hints");

  await page.goto("./workflow/builtin:rnaseq-star-salmon");
  await installMissingComponents(page);
  await canvasSettled(page);

  const box = await handle(page, "reference", "source", "fasta").boundingBox();
  if (!box) throw new Error("handle is not visible");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 40, { steps: 5 });
  await expect(handle(page, "star_index", "target", "gtf")).not.toHaveAttribute("data-fit", /.*/);
  await expect(handle(page, "star_index", "target", "fasta")).not.toHaveAttribute("data-fit", /.*/);
  await page.mouse.up();
});

test("the canvas performance view, switched on in verbose mode, sits above the minimap", async ({ page }) => {
  await page.goto("./workflow/builtin:rnaseq-star-salmon");
  await canvasSettled(page);
  // Off by default.
  await expect(page.getByRole("region", { name: "Canvas performance" })).toHaveCount(0);

  await page.goto("./settings");
  // A debugging tool, next to verbose mode, not among the features.
  await expect(features(page).getByRole("checkbox", { name: /^Canvas performance view/ })).toHaveCount(0);
  const box = page.getByRole("region", { name: "Verbose mode", exact: true }).getByRole("checkbox", { name: /^Canvas performance view/ });
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(box).toBeChecked();

  await page.goto("./workflow/builtin:rnaseq-star-salmon");
  const panel = page.getByRole("region", { name: "Canvas performance" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("heading")).toContainText(/\d+ fps/);
  await expect(panel).toContainText(/\d+ \/ \d+ nodes · \d+ lines/);
  // Nothing simplified in a small workflow.
  await expect(panel.getByRole("list", { name: "Simplified to stay fast" })).toHaveCount(0);
  const panelBox = await panel.boundingBox();
  const minimapBox = await page.locator(".react-flow__minimap").boundingBox();
  expect(panelBox && minimapBox && panelBox.y + panelBox.height <= minimapBox.y).toBe(true);
  expect(Math.abs((panelBox?.x ?? 0) - (minimapBox?.x ?? 0))).toBeLessThan(2);
});
