import { readFile } from "node:fs/promises";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, exportAs, test } from "./fixtures";

// A project's lib/, bin/ and assets/ aren't nodes: they are kept with the
// workflow, and "Download project" writes them back.
const MAIN = [
  "workflow {",
  "  log.info Greeting.text()",
  "  GREET(channel.of('world'))",
  "  GREET.out.view()",
  "}",
  "process GREET {",
  "  input:",
  "  val name",
  "  output:",
  "  stdout",
  "  script:",
  '  "greet.sh ${name}"',
  "}",
].join("\n");

test("an imported project's lib/, bin/ and assets/ go into its export", async ({ page }) => {
  const zip = zipSync({
    "Greeter/main.nf": strToU8(MAIN),
    "Greeter/lib/Greeting.groovy": strToU8("class Greeting { static String text() { 'hi' } }"),
    "Greeter/bin/greet.sh": strToU8('#!/bin/sh\necho "greet $1"'),
    "Greeter/assets/logo.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]),
    "Greeter/.github/ci.yml": strToU8("on: push"),
  });
  await page.goto("./");
  await page.getByRole("button", { name: "Import Workflow" }).click();
  await page.getByLabel("Nextflow File, Project Zip, Folder or DAW Model").setInputFiles({
    name: "Greeter.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zip),
  });
  await expect(page.getByText(/3 other files/)).toBeVisible();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page).toHaveURL(/\/workflow\//);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();

  // Opened again, so the files come from where the workflow keeps them.
  await page.reload();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await exportAs(page, "Download project");
  const download = await downloadPromise;
  const entries = unzipSync(new Uint8Array(await readFile(await download.path())));
  const folder = download.suggestedFilename().replace(/\.zip$/, "");
  expect(strFromU8(entries[`${folder}/lib/Greeting.groovy`])).toContain("class Greeting");
  expect(strFromU8(entries[`${folder}/bin/greet.sh`])).toContain("greet $1");
  expect([...entries[`${folder}/assets/logo.png`]]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
  expect(Object.keys(entries).some((name) => name.includes(".github"))).toBe(false);
});
