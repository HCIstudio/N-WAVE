import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { expect, test, exportAs } from "./fixtures";

interface ExampleNode {
  id: string;
  type: string;
  data: { label: string };
}
const example = JSON.parse(
  await readFile(
    new URL("../src/demo/rnaseqStarSalmonExample.json", import.meta.url),
    "utf8"
  )
) as { components: string[]; nodes: ExampleNode[]; edges: unknown[] };

const fixture = (name: string) =>
  readFile(new URL(`../src/test/fixtures/${name}`, import.meta.url), "utf8");

test.describe("RNA-seq (STAR + Salmon) example", () => {
  test("opens, installs its nf-core nodes, shows every node's code and exports", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    // Installing fetches main.nf files from nf-core/modules on GitHub: serve
    // the subworkflows (their includes are read) and stand-ins for modules.
    const subworkflows: Record<string, string> = {
      bam_sort_stats_samtools: await fixture(
        "nfcore-bam_sort_stats_samtools.main.nf"
      ),
      bam_stats_samtools: await fixture("nfcore-bam_stats_samtools.main.nf"),
    };
    await page.route("https://raw.githubusercontent.com/nf-core/modules/**", (route) => {
      const url = route.request().url();
      const subworkflow = url.match(/subworkflows\/nf-core\/([a-z_]+)\/main\.nf$/)?.[1];
      const module = url.match(/modules\/nf-core\/(.+)\/[^/]+$/)?.[1] ?? "module";
      route.fulfill({
        contentType: "text/plain",
        body:
          (subworkflow && subworkflows[subworkflow]) ||
          `process ${module.toUpperCase().replace(/\//g, "_")} {\n}\n`,
      });
    });

    await page.goto("./");
    await page.getByRole("link", { name: /Demo 3 - nf-core\/rnaseq rebuilt/ }).click();
    await expect(page).toHaveURL(/builtin:rnaseq-star-salmon/);
    await expect(page.locator(".react-flow__node")).toHaveCount(
      example.nodes.length
    );
    await expect(page.locator(".react-flow__edge")).toHaveCount(
      example.edges.length
    );

    // Its nf-core modules aren't installed in a fresh browser yet: the workflow
    // check says so, and nothing covers the canvas.
    await expect(page.getByRole("region", { name: "Missing nf-core components" })).toHaveCount(0);
    const check = page.getByRole("button", {
      name: new RegExp(`^Workflow check: .*${example.components.length} nf-core components to install`),
    });
    await expect(check).toBeVisible();

    // Opening one of their steps asks to install them, in a dialog that closes.
    const step = example.nodes.find((node) => typeof (node.data as { nwaveNfCoreModuleId?: unknown }).nwaveNfCoreModuleId === "string");
    if (!step) throw new Error("the example has no nf-core step");
    await page.locator(`[data-id="${step.id}"]`).dblclick();
    const dialog = page.getByRole("dialog", { name: "Install nf-core components?" });
    await expect(dialog).toContainText(`uses ${(step.data as { nwaveNfCoreModuleId: string }).nwaveNfCoreModuleId}, which isn't installed`);
    await dialog.getByRole("button", { name: "Not now" }).click();
    await expect(dialog).toHaveCount(0);
    // The step's panel opened behind it, its tabs clickable.
    await page.getByRole("tab", { name: "Code" }).click();
    await page.getByRole("tab", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Close Panel" }).click();

    // Installed from the check.
    await check.click();
    const notice = page.getByRole("region", { name: "Missing nf-core components" });
    await expect(notice).toContainText(`uses ${example.components.length} nf-core components`);
    await expect(notice.getByText("Show which")).toBeVisible();
    await notice.getByRole("button", { name: "Install them" }).click();
    await expect(notice).toHaveCount(0, { timeout: 60_000 });
    await page.keyboard.press("Escape");

    // Every step shows the code it adds.
    for (const node of example.nodes.filter((candidate) => candidate.type !== "note")) {
      await page.locator(`[data-id="${node.id}"]`).dblclick();
      await page.getByRole("tab", { name: "Code" }).click();
      if (node.type === "samplesheet" || node.type === "parameters") {
        // Inputs become channels at the top of the script, not a process.
        await expect(
          page.getByText("This node doesn't generate a process.")
        ).toBeVisible();
      } else {
        await expect(
          page.getByLabel("Workflow code", { exact: true }),
          `${node.data.label} shows its workflow code`
        ).not.toBeEmpty();
      }
      await page.getByRole("button", { name: "Close Panel" }).first().click();
    }
    // Inspecting doesn't turn the example into an editable copy.
    await expect(page).toHaveURL(/builtin:rnaseq-star-salmon/);

    const downloadPromise = page.waitForEvent("download");
    await exportAs(page, "Download project");
    const download = await downloadPromise;
    const files = Object.fromEntries(
      Object.entries(
        unzipSync(new Uint8Array(await readFile(await download.path())))
      ).map(([name, data]) => [name.replace(/^[^/]+\//, ""), strFromU8(data)])
    );
    for (const path of [
      "main.nf",
      "nextflow.config",
      "README.md",
      "inputs/samplesheet.csv",
      "modules/nf-core/star/align/main.nf",
      "modules/nf-core/salmon/quant/main.nf",
      "modules/nf-core/custom/gtffilter/main.nf",
      "modules/nf-core/multiqc/main.nf",
      "modules/nf-core/samtools/stats/main.nf",
      "subworkflows/nf-core/bam_sort_stats_samtools/main.nf",
      "subworkflows/nf-core/bam_stats_samtools/main.nf",
    ]) {
      expect(Object.keys(files), path).toContain(path);
    }
    expect(files["main.nf"]).toContain("include { STAR_ALIGN as STAR_ALIGNMENT }");
    expect(files["main.nf"]).toContain("ch_collect_qc_reports = FASTQC_RAW_READS.out.zip.mix(");
    expect(files["nextflow.config"]).toContain(
      "--quantTranscriptomeSAMoutput BanSingleEnd"
    );
    expect(files["nextflow.config"]).toContain(
      'path: { "${params.outdir}/multiqc" }'
    );
  });
});
