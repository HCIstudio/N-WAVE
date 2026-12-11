import { describe, it, expect, beforeEach } from "vitest";
import { demoStore, DemoStoreError } from "./demoStore";
import { DEMO_WORKFLOW_ID } from "./demoWorkflow";

beforeEach(() => {
  localStorage.clear();
});

describe("demoStore", () => {
  it("always lists the read-only built-ins first, the demo leading", () => {
    const list = demoStore.list();
    // Demo 4 joins them once loaded (loadLargeExamples).
    expect(list.filter((w) => w.isBuiltin).length).toBeGreaterThanOrEqual(3);
    expect(list[0]._id).toBe(DEMO_WORKFLOW_ID);
    expect(list[0].isReadOnly).toBe(true);
  });

  it("creates, reads back, and lists a new workflow", () => {
    const created = demoStore.create({ name: "My Flow" });
    expect(created._id).toBeTruthy();
    expect(created.name).toBe("My Flow");

    const fetched = demoStore.get(created._id);
    expect(fetched?.name).toBe("My Flow");

    const names = demoStore.list().map((w) => w.name);
    expect(names).toContain("My Flow");
  });

  it("updates an existing workflow", () => {
    const created = demoStore.create({ name: "Before" });
    const updated = demoStore.update(created._id, { name: "After" });
    expect(updated.name).toBe("After");
    expect(demoStore.get(created._id)?.name).toBe("After");
  });

  it("refuses a save based on an older revision, like the backend", async () => {
    const created = demoStore.create({ name: "Flow" });
    expect(created.revision).toBe(0);
    expect(demoStore.update(created._id, { name: "B", baseRevision: 0 }).revision).toBe(1);

    let refused: unknown;
    try {
      demoStore.update(created._id, { name: "A", baseRevision: 0 });
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(DemoStoreError);
    expect(refused).toMatchObject({ status: 409, details: { revision: 1 } });
    expect(demoStore.get(created._id)?.name).toBe("B");
    // Through the demo API it reads like an axios error.
    const { default: demoApi } = await import("./demoApi");
    await expect(
      demoApi.put(`/workflows/${created._id}`, { name: "A", baseRevision: 0 }),
    ).rejects.toMatchObject({ response: { status: 409, data: { revision: 1 } } });
  });

  it("deletes a workflow", () => {
    const created = demoStore.create({ name: "Temp" });
    demoStore.remove(created._id);
    expect(demoStore.get(created._id)).toBeNull();
  });

  it("duplicates the built-in demo into an editable copy", () => {
    const copy = demoStore.duplicate(DEMO_WORKFLOW_ID);
    expect(copy.name).toBe("Demo 1 - Text basics Copy");
    expect(copy.isReadOnly).toBe(false);
    expect(copy._id).not.toBe(DEMO_WORKFLOW_ID);
    // the copy keeps the graph
    expect(copy.nodes.length).toBeGreaterThan(0);
  });

  it("refuses to modify or delete the read-only built-in", () => {
    expect(() => demoStore.update(DEMO_WORKFLOW_ID, { name: "x" })).toThrow(
      DemoStoreError
    );
    expect(() => demoStore.remove(DEMO_WORKFLOW_ID)).toThrow(DemoStoreError);
  });

  it("persists workflows across store reads (localStorage-backed)", () => {
    demoStore.create({ name: "Persisted" });
    // A fresh read goes back to localStorage.
    const names = demoStore.list().map((w) => w.name);
    expect(names).toContain("Persisted");
  });

  it("skips malformed stored entries and defaults missing fields", () => {
    localStorage.setItem(
      "nwave.demo.workflows",
      JSON.stringify([null, 7, { name: "No id" }, { _id: "bare", name: "Bare" }]),
    );
    const list = demoStore.list().filter((w) => !w.isBuiltin);
    expect(list.map((w) => w._id)).toEqual(["bare"]);
    expect(list[0]).toMatchObject({
      nodes: [],
      edges: [],
      executionSettings: { mode: expect.any(String) },
    });
    expect(() => demoStore.remove("bare")).not.toThrow();
    expect(demoStore.get("bare")).toBeNull();
  });
});
