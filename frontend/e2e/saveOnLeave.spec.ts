import { addNode, expect, moveNode, test } from "./fixtures";

// Autosave waits a moment after the last change: going Home before that saves it then.
test("a change made just before going Home is saved", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "New Workflow" }).click();
  await page.getByRole("button", { name: "Empty workflow" }).click();
  await expect(page).toHaveURL(/\/workflow\//);
  const url = page.url();
  const node = await addNode(page, "Filter lines");
  await page.getByRole("button", { name: "Save Workflow" }).click();
  await expect(page.getByRole("button", { name: "Save Workflow" })).toBeEnabled();
  await page.waitForTimeout(3000);

  // Where the node is: its transform (the style also holds the selection's z-index).
  const place = () => page.locator(".react-flow__node").first().evaluate((element) => (element as HTMLElement).style.transform);
  await moveNode(page, node, 200, 150);
  const moved = await place();
  await page.getByRole("link", { name: "Home" }).click();
  await expect(page).not.toHaveURL(/\/workflow\//);
  // The Home page shown: the workflow's page has gone. (Its code loads on demand, and a Back
  // before it shows keeps the workflow's page as it was, with nothing left.)
  await expect(page.getByRole("button", { name: "New Workflow" })).toBeVisible();

  // Back to the workflow as a user goes back (no page load), then a reload:
  // a reload at once can cut short the save that leaving started.
  await page.goBack();
  await expect(page).toHaveURL(url);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect.poll(place).toBe(moved);
  await page.reload();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect.poll(place).toBe(moved);
});
