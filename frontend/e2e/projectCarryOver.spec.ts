import { readFile } from "node:fs/promises";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, exportAs, test } from "./fixtures";

// What an imported project's own config gives its runs: plugins, resources by
// label, environment, its least Nextflow version; and its values, to use.
const MAIN = [
  "include { GREETING } from './subworkflows/local/greeting'",
  "",
  "workflow {",
  "  GREETING(channel.of('world'))",
  "  GREETING.out.greeted.view()",
  "}",
].join("\n");

// A subworkflow of its own: a group on the canvas, folded in the test.
const GREETING = [
  "include { GREET } from '../../../modules/local/greet'",
  "",
  "workflow GREETING {",
  "  take:",
  "  names",
  "",
  "  main:",
  "  GREET(names)",
  "  SHOUT(GREET.out)",
  "",
  "  emit:",
  "  greeted = SHOUT.out",
  "}",
  "",
  "process SHOUT {",
  "  input:",
  "  val text",
  "  output:",
  "  stdout",
  "  script:",
  '  "echo ${text}"',
  "}",
].join("\n");

const GREET = [
  "process GREET {",
  "  label 'process_low'",
  "  input:",
  "  val name",
  "  output:",
  "  stdout",
  "  script:",
  '  "echo ${params.greeting} ${name}"',
  "}",
].join("\n");

const CONFIG = [
  "params {",
  "    greeting = 'hello'",
  "}",
  "process {",
  "    withLabel:process_low {",
  "        cpus = 2",
  "    }",
  "}",
  "env {",
  "    GREETER_MODE = 'loud'",
  "}",
  "plugins {",
  "    id 'nf-schema@2.5.1'",
  "}",
  "manifest {",
  "    nextflowVersion = '!>=25.10.0'",
  "}",
  "profiles {",
  "    test { params.greeting = 'hi from test' }",
  "    docker { docker.enabled = true }",
  "}",
].join("\n");

test("an imported project's config goes into its runs and export, and its values into a Parameters node", async ({ page }) => {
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

  // Its steps in a folded group: values go to the workflow's nodes, and the steps stay as they are.
  await page.getByRole("button", { name: "Fold all groups" }).click();
  const check = page.getByRole("button", { name: /^Workflow check/ });
  const checkBefore = await check.getAttribute("aria-label");
  const drawn = await page.locator(".react-flow__node").count();

  const project = page.getByRole("region", { name: "Project" });
  await project.getByRole("button", { name: /^Project/ }).click();
  // Runs use the project's own config, so nothing has to be carried over, and its parameters count already.
  await expect(project.getByRole("region", { name: "Configuration" })).toContainText("the project's own, with N-WAVE's changes");
  await expect(project.getByRole("region", { name: "Carried into runs" })).toHaveCount(0);
  await expect(project.getByRole("button", { name: "Use the config's values in runs" })).toHaveCount(0);

  // The config's value of a parameter the workflow reads, into a Parameters node.
  await project.getByRole("button", { name: "Parameter greeting" }).click();
  await project.getByRole("button", { name: "Put greeting in a Parameters node" }).click();
  await expect(project.getByRole("status")).toContainText("1 added");
  await expect(project.getByRole("button", { name: "Parameter greeting" })).toContainText("hello");
  await expect(project.getByRole("region", { name: "About the parameter greeting" })).toContainText("is set in the Parameters node");

  // A profile's parameters, the same way: the value changes.
  await project.getByRole("button", { name: "As imported" }).click();
  await project.getByRole("button", { name: "Use the profile test's parameters in runs" }).click();
  await expect(project.getByRole("region", { name: "Configuration" }).getByRole("status")).toContainText("1 changed");
  await expect(project.getByRole("button", { name: "Parameter greeting" })).toContainText("hi from test");
  await expect(check).toHaveAttribute("aria-label", checkBefore ?? "");
  await expect(page.locator(".react-flow__node")).toHaveCount(drawn);
  // A profile without parameters (it picks containers) has nothing to use.
  await expect(project.getByRole("button", { name: "Use the profile docker's parameters in runs" })).toHaveCount(0);

  const downloadPromise = page.waitForEvent("download");
  await exportAs(page, "Download project");
  const download = await downloadPromise;
  const entries = unzipSync(new Uint8Array(await readFile(await download.path())));
  const folder = download.suggestedFilename().replace(/\.zip$/, "");
  const config = strFromU8(entries[`${folder}/nextflow.config`]);
  expect(config).toContain("id 'nf-schema@2.5.1'");
  expect(config).toContain("withLabel:process_low");
  expect(config).toContain("GREETER_MODE = 'loud'");
  const exported = Object.entries(entries)
    .filter(([name]) => name.endsWith(".nf") || name.endsWith(".config"))
    .map(([, bytes]) => strFromU8(bytes))
    .join("\n");
  expect(exported).toContain("hi from test");
  expect(strFromU8(entries[`${folder}/README.md`])).toContain("25.10.0");
});
