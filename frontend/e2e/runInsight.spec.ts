import { expect, test } from "./fixtures";

// Runs of the examples recorded on an installation (src/demo/recordedRuns):
// the demo can't run workflows, but shows what came of a real run.
test.describe("a recorded run in the demo", () => {
  test("History shows Demo 1's recorded run, with the bytes each step read and wrote", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("link", { name: /Demo 1 - Text basics/ }).click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();

    await page.getByRole("region", { name: "Runs" }).getByRole("button", { name: "Expand run panel" }).click();
    const panel = page.getByRole("region", { name: "Run panel" });
    await panel.getByRole("tab", { name: "History" }).click();
    await panel.getByRole("list", { name: "Earlier runs" }).getByRole("button").first().click();
    await panel.getByText("Time, memory and bytes per step").click();

    // From the recorded trace: MERGE read 64673 bytes (rchar) and wrote 3276 (wchar).
    const table = panel.getByRole("table", { name: "Steps by time" });
    await expect(table.getByRole("columnheader", { name: "Read" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Wrote" })).toBeVisible();
    const merge = table.getByRole("row").filter({ hasText: "Merge" });
    await expect(merge).toContainText("63.2 KB");
    await expect(merge).toContainText("3.2 KB4.0 KB to disk");
  });

  test("Show on canvas puts the run on the nodes: their Results start with the trace's line", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("link", { name: /Demo 1 - Text basics/ }).click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();

    await page.getByRole("region", { name: "Runs" }).getByRole("button", { name: "Expand run panel" }).click();
    const panel = page.getByRole("region", { name: "Run panel" });
    await panel.getByRole("tab", { name: "History" }).click();
    await panel.getByRole("list", { name: "Earlier runs" }).getByRole("button").first().click();
    await panel.getByRole("button", { name: "Show on canvas" }).click();

    // The Performance tab shows the run, the run's total in its first line.
    await expect(panel.getByRole("tab", { name: "Performance" })).toHaveAttribute("aria-selected", "true");
    await expect(panel.getByTestId("run-performance-summary")).toContainText("5 tasks · read 435.5 KB, wrote 12.4 KB");

    await panel.getByRole("button", { name: "Minimize run panel" }).click();
    // From the recorded trace: MAP read 63377 bytes and wrote 1922.
    await page.locator('.react-flow__node[data-id="demo-map-uppercase"]').dblclick();
    await page.getByRole("tab", { name: "Results" }).click();
    await expect(page.getByTestId("node-trace-line")).toHaveText("1 task, < 1 s, read 61.9 KB, wrote 1.9 KB");
    // The demo keeps the run's numbers, not its files.
    await expect(page.getByText(/keeps its numbers, not its files/)).toBeVisible();
  });

  test("Demo 3's recorded run: STAR alignment read and wrote the most", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("link", { name: /Demo 3 - nf-core\/rnaseq rebuilt from nodes/ }).click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();

    await page.getByRole("region", { name: "Runs" }).getByRole("button", { name: "Expand run panel" }).click();
    const panel = page.getByRole("region", { name: "Run panel" });
    await panel.getByRole("tab", { name: "History" }).click();
    await panel.getByRole("list", { name: "Earlier runs" }).getByRole("button").first().click();
    await panel.getByRole("button", { name: "Show on canvas" }).click();

    // From the recorded trace, the four STAR_ALIGNMENT tasks together.
    const table = panel.getByRole("table", { name: "Steps by time" });
    const star = table.getByRole("row").nth(1);
    await expect(star).toContainText("STAR alignment");
    await expect(star).toContainText("223.5 MB14.5 MB from disk");
    await expect(star).toContainText("205.3 MB38.3 MB to disk");
  });

  test("the I/O monitor's record of Demo 1: what it recorded, and how much of it is linked to steps", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("link", { name: /Demo 1 - Text basics/ }).click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await page.getByRole("region", { name: "Runs" }).getByRole("button", { name: "Expand run panel" }).click();
    const panel = page.getByRole("region", { name: "Run panel" });
    await panel.getByRole("tab", { name: "History" }).click();
    await panel.getByRole("list", { name: "Earlier runs" }).getByRole("button").first().click();
    await panel.getByRole("button", { name: "Show on canvas" }).click();

    // From the recording: monitor.json and the accesses linked to the run's 5 tasks.
    const note = panel.getByTestId("run-monitor-note");
    await expect(note).toContainText("The I/O monitor recorded 2263 file accesses and 1385 process starts");
    await expect(panel.getByTestId("run-monitor-linked")).toHaveText(
      "216 of 2263 recorded accesses are linked to steps; not linked: 1137 by processes outside the steps' containers (Nextflow, Docker), 543 by processes started before the monitor, 367 to files whose opening the monitor didn't record.",
    );
    // It also says that it missed some: the run's checks for lost events.
    await expect(note.getByTestId("run-monitor-work-folders")).toHaveText(
      "Of the 46 files in the steps' work folders, the monitor saw no open of 17: their accesses were lost, and the views of this run lack them. Each step's Results say how many of its files.",
    );
    await expect(note.getByRole("alert").filter({ hasText: "For 6 of the 26 files the run wrote" })).toBeVisible();
    // A beta feature: what is under test, and where to report.
    await expect(note.getByRole("note")).toContainText("Under test: on Docker Desktop and WSL 2 the monitor sees the whole machine");
    await expect(note.getByRole("link", { name: "Report how it works on yours" })).toHaveAttribute("href", /beta_feedback\.yml/);
  });

  test("a step's files from the I/O monitor, followed from the step that wrote one to the step that read it", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("link", { name: /Demo 3 - nf-core\/rnaseq rebuilt from nodes/ }).click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await page.getByRole("region", { name: "Runs" }).getByRole("button", { name: "Expand run panel" }).click();
    const panel = page.getByRole("region", { name: "Run panel" });
    await panel.getByRole("tab", { name: "History" }).click();
    await panel.getByRole("list", { name: "Earlier runs" }).getByRole("button").first().click();
    await panel.getByRole("button", { name: "Show on canvas" }).click();
    await panel.getByRole("button", { name: "Minimize run panel" }).click();

    await page.locator('.react-flow__node[data-id="star_align"]').dblclick();
    // Demo 3's nf-core modules aren't installed: opening a step asks, and the question closes.
    await page.getByRole("dialog", { name: "Install nf-core components?" }).getByRole("button", { name: "Not now" }).click();
    await page.getByRole("tab", { name: "Results" }).click();
    const view = page.getByRole("region", { name: "File accesses of this step" });
    await view.getByRole("combobox").selectOption({ label: "STAR_ALIGNMENT (WT_REP1)" });
    // From the recording: STAR read the trimmed reads TRIM_GALORE (WT_REP1) wrote.
    const row = view.getByRole("table", { name: "Files of STAR_ALIGNMENT (WT_REP1)" }).getByRole("row").filter({ hasText: "WT_REP1_2_val_2.fq.gz" });
    await expect(row).toContainText("3.2 MB");
    await row.getByRole("button", { name: "Follow" }).click();
    const chart = view.getByRole("figure", { name: "Reads and writes of WT_REP1_2_val_2.fq.gz over time" });
    await expect(chart).toContainText("TRIM_GALORE (WT_REP1)");
    await expect(chart).toContainText("STAR_ALIGNMENT (WT_REP1)");
    await expect(view).toContainText("arXiv:2408.00411");
  });

  test("Demo 1's steps: the files the I/O monitor saw them read and write", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("link", { name: /Demo 1 - Text basics/ }).click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await page.getByRole("region", { name: "Runs" }).getByRole("button", { name: "Expand run panel" }).click();
    const panel = page.getByRole("region", { name: "Run panel" });
    await panel.getByRole("tab", { name: "History" }).click();
    await panel.getByRole("list", { name: "Earlier runs" }).getByRole("button").first().click();
    await panel.getByRole("button", { name: "Show on canvas" }).click();
    await panel.getByRole("button", { name: "Minimize run panel" }).click();
    await page.locator('.react-flow__node[data-id="demo-map-uppercase"]').dblclick();
    await page.getByRole("tab", { name: "Results" }).click();
    const files = page.getByRole("table", { name: "Files of MAP (1)" });
    await expect(files.getByRole("row").filter({ hasText: "bee_movie_filtered_mapped.txt" })).toBeVisible();
    // Next to the views: in beta, and how many of the step's files the monitor missed.
    const view = page.getByRole("region", { name: "File accesses of this step" });
    await expect(view.getByRole("note")).toContainText("Under test:");
    await expect(view.getByTestId("io-view-work-folders")).toHaveText(
      "The monitor saw 7 of the 9 files in this step's work folder; it missed 2 (.command.begin, .command.err), so these views lack their accesses.",
    );
  });

  test("what limited Demo 3's run: predicted next to measured, each step's limits, and the chain on the canvas", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("link", { name: /Demo 3 - nf-core\/rnaseq rebuilt from nodes/ }).click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await page.getByRole("region", { name: "Runs" }).getByRole("button", { name: "Expand run panel" }).click();
    const panel = page.getByRole("region", { name: "Run panel" });
    await panel.getByRole("tab", { name: "History" }).click();
    await panel.getByRole("list", { name: "Earlier runs" }).getByRole("button").first().click();
    await panel.getByRole("button", { name: "Show on canvas" }).click();

    const limited = panel.getByRole("region", { name: "What limited this run" });
    await expect(limited.getByTestId("bottleneck-prediction")).toContainText("Predicted 3 min 30 s, measured 3 min 39 s (4 % less)");
    await expect(limited.getByRole("list", { name: "What limited each step" })).toContainText(
      "STAR alignment: limited by waiting for STAR index",
    );
    await expect(limited.getByTestId("bottleneck-chain")).toContainText("STAR index → STAR alignment");
    await limited.getByRole("button", { name: "Show the chain on the canvas" }).click();
    await expect(page.locator('.react-flow__node[data-id="star_align"]')).toHaveClass(/critical-chain/);
    await expect(page.locator('.react-flow__node[data-id="fastqc_raw"]')).not.toHaveClass(/critical-chain/);
    await limited.getByRole("button", { name: "Hide the chain on the canvas" }).click();
    await expect(page.locator('.react-flow__node[data-id="star_align"]')).not.toHaveClass(/critical-chain/);
  });

  test("what if: Demo 3's model predicts other resources as they change, also in Execution Settings", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("link", { name: /Demo 3 - nf-core\/rnaseq rebuilt from nodes/ }).click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await page.getByRole("region", { name: "Runs" }).getByRole("button", { name: "Expand run panel" }).click();
    const panel = page.getByRole("region", { name: "Run panel" });
    await panel.getByRole("tab", { name: "History" }).click();
    await panel.getByRole("list", { name: "Earlier runs" }).getByRole("button").first().click();
    await panel.getByRole("button", { name: "Show on canvas" }).click();

    const whatIf = panel.getByRole("region", { name: "What if" });
    const result = whatIf.getByTestId("what-if-result");
    await expect(result).toContainText("Predicted 3 min 30 s");
    await whatIf.getByRole("slider", { name: /Maximum CPU Cores/ }).fill("2");
    await expect(result).toContainText("% slower than the 3 min 30 s predicted");
    await whatIf.getByRole("slider", { name: /Maximum CPU Cores/ }).fill("16");
    await expect(result).toContainText("Less certain");

    // Execution Settings: the workflow's limits (4 CPUs, shared by its steps), predicted from the run on the canvas.
    await panel.getByRole("button", { name: "Minimize run panel" }).click();
    await page.getByRole("button", { name: "Execution Settings" }).click();
    await expect(page.getByTestId("settings-prediction")).toContainText("predicts 3 min 30 s (it took 3 min 39 s with Maximum CPU Cores at 4)");
  });
});
