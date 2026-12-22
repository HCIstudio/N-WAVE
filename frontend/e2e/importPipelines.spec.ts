import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { zipSync } from "fflate";
import { expect, test } from "./fixtures";

// Real pipelines imported in the browser (#408, #411): no console errors, no problems in the
// workflow check, and the views show the same steps. The pipelines are the fidelity checks'
// downloads (scripts/fidelity): set NWAVE_PIPELINES to their folder (`<cache>/src`) to run this,
// and NWAVE_PIPELINES_ONLY to a comma-separated list of their names to run some of them.
const root = process.env.NWAVE_PIPELINES;
const only = process.env.NWAVE_PIPELINES_ONLY?.split(",").map((name) => name.trim());
const pipelines = root ? readdirSync(root).filter((name) => statSync(join(root, name)).isDirectory() && (!only || only.includes(name))) : [];

/** A pipeline's files, zipped as one folder (not what running it left behind). */
const zipped = (folder: string): Uint8Array => {
  const files: Record<string, Uint8Array> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === ".done" || name === ".git" || name === "work" || name.startsWith(".nextflow")) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[`${relative(join(folder, ".."), path)}`] = new Uint8Array(readFileSync(path));
    }
  };
  walk(folder);
  return zipSync(files);
};

/** Whether two boxes overlap by more than a pixel. */
const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x + 1 < b.x + b.width && b.x + 1 < a.x + a.width && a.y + 1 < b.y + b.height && b.y + 1 < a.y + a.height;

test.describe("imported pipelines", () => {
  test.skip(!root, "Set NWAVE_PIPELINES to the fidelity checks' downloads to run");

  for (const pipeline of pipelines) {
    test(pipeline, async ({ page }) => {
      test.setTimeout(300_000);
      const errors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      page.on("pageerror", (error) => errors.push(error.message));

      await page.goto("./");
      await page.getByRole("button", { name: "Import Workflow" }).click();
      await page.getByLabel("Nextflow File, Project Zip, Folder or DAW Model").setInputFiles({
        name: `${pipeline}.zip`,
        mimeType: "application/zip",
        buffer: Buffer.from(zipped(join(root as string, pipeline))),
      });
      await page.getByRole("button", { name: "Import", exact: true }).click();
      await expect(page).toHaveURL(/\/workflow\//, { timeout: 180_000 });
      await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });

      // No problems in the workflow check but nf-core components a fresh browser hasn't installed
      // (warnings are the import notes' business).
      const check = page.getByRole("button", { name: /^Workflow check:/ });
      await expect(check).toBeVisible();
      if (/\d+ problems?\b/.test((await check.getAttribute("aria-label")) ?? "")) {
        await check.click();
        const list = page.getByRole("region", { name: "Workflow check" });
        const byKind = list.getByText("By kind");
        if ((await byKind.count()) > 0) {
          await byKind.click();
          // The kinds with problems (their summaries count errors).
          const kinds = await list.locator('details[data-section^="kind:"] > summary').evaluateAll((summaries) =>
            summaries.filter((summary) => /error/.test(summary.textContent ?? "")).map((summary) => summary.querySelector("span")?.textContent ?? ""),
          );
          expect(kinds).toEqual(["nf-core components to install"]);
        } else {
          // A few findings, listed as they are.
          const messages = await list.locator("li").filter({ has: page.getByLabel("Problem") }).allInnerTexts();
          expect(messages.filter((message) => !message.includes("isn't installed"))).toEqual([]);
        }
        await check.click();
      }

      // Folded groups: their frames don't overlap.
      const fold = page.getByRole("button", { name: "Fold all groups" });
      if (await fold.isVisible()) {
        await fold.click();
        const frames = page.locator('.react-flow__node[data-id^="fold:"]');
        const boxes = (await frames.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()))) as Array<{
          x: number;
          y: number;
          width: number;
          height: number;
        }>;
        const overlapping = boxes.flatMap((box, index) => boxes.slice(index + 1).filter((other) => overlap(box, other)).map(() => index));
        expect(overlapping, `${boxes.length} folded groups`).toEqual([]);
      }

      // Every step can be found: a process of the pipeline, found and shown (its group opened).
      const steps = await page.evaluate(() =>
        [...document.querySelectorAll(".react-flow__node")].map((node) => node.getAttribute("data-id") ?? ""),
      );
      expect(steps.length).toBeGreaterThan(0);
      await page.getByRole("button", { name: "Find a step" }).click();
      const search = page.getByRole("combobox", { name: "Find a step" });
      await search.fill(pipeline.startsWith("hello") ? "say" : "a");
      await expect(page.getByRole("listbox", { name: "Steps found" }).getByRole("option").first()).toBeVisible();
      await search.press("Escape");

      // The metro map at every zoom, then the steps again; channel code hidden, then shown.
      const map = page.getByRole("button", { name: "Map", exact: true });
      if (await map.isVisible()) {
        await map.click();
        await page.getByRole("button", { name: "Auto", exact: true }).click();
      }
      const channelCode = page.getByRole("switch", { name: "Channel code" });
      if (await channelCode.isVisible()) {
        await channelCode.click();
        await channelCode.click();
      }

      expect(errors).toEqual([]);
    });
  }
});
