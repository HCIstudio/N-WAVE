import { expect, test } from "./fixtures";

// With the keyboard alone: a node reached with Tab shows that it has the focus,
// and Enter opens it.
test("a node reached with Tab shows a focus outline, and Enter opens it", async ({ page }) => {
  await page.goto("./workflow/builtin:demo-basic");
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  let onNode = false;
  for (let i = 0; i < 80 && !onNode; i++) {
    await page.keyboard.press("Tab");
    onNode = await page.evaluate(() => document.activeElement?.classList.contains("react-flow__node") ?? false);
  }
  expect(onNode).toBe(true);
  const outline = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement as Element);
    return { style: style.outlineStyle, width: style.outlineWidth };
  });
  expect(outline.style).not.toBe("none");
  expect(Number.parseFloat(outline.width)).toBeGreaterThanOrEqual(2);

  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Close Panel" })).toBeVisible();
});
