import { BRANCHES_SCRIPT } from "../src/courses/courseWorkflows";
import { addNode, canvasSettled, openingFitDone, expect, test } from "./fixtures";

// A wider window than the other tests use: the new node lands near its right edge.
test.use({ viewport: { width: 1440, height: 900 } });

test("a node added from the + menu is in view whole, with its exits", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Import Workflow" }).click();
  await page.getByLabel("Nextflow File, Project Zip, Folder or DAW Model").setInputFiles({
    name: "two-aligners.nf",
    mimeType: "text/plain",
    buffer: Buffer.from(BRANCHES_SCRIPT),
  });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page).toHaveURL(/\/workflow\//);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  await openingFitDone(page);

  await addNode(page, "If / else");
  await page.keyboard.press("Escape");
  // A node out of view makes the canvas fit the workflow, shortly after.
  await page.waitForTimeout(100);
  await canvasSettled(page);
  const branch = page.locator(".react-flow__node:has([data-branch])");
  for (const arm of ["if", "else"]) {
    const exit = await branch.locator(`.react-flow__handle[data-handleid="${arm}"]`).boundingBox();
    expect(exit, `the ${arm} exit is drawn`).not.toBeNull();
    if (!exit) return;
    expect(exit.x + exit.width, `the ${arm} exit is in the window`).toBeLessThanOrEqual(1440);
    expect(exit.y + exit.height).toBeLessThanOrEqual(900);
  }
});
