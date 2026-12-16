import { readFile } from "node:fs/promises";
import { addNode, connect, expect, fitView, moveNode, test, exportAs, saveWorkflow } from "./fixtures";

test.describe("canvas flow", () => {
  test("create a workflow, add and connect nodes, generate the script", async ({
    page,
  }) => {
    await page.goto("./");
    await page.getByRole("button", { name: "New Workflow" }).click();
    await page.getByRole("button", { name: "Empty workflow" }).click();
    await expect(page).toHaveURL(/\/workflow\//);

    // Build: File Input -> Filter -> Display Output
    // New nodes are placed next to each other, never on top.
    const input = await addNode(page, "File Input");
    // Upload while the node is in view: setting a file scrolls its field
    // into view, which would shift the canvas.
    await input.locator('input[type="file"]').setInputFiles({
      name: "greetings.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("hello world\ngoodbye world\n"),
    });
    await expect(input).toContainText("1 file");
    await moveNode(page, input, -450, 0);
    const filter = await addNode(page, "Filter lines");
    const output = await addNode(page, "Display Output");
    await fitView(page);

    await connect(page, input, filter);
    await connect(page, filter, output);
    await expect(page.locator(".react-flow__edge")).toHaveCount(2);

    // Generating the script downloads it as <workflow name>.nf
    const downloadPromise = page.waitForEvent("download");
    await exportAs(page, "Download script");
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.nf$/);

    const script = await readFile(await download.path(), "utf8");
    expect(script).toContain("workflow {");
    expect(script).toMatch(/process\s+\w*FILTER\w*/i);
    expect(script).toContain("greetings.txt");
  });

  test("saved workflows survive a reload", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("button", { name: "New Workflow" }).click();
    await page.getByRole("button", { name: "Empty workflow" }).click();
    await expect(page).toHaveURL(/\/workflow\//);

    await addNode(page, "Filter lines");
    await saveWorkflow(page);

    await page.reload();
    // A slow machine takes a while to load the workflow again.
    await expect(page.locator(".react-flow__node")).toHaveCount(1, { timeout: 15_000 });
  });

  test("the bundled demo workflow renders and can be duplicated", async ({
    page,
  }) => {
    await page.goto("./");
    const demoCard = page.getByRole("link", { name: /Demo 1 - Text basics/ });
    await demoCard.click();
    await expect(page.locator(".react-flow__node")).toHaveCount(6);
    await expect(page.locator(".react-flow__edge")).toHaveCount(6);
    const demoUrl = page.url();

    await page.goto("./");
    await demoCard.hover();
    await demoCard.getByRole("button", { name: "Duplicate" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    expect(page.url()).not.toBe(demoUrl);
    await expect(page.locator(".react-flow__node")).toHaveCount(6);
  });

  test("unknown workflows show a not-found screen", async ({ page }) => {
    await page.goto("./workflow/does-not-exist");
    await expect(page.getByRole("alert")).toContainText("Workflow not found");
    await page.getByRole("link", { name: "Back to workflow library" }).click();
    await expect(
      page.getByRole("heading", { name: "Workflows", exact: true })
    ).toBeVisible();
  });

  test("dragging a node onto the trash deletes it", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("button", { name: "New Workflow" }).click();
    await page.getByRole("button", { name: "Empty workflow" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    const filter = await addNode(page, "Filter lines");

    const box = await filter.boundingBox();
    if (!box) throw new Error("node is not visible");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2, {
      steps: 5,
    });
    const trash = page.locator("#delete-drop-zone");
    const zone = await trash.boundingBox();
    if (!zone) throw new Error("the trash doesn't show while dragging");
    // It can be seen and reached: nothing covers it, and it is clear of the Runs bar.
    expect(
      await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest("#delete-drop-zone")), {
        x: zone.x + zone.width / 2,
        y: zone.y + zone.height / 2,
      }),
    ).toBe(true);
    const runs = await page.getByRole("region", { name: "Runs" }).boundingBox();
    if (runs) expect(zone.y + zone.height).toBeLessThanOrEqual(runs.y);
    await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2, {
      steps: 10,
    });
    await expect(trash).toHaveClass(/bg-red-500/);
    await page.mouse.up();

    await expect(page.locator(".react-flow__node")).toHaveCount(0);
  });

  test("dragging a node of a built-in demo asks, then opens a copy with the node moved", async ({
    page,
  }) => {
    await page.goto("./workflow/builtin:demo-basic");
    const node = page.locator(".react-flow__node").nth(1);
    await expect(node).toBeVisible();
    const before = await node.boundingBox();
    if (!before) throw new Error("node is not visible");

    await moveNode(page, node, 160, 80);
    const dialog = page.getByRole("dialog", { name: "Make your own copy to edit" });
    await expect(dialog).toContainText("is an example, so it can't be changed");
    // Nothing is copied while the question is open.
    await expect(page).toHaveURL(/builtin:demo-basic/);
    await dialog.getByRole("button", { name: "Make a copy" }).click();
    await expect(page).not.toHaveURL(/builtin:demo-basic/);
    await expect(page).toHaveURL(/\/workflow\//);
    await expect(
      page.getByText("You're editing “Demo 1 - Text basics Copy”, your own copy."),
    ).toBeVisible();

    // The copy has the node where it was dropped, the demo is unchanged.
    await expect
      .poll(async () => (await node.boundingBox())?.x ?? 0)
      .toBeGreaterThan(before.x + 100);
    await page.goto("./workflow/builtin:demo-basic");
    await expect(node).toBeVisible();
    expect((await node.boundingBox())?.x).toBeCloseTo(before.x, 0);
  });

  test("choosing Just look keeps the demo unchanged and copies nothing", async ({ page }) => {
    await page.goto("./workflow/builtin:demo-basic");
    const node = page.locator(".react-flow__node").nth(1);
    await expect(node).toBeVisible();
    const before = await node.boundingBox();
    if (!before) throw new Error("node is not visible");

    await moveNode(page, node, 160, 80);
    const dialog = page.getByRole("dialog", { name: "Make your own copy to edit" });
    await dialog.getByRole("button", { name: "Just look" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/builtin:demo-basic/);
    // The node goes back to where it was.
    await expect
      .poll(async () => (await node.boundingBox())?.x ?? 0)
      .toBeCloseTo(before.x, 0);

    // No copy was made.
    await page.goto("./");
    await expect(page.getByText(/Demo 1 - Text basics/).first()).toBeVisible();
    await expect(page.getByText(/Demo 1 - Text basics Copy/)).toHaveCount(0);
  });

  test("opening a node's settings in a built-in demo asks nothing; an edit asks, and Just look closes", async ({ page }) => {
    await page.goto("./workflow/builtin:demo-basic");
    const dialog = page.getByRole("dialog", { name: "Make your own copy to edit" });
    // Merge's panel works out its file type by itself when it opens: not an edit.
    for (const id of ["demo-merge", "demo-filter-bee"]) {
      await page.locator(`.react-flow__node[data-id="${id}"]`).dblclick();
      await expect(page.getByRole("button", { name: "Close Panel" })).toBeVisible();
      await page.waitForTimeout(300);
      await expect(dialog).toHaveCount(0);
      await page.getByRole("button", { name: "Close Panel" }).click();
    }
    // A real edit asks; Just look closes the question and it stays closed.
    await page.locator('.react-flow__node[data-id="demo-merge"]').dblclick();
    await page.getByLabel("Separator").fill("--");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Just look" }).click();
    await expect(dialog).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/builtin:demo-basic/);
  });

  test("a connection's × button removes it", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("button", { name: "New Workflow" }).click();
    await page.getByRole("button", { name: "Empty workflow" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    const filter = await addNode(page, "Filter lines");
    const output = await addNode(page, "Display Output");
    await fitView(page);
    await connect(page, filter, output);
    const edges = page.locator(".react-flow__edge");
    await expect(edges).toHaveCount(1);
    await edges.first().hover();
    await page.locator(".edge-delete-button").click();
    await expect(edges).toHaveCount(0);
  });

  test("removing a connection of a built-in demo asks first and keeps it on Just look", async ({
    page,
  }) => {
    await page.goto("./workflow/builtin:demo-basic");
    const edges = page.locator(".react-flow__edge");
    await expect(edges.first()).toBeVisible();
    const count = await edges.count();

    await edges.first().hover();
    await page.locator(".edge-delete-button").click();
    const dialog = page.getByRole("dialog", { name: "Make your own copy to edit" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Just look" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/builtin:demo-basic/);
    await expect(edges).toHaveCount(count);
  });

  test("marks each node's kind like the previews, with the same legend", async ({ page }) => {
    await page.goto("./");
    await expect(page.getByRole("list", { name: "Node kinds" })).toContainText("Inputs");

    await page.goto("./workflow/builtin:demo-basic");
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await expect(page.locator('[data-id="demo-file-input"] [data-kind="input"]')).toHaveCount(1);
    await expect(page.locator('[data-id="demo-output"] [data-kind="output"]')).toHaveText("Output");
    // Demo 1's Merge joins files: a text step, not a channel operator.
    await expect(page.locator('[data-id="demo-merge"] [data-kind="text"]')).toHaveText("Text step");
    // The strip says it in words too.
    await expect(page.locator('[data-id="demo-file-input"] [data-kind="input"]')).toHaveText("Input");
    // The canvas explains them on the Help page, opened from its ? button.
    const [help] = await Promise.all([
      page.context().waitForEvent("page"),
      page.getByRole("link", { name: "Help" }).click(),
    ]);
    await expect(help.getByRole("heading", { name: "Node colors and shapes" })).toBeVisible();
    await expect(help.getByText("nf-core steps")).toBeVisible();
  });

  test("a node can't be connected to itself", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("button", { name: "New Workflow" }).click();
    await page.getByRole("button", { name: "Empty workflow" }).click();
    await expect(page).toHaveURL(/\/workflow\//);
    const filter = await addNode(page, "Filter lines");

    await connect(page, filter, filter);
    await expect(page.getByText("A node can't be connected to itself.")).toBeVisible();
    await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  });
});
