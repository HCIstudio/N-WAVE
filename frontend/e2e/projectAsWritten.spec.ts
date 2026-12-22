import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, exportAs, test } from "./fixtures";

// A small project laid out as nf-core pipelines are: its main script, a subworkflow and a module of
// its own, and its config. Exported again, its files are as written (#403, #404, #405).
const MAIN = [
  "include { GREETING } from './subworkflows/local/greeting'",
  "",
  "params.names = 'world'",
  "",
  "workflow {",
  "    // Greet everyone",
  "    GREETING ( channel.of(params.names) )",
  "    GREETING.out.greeted.view()",
  "}",
  "",
].join("\n");

const GREETING = [
  "include { GREET } from '../../../modules/local/greet'",
  "",
  "workflow GREETING {",
  "    take:",
  "    names   // channel: the names",
  "",
  "    main:",
  "    //",
  "    // Each name, greeted",
  "    //",
  "    GREET ( names )",
  "",
  "    emit:",
  "    greeted = GREET.out.text",
  "}",
  "",
].join("\n");

const GREET = [
  "process GREET {",
  "    input:",
  "    val name",
  "",
  "    output:",
  "    stdout emit: text",
  "",
  "    script:",
  '    "echo hello ${name}"',
  "}",
  "",
].join("\n");

const CONFIG = ["params {", "    names = 'world'", "}", "process {", "    cpus = 1", "}", ""].join("\n");

const exported = async (page: Page): Promise<Record<string, string>> => {
  const downloadPromise = page.waitForEvent("download");
  await exportAs(page, "Download project");
  const download = await downloadPromise;
  const folder = download.suggestedFilename().replace(/\.zip$/, "");
  const entries = unzipSync(new Uint8Array(await readFile(await download.path())));
  return Object.fromEntries(Object.entries(entries).map(([name, bytes]) => [name.slice(folder.length + 1), strFromU8(bytes)]));
};

/** The main script without what N-WAVE writes into it: its config block and layout line. */
const code = (script: string) =>
  script
    .replace(/\/\*\s*N-WAVE_NEXTFLOW_CONFIG[\s\S]*?\*\/\s*/, "")
    .split("\n")
    .filter((line) => !line.startsWith("// N-WAVE layout:"))
    .join("\n")
    .trim();

test("an imported project is exported as written: its files, includes and config", async ({ page }) => {
  const zip = zipSync({
    "Greeter/main.nf": strToU8(MAIN),
    "Greeter/subworkflows/local/greeting/main.nf": strToU8(GREETING),
    "Greeter/modules/local/greet/main.nf": strToU8(GREET),
    "Greeter/nextflow.config": strToU8(CONFIG),
  });
  await page.goto("./");
  await page.getByRole("button", { name: "Import Workflow" }).click();
  await page.getByLabel("Nextflow File, Project Zip, Folder or DAW Model").setInputFiles({
    name: "Greeter.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zip),
  });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page).toHaveURL(/\/workflow\//);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();

  const check = async () => {
    const files = await exported(page);
    expect(code(files["main.nf"])).toBe(MAIN.trim());
    expect(files["subworkflows/local/greeting/main.nf"]).toBe(GREETING);
    expect(files["modules/local/greet/main.nf"]).toBe(GREET);
    expect(files["nextflow.config"].startsWith(CONFIG.trimEnd())).toBe(true);
    // N-WAVE's own record of the import stays with N-WAVE.
    expect(Object.keys(files).some((name) => name.startsWith(".nwave"))).toBe(false);
  };
  await check();

  // The Project panel shows the project's files, not N-WAVE's own.
  const project = page.getByRole("region", { name: "Project" });
  await project.getByRole("button", { name: /^Project/ }).click();
  await expect(project).not.toContainText(".nwave");
  await expect(project).not.toContainText("imported-source");

  // Saved and opened again: still as written.
  await page.reload();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  await check();
});
