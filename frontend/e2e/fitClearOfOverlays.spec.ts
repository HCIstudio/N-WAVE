import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** The steps that something drawn over the canvas covers, by their ids. */
const coveredSteps = async (page: Page, overlays: string) =>
  page.evaluate(
    ({ selector }) => {
      const boxes = [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect());
      return [...document.querySelectorAll<HTMLElement>(".react-flow__node")]
        .filter((node) => {
          const box = node.getBoundingClientRect();
          return boxes.some((over) => box.left < over.right && box.right > over.left && box.top < over.bottom && box.bottom > over.top);
        })
        .map((node) => node.dataset.id);
    },
    { selector: overlays },
  );

// What is drawn over the canvas: the minimap, the zoom buttons, the bars, the course card, the run panel.
const OVERLAYS = '[data-canvas-overlay], .react-flow__minimap, [data-canvas-controls], [aria-label="Course"]';

test("a course's workflow opens with no step under the minimap, the zoom buttons or the course card", async ({ page }) => {
  await page.goto("./courses");
  await page.getByRole("listitem", { name: "Choices in a workflow" }).getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("region", { name: "Course" })).toBeVisible();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  await expect.poll(() => coveredSteps(page, OVERLAYS)).toEqual([]);
});

test("opening the run panel moves the steps it would cover out from under it, and no closer", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("link", { name: /Demo 1 - Text basics/ }).click();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  await expect.poll(() => coveredSteps(page, OVERLAYS)).toEqual([]);
  const before = await page.locator(".react-flow__node").first().boundingBox();

  await page.getByRole("region", { name: "Runs" }).getByRole("button", { name: "Expand run panel" }).click();
  const panel = page.getByRole("region", { name: "Run panel" });
  await expect(panel).toBeVisible();
  await expect.poll(() => coveredSteps(page, '[aria-label="Run panel"]')).toEqual([]);
  const after = await page.locator(".react-flow__node").first().boundingBox();
  expect(after && before && after.width <= before.width + 0.5).toBe(true);
  // Every step is still in view.
  const pane = await page.locator(".react-flow__pane").boundingBox();
  for (const node of await page.locator(".react-flow__node").all()) {
    const box = await node.boundingBox();
    expect(box && pane && overlaps(box, pane) && box.x >= pane.x - 1 && box.x + box.width <= pane.x + pane.width + 1).toBe(true);
  }
});
