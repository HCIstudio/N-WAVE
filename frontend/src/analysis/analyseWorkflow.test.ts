import type { Node } from "@xyflow/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NodeData } from "../components/nodes/BaseNode";
import { generateNextflowScript } from "../generators/core/generateNextflowScript";
import type { ImportedSource } from "../project/preservedSource";
import type { BioflowResult } from "./bioflow";

const post = vi.hoisted(() => vi.fn());
vi.mock("../api", () => ({ default: { post }, isDemoMode: false }));

import { analyseWorkflow } from "./analysis";

const nodes = [
  {
    id: "n-a",
    type: "channelOperator",
    position: { x: 0, y: 0 },
    data: { label: "numbers", channelOperatorCode: "ch_numbers = channel.of(1, 2)" },
  } as unknown as Node<NodeData>,
];
const MAIN = "include { A } from './modules/local/a'\n\nworkflow {\n    A(channel.of(1, 2))\n}\n";
const importedSource = {
  version: 1,
  main: "main.nf",
  files: { "main.nf": MAIN, "modules/local/a.nf": "process A {}\n", "nextflow.config": "" },
  groups: {},
  canvas: { nodes, edges: [] },
} as unknown as ImportedSource;

const bioflow = (overrides: Partial<BioflowResult> = {}) => ({ steps: [{ id: "A" }], error: null, notes: [], ...overrides }) as unknown as BioflowResult;
const answer = (result: BioflowResult) => ({ data: { lint: { status: "unavailable", reason: "off" }, bioflow: { status: "done", result } } });
const unread = bioflow({ steps: [], error: { code: "ewlsif", message: "An error in the code.", file: "main.nf" } });

describe("analyseWorkflow", () => {
  beforeEach(() => post.mockReset());

  it("sends the script generated from the canvas", async () => {
    post.mockResolvedValue(answer(bioflow()));
    await analyseWorkflow(nodes, [], "wf", "id1");
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[1]).toEqual({
      nextflowScript: generateNextflowScript(nodes, [], "wf", "results"),
      workflowId: "id1",
      catalogComponents: [],
    });
  });

  it("sends an imported project as written, like its runs", async () => {
    post.mockResolvedValue(answer(bioflow()));
    await analyseWorkflow(nodes, [], "wf", "id1", importedSource);
    expect(post).toHaveBeenCalledTimes(1);
    const body = post.mock.calls[0]?.[1];
    expect(body.nextflowScript).toContain("include { A } from './modules/local/a'");
    expect(body.files).toEqual({ "modules/local/a.nf": "process A {}\n" });
  });

  it("reads the generated script when the project's own code can't be read, and says so", async () => {
    post.mockResolvedValueOnce(answer(unread)).mockResolvedValueOnce({ data: { result: bioflow() } });
    const analysis = await analyseWorkflow(nodes, [], "wf", "id1", importedSource);
    expect(post.mock.calls[1]?.[0]).toBe("/analysis/bioflow");
    expect(analysis.bioflow).toMatchObject({ status: "done", result: { steps: [{ id: "A" }], error: null, notes: [expect.stringContaining("from the canvas")] } });
  });

  it("keeps the error when neither can be read", async () => {
    post.mockResolvedValueOnce(answer(unread)).mockRejectedValueOnce(new Error("no"));
    const analysis = await analyseWorkflow(nodes, [], "wf", "id1", importedSource);
    expect(analysis.bioflow).toEqual({ status: "done", result: unread });
  });
});
