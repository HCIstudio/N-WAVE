import { test as base, expect, type Locator, type Page } from "@playwright/test";

/** Mark the guided tutorial as done so it doesn't overlay the canvas. */
export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      localStorage.setItem("nwave.demoTutorial.completed", "courses-v2");
    });
    await use(page);
  },
});

export { expect };

/**
 * Wait until React Flow has caught up: it measures nodes whose ports changed
 * and applies a fitView in animation frames, so right after either a new
 * handle can't start a connection yet and positions read can be stale. This
 * waits two frames and until the viewport holds still.
 */
export const canvasSettled = async (page: Page): Promise<void> => {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const viewport = document.querySelector(".react-flow__viewport");
            const before = viewport?.getAttribute("style");
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                resolve(viewport?.getAttribute("style") === before)
              )
            );
          })
      )
    )
    .toBe(true);
};

/**
 * Wait for the first fit of a workflow with steps that was just opened. On a
 * busy machine it comes late, and until then the canvas holds still too, at
 * its starting position: canvasSettled alone takes that for settled.
 */
export const openingFitDone = async (page: Page): Promise<void> => {
  await expect(page.locator(".react-flow__viewport")).not.toHaveAttribute("style", /translate\(0px, 0px\) scale\(1\)/);
  await canvasSettled(page);
};

/**
 * Click "Save Workflow" and wait until the save is done: the button is then
 * disabled and shows no spinner (while saving it is disabled and spins). A
 * reload right after the click can come before the save has been stored.
 */
export const saveWorkflow = async (page: Page): Promise<void> => {
  const button = page.getByRole("button", { name: "Save Workflow" });
  await button.click();
  await expect
    .poll(async () => (await button.isDisabled()) && (await button.locator(".animate-spin").count()) === 0)
    .toBe(true);
};

/** Click "Fit view" and wait for the canvas to get there. */
export const fitView = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Fit view" }).click();
  await canvasSettled(page);
};

/** Add a node from the "Add node" menu and return its locator. */
export const addNode = async (page: Page, label: string): Promise<Locator> => {
  const nodes = page.locator(".react-flow__node");
  const before = await nodes.count();
  await page.getByRole("button", { name: "Add node" }).click();
  await page
    .getByRole("button", { name: new RegExp(`^${label}`) })
    .first()
    .click();
  await expect(nodes).toHaveCount(before + 1);
  // A node added out of view makes the canvas zoom out to it (after 50 ms,
  // for 300 ms): until that is done the node isn't where it will be, and a
  // click or double-click on it can miss.
  await page.waitForTimeout(100);
  await canvasSettled(page);
  return nodes.nth(before);
};

/** Install an nf-core module from the nf-core Library, e.g. "nf-core/fastqc". */
export const installNfCoreModule = async (page: Page, moduleId: string): Promise<void> => {
  await page.getByRole("button", { name: "Add node" }).click();
  await page.getByRole("button", { name: "nf-core Library" }).click();
  await page.getByPlaceholder("Search nf-core modules...").fill(moduleId.replace(/^nf-core\//, ""));
  await page.getByRole("button", { name: `Install ${moduleId}`, exact: true }).click();
  await expect(page.getByText(`Installed ${moduleId}.`)).toBeVisible();
  await page.getByRole("button", { name: "Close nf-core library" }).click();
  // The node menu stays open; addNode opens it again.
  await page.getByRole("button", { name: "Add node" }).click();
};

/** Move a node by dragging it, so freshly added nodes don't overlap. */
export const moveNode = async (
  page: Page,
  node: Locator,
  dx: number,
  dy: number
): Promise<void> => {
  const box = await node.boundingBox();
  if (!box) throw new Error("node is not visible");
  // Grab the node near its top edge, away from buttons and handles.
  const x = box.x + box.width / 2;
  const y = box.y + 12;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
};

/** Connect the first source handle of `from` to the first target of `to`. */
export const connect = async (
  page: Page,
  from: Locator,
  to: Locator
): Promise<void> => {
  // A node just added out of view makes the canvas zoom out to it, shortly after.
  await page.waitForTimeout(100);
  await canvasSettled(page);
  const source = from.locator(".react-flow__handle.source").first();
  const target = to.locator(".react-flow__handle.target").first();
  const s = await source.boundingBox();
  const t = await target.boundingBox();
  if (!s || !t) throw new Error("handles are not visible");
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 10 });
  await page.mouse.up();
};

/** Draw a line from one handle to another (a branch's arm exit to a step, …). */
export const connectHandles = async (page: Page, source: Locator, target: Locator): Promise<void> => {
  await page.waitForTimeout(100);
  await canvasSettled(page);
  const s = await source.boundingBox();
  const t = await target.boundingBox();
  if (!s || !t) throw new Error("handles are not visible");
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 10 });
  await page.mouse.up();
};

/** Export from the bottom bar's Export dialog: "Download script", "Download project", ... */
export const exportAs = async (page: Page, action: string): Promise<void> => {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("dialog", { name: "Export workflow" }).getByRole("button", { name: action }).click();
};

/** What the import couldn't do as written: among the workflow check's Import notes (#321). Closes the check again. */
export const expectImportNote = async (page: Page, text: string | RegExp): Promise<void> => {
  const list = page.getByRole("region", { name: "Workflow check" });
  if ((await list.count()) === 0) await page.getByRole("button", { name: /^Workflow check:/ }).click();
  const section = list.locator('[data-section="kind:import"]');
  if ((await section.count()) > 0 && (await section.getAttribute("open")) === null) await section.locator("summary").click();
  await expect(list.getByText(text)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
};

/** Installs the nf-core components the open workflow lacks, from the workflow check next to Run. */
export const installMissingComponents = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: /^Workflow check: .*nf-core component/ }).click();
  const notice = page.getByRole("region", { name: "Missing nf-core components" });
  await notice.getByRole("button", { name: /^Install (them|it)$/ }).click();
  await expect(notice).toHaveCount(0, { timeout: 60_000 });
  await page.keyboard.press("Escape");
};
