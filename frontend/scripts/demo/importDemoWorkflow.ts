// Makes Demo 4 (nf-core/rnaseq imported from GitHub): imports the pipeline's
// release zip in a running N-WAVE, exactly as a user would, and stores what the
// import made as the built-in example, in the browser demo and the backend.
//
//   npx vite-node scripts/demo/importDemoWorkflow.ts -- <zip> [url]
//
// <zip> is the release's source zip from GitHub (for 3.27.0:
// https://github.com/nf-core/rnaseq/archive/refs/tags/3.27.0.zip), [url] a
// running N-WAVE (the demo build works: VITE_DEMO_MODE=true npx vite preview),
// by default http://localhost:4173/. Run it again after a change to the import
// to keep the demo what an import makes now.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const separator = process.argv.indexOf("--");
const args = separator >= 0 ? process.argv.slice(separator + 1) : process.argv.slice(2);
const [zip, url = "http://localhost:4173/"] = args;
if (!zip) {
  console.error("Usage: importDemoWorkflow.ts -- <zip> [url]");
  process.exit(2);
}

// CHROMIUM_PATH: a Chromium other than the one Playwright installed.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(url);
await page.getByRole("button", { name: "Import Workflow" }).click();
await page.getByLabel("Nextflow File, Project Zip, Folder or DAW Model").setInputFiles(zip);
await page.getByLabel("Nextflow Source").waitFor();
await page.getByRole("button", { name: "Import", exact: true }).click();
await page.waitForURL(/\/workflow\//, { timeout: 180_000 });
const id = decodeURIComponent(new URL(page.url()).pathname.split("/").pop() ?? "");
await page.locator(".react-flow__node").first().waitFor({ state: "attached" });

// What the import saved, as the API answers for it.
const imported = await page.evaluate(async (workflowId) => {
  const response = await fetch(`api/workflows/${encodeURIComponent(workflowId)}`).catch(() => null);
  if (response?.ok && response.headers.get("content-type")?.includes("json")) return response.json();
  // The demo build keeps workflows in the browser (src/demo/demoStore.ts).
  return new Promise((done, fail) => {
    const request = indexedDB.open("nwave-demo");
    request.onerror = fail;
    request.onsuccess = () => {
      const read = request.result.transaction("workflows").objectStore("workflows").get(workflowId);
      read.onerror = fail;
      read.onsuccess = () => done(read.result);
    };
  });
}, id);
await browser.close();
if (!imported?.nodes?.length) throw new Error(`The import of ${zip} made no nodes`);

const example = {
  id: "builtin:rnaseq-import",
  name: "Demo 4 - nf-core/rnaseq imported from GitHub",
  description:
    "Understand existing code: the same nf-core/rnaseq 3.27.0 as Demos 2 and 3, imported from its code on GitHub. Every process, module, subworkflow and channel step of the whole pipeline is a node: large, to explore and debug a pipeline you didn't write.",
  sourceKey: "nf-core/rnaseq 3.27.0 (GitHub release zip)",
  resources: { maxCpus: 4, maxMemory: "8.GB" },
  rawSource: imported.rawSource ?? null,
  importWarnings: imported.importWarnings ?? [],
  nodes: imported.nodes,
  edges: imported.edges,
};
const text = `${JSON.stringify(example, null, 1)}\n`;
for (const target of [
  "src/demo/rnaseqImportExample.json",
  "../backend/src/workflows/library/assets/rnaseq_import_example.json",
]) {
  writeFileSync(resolve(target), text);
  process.stdout.write(`${target}: ${example.nodes.length} nodes, ${example.edges.length} edges\n`);
}
