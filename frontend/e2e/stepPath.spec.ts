import { expect, test } from "./fixtures";

// A selected step's path (#317): what it depends on and affects; the rest dimmed.

test("selecting a step highlights its path and dims the rest; clearing shows everything", async ({ page }) => {
  await page.goto("./workflow/builtin:demo-basic");
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const map = node("demo-map-uppercase");
  await expect(map).toBeVisible();

  await map.click();
  // On its path: from the File Input through Map to the output.
  for (const id of ["demo-file-input", "demo-filter-barry", "demo-map-uppercase", "demo-merge", "demo-output"]) {
    await expect(node(id)).not.toHaveClass(/path-dim/);
  }
  // The other filter is neither upstream nor downstream of it.
  await expect(node("demo-filter-bee")).toHaveClass(/path-dim/);
  await expect(page.locator('.react-flow__edge[data-id="demo-edge-filter-bee-merge"]')).toHaveClass(/path-dim/);
  await expect(page.locator('.react-flow__edge[data-id="demo-edge-map-merge"]')).not.toHaveClass(/path-dim/);

  // A click on the empty canvas clears the selection: nothing dimmed.
  await page.locator(".react-flow__pane").click({ position: { x: 10, y: 400 } });
  await expect(page.locator(".react-flow__node.path-dim")).toHaveCount(0);
});

test("switched off in Global Settings, selecting a step dims nothing", async ({ page }) => {
  await page.goto("./settings");
  const box = page.getByRole("region", { name: "Features" }).getByRole("checkbox", { name: /^Path of a selected step/ });
  await box.uncheck();
  await expect(box).not.toBeChecked();
  await page.goto("./workflow/builtin:demo-basic");
  const map = page.locator('.react-flow__node[data-id="demo-map-uppercase"]');
  await map.click();
  await expect(map).toHaveClass(/selected/);
  await expect(page.locator(".react-flow__node.path-dim")).toHaveCount(0);
});
