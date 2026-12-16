import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { addNode, expect, exportAs, test } from "./fixtures";

// The Project panel (top left, under the canvas's bar): what a workflow holds besides its flow.
test.describe("the Project panel", () => {
  test("is on every canvas: one line, and empty where there is nothing beside the flow", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("link", { name: /Demo 1 - Text basics/ }).click();
    const project = page.getByRole("region", { name: "Project" });
    await expect(project).toContainText("· nothing beside the flow");
    // Under the canvas's bar.
    const bar = await page.getByRole("toolbar", { name: "Canvas" }).boundingBox();
    const panel = await project.boundingBox();
    expect(bar && panel && panel.y >= bar.y + bar.height).toBe(true);
    await project.getByRole("button", { name: /^Project/ }).click();
    await expect(project.getByRole("region", { name: "In the code" })).toContainText("None");
    await expect(project.getByRole("region", { name: "Files" })).toContainText("No files");
    // A read-only example: no files are added.
    await expect(project.getByRole("button", { name: "Add files" })).toHaveCount(0);
  });

  test("takes a Parameters node with values only off the canvas, and opens to show where it went", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("button", { name: "New Workflow" }).click();
    await page.getByRole("button", { name: "Empty workflow" }).click();
    const params = await addNode(page, "Parameters");
    // Just added: it stays where it was put.
    await expect(params).toBeVisible();
    await params.dblclick();
    await page.getByRole("button", { name: "Add parameter" }).click();
    await page.getByLabel("Name", { exact: true }).first().fill("depth");
    await page.getByLabel("Value", { exact: true }).fill("10");
    await page.getByRole("button", { name: "Close Panel" }).click();
    await expect(page.locator(".react-flow__node-parameters")).toHaveCount(0);
    const project = page.getByRole("region", { name: "Project" });
    await expect(project.getByRole("button", { name: "Parameter depth" })).toContainText("depth= 10");
    await project.getByRole("button", { name: "Parameter depth" }).click();
    await project.getByRole("button", { name: "Edit in the Parameters node" }).click();
    await expect(page.getByLabel("Value", { exact: true })).toHaveValue("10");
  });

  test("adds a file to a folder of the project, exports it with the workflow, and removes it", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("button", { name: "New Workflow" }).click();
    await page.getByRole("button", { name: "Empty workflow" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    const project = page.getByRole("region", { name: "Project" });
    await project.getByRole("button", { name: /^Project/ }).click();
    await project.getByLabel("Folder for added files").fill("bin");
    await project.getByLabel("Files to add to the project").setInputFiles({
      name: "hello.sh",
      mimeType: "text/x-shellscript",
      buffer: Buffer.from("#!/usr/bin/env bash\necho hello\n"),
    });
    await expect(project.getByRole("button", { name: "File bin/hello.sh" })).toBeVisible();
    await expect(project).toContainText("1 file");

    const download = page.waitForEvent("download");
    await exportAs(page, "Download project");
    const zip = unzipSync(new Uint8Array(await readFile(await (await download).path())));
    const exported = Object.entries(zip).find(([name]) => name.endsWith("/bin/hello.sh"));
    expect(exported && strFromU8(exported[1])).toBe("#!/usr/bin/env bash\necho hello\n");
    await page.keyboard.press("Escape");

    page.once("dialog", (dialog) => void dialog.accept());
    await project.getByRole("button", { name: "Remove bin/hello.sh" }).click();
    await expect(project.getByRole("button", { name: "File bin/hello.sh" })).toHaveCount(0);
    await expect(project).toContainText("No files");
  });
});
