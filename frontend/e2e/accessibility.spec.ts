import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// Every page and dialog against the rules a program can check: WCAG 2.2 A and AA (contrast, names,
// roles, target size) and axe's best practices (landmarks, headings).

const DEMO = "./workflow/builtin:demo-basic";

const openDemo = async (page: Page) => {
  await page.goto(DEMO);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
};
const addNodeMenu = async (page: Page) => {
  await openDemo(page);
  await page.getByRole("button", { name: "Add node" }).click();
};

const VIEWS: Record<string, (page: Page) => Promise<unknown>> = {
  home: (page) => page.goto("./"),
  "the import dialog": async (page) => {
    await page.goto("./");
    await page.getByRole("button", { name: "Import Workflow" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  },
  courses: (page) => page.goto("./courses"),
  help: (page) => page.goto("./help"),
  glossary: (page) => page.goto("./glossary"),
  settings: (page) => page.goto("./settings"),
  references: (page) => page.goto("./references"),
  roadmap: (page) => page.goto("./roadmap"),
  "an unknown address": (page) => page.goto("./nothing-here"),
  "the canvas": openDemo,
  "the Add node menu": addNodeMenu,
  "the nf-core library": async (page) => {
    await addNodeMenu(page);
    await page.getByRole("button", { name: "nf-core Library" }).first().click();
    await expect(page.getByRole("dialog", { name: /nf-core Library/ })).toBeVisible();
  },
  "the node packs": async (page) => {
    await addNodeMenu(page);
    await page.getByRole("button", { name: "Node packs" }).click();
    await expect(page.getByRole("dialog", { name: "Node packs" })).toBeVisible();
  },
  "a node's panel": async (page) => {
    await openDemo(page);
    await page.locator(".react-flow__node").first().dblclick();
    await expect(page.getByRole("button", { name: "Close Panel" })).toBeVisible();
  },
  "the export dialog": async (page) => {
    await openDemo(page);
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Export workflow" })).toBeVisible();
  },
};

for (const [name, open] of Object.entries(VIEWS)) {
  test(`accessibility: ${name}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page);
    await expect(page.locator("main").first()).toBeVisible();
    // Colours that fade in are measured once they are there.
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))).then(() => undefined).catch(() => undefined));
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .analyze();
    expect(
      violations.map(({ id, help, nodes }) => `${id}: ${help}\n${nodes.map((node) => `  ${node.html.slice(0, 160)}`).join("\n")}`),
    ).toEqual([]);
  });
}
