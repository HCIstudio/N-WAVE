import { expect, test } from "./fixtures";

test("the home page separates the built-in demos from your workflows", async ({
  page,
}) => {
  await page.goto("./");
  const demos = page.getByRole("region", { name: "Built-in demos" });
  await expect(demos.getByRole("link")).toHaveCount(4);
  await expect(demos.getByRole("link").nth(0)).toContainText("Demo 1 - Text basics");
  await expect(demos.getByRole("link").nth(1)).toContainText("Demo 2 - nf-core/rnaseq pipeline");
  await expect(demos.getByRole("link").nth(2)).toContainText(
    "Demo 3 - nf-core/rnaseq rebuilt from nodes"
  );
  await expect(demos.getByRole("link").nth(3)).toContainText("Demo 4 - nf-core/rnaseq imported from GitHub");
  // Demos 2 to 4 are one pipeline, each card saying which way N-WAVE works with it.
  await expect(demos.getByRole("link").nth(1)).toContainText("Use a pipeline as it is");
  await expect(demos.getByRole("link").nth(2)).toContainText("Build your own");
  await expect(demos.getByRole("link").nth(3)).toContainText("Understand existing code");
  // Every card says how big it is; a demo is read-only, and your own workflows say when they changed.
  const first = demos.getByRole("list", { name: "About this workflow" }).first();
  await expect(first.getByRole("listitem")).toHaveText([
    "6 nodes",
    "Read-only",
  ]);

  const own = page.getByRole("region", { name: "Your workflows" });
  await expect(own).toContainText("You haven't created any workflows yet.");
  await own.getByRole("button", { name: "New Workflow" }).click();
  await page.getByRole("button", { name: "Empty workflow" }).click();
  await expect(page).toHaveURL(/\/workflow\//);
  await page.getByRole("link", { name: "Home" }).click();
  const card = own.getByRole("link");
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("listitem")).toHaveText(["0 nodes", /^Changed /]);
});

test("Demo 4 is nf-core/rnaseq as an import makes it: large, opened whole as a metro map", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("link", { name: /Demo 4 - nf-core\/rnaseq imported from GitHub/ }).click();
  await expect(page).toHaveURL(/builtin:rnaseq-import/);
  // Hundreds of steps: channel code hidden, the whole workflow in view as a metro map.
  await expect(page.getByRole("switch", { name: /Channel code/ })).not.toBeChecked();
  await expect(page.locator(".canvas-zoom")).toHaveAttribute("data-zoom", "far");
  await expect(page.locator("canvas.metro-layer")).toBeVisible();
});
