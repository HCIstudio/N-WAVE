import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demoApi, { STORAGE_FULL_MESSAGE } from "./demoApi";
import { demoStore } from "./demoStore";
import type { WorkflowDescriptor } from "../types/backend";

const LEGACY_KEY = "nwave.demo.workflows";

const deleteDb = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase("nwave-demo");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });

const saved = async (): Promise<WorkflowDescriptor[]> =>
  (await demoApi.get<WorkflowDescriptor[]>("/workflows")).data.filter(
    (workflow) => !workflow.isBuiltin,
  );

beforeEach(async () => {
  localStorage.clear();
  await deleteDb();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("demoStore with IndexedDB", () => {
  it("keeps workflows in IndexedDB, not localStorage", async () => {
    const { data: created } = await demoApi.post<WorkflowDescriptor>("/workflows", {
      name: "Big import",
      rawSource: "x".repeat(6_000_000),
    });
    await demoApi.put(`/workflows/${created._id}`, { name: "Renamed" });

    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    const workflows = await saved();
    expect(workflows.map((workflow) => workflow.name)).toEqual(["Renamed"]);
    expect(workflows[0].rawSource).toHaveLength(6_000_000);

    await demoApi.delete(`/workflows/${created._id}`);
    expect(await saved()).toEqual([]);
  });

  it("moves workflows stored by older versions over, in their order", async () => {
    localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify([
        { _id: "b", name: "First", createdAt: "2020-01-01T00:00:00.000Z" },
        { _id: "a", name: "Second", createdAt: "2020-01-02T00:00:00.000Z" },
        { name: "malformed" },
      ]),
    );

    expect((await saved()).map((workflow) => workflow.name)).toEqual([
      "First",
      "Second",
    ]);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    expect((await saved()).map((workflow) => workflow._id)).toEqual(["b", "a"]);
  });

  it("refuses the second of two saves from the same revision", async () => {
    const { data: created } = await demoApi.post<WorkflowDescriptor>("/workflows", {
      name: "Shared",
    });
    const results = await Promise.allSettled([
      demoApi.put(`/workflows/${created._id}`, { name: "Tab A", baseRevision: 0 }),
      demoApi.put(`/workflows/${created._id}`, { name: "Tab B", baseRevision: 0 }),
    ]);

    expect(results[0].status).toBe("fulfilled");
    expect(results[1].status).toBe("rejected");
    expect(
      (results[1] as PromiseRejectedResult).reason.response.status,
    ).toBe(409);
    expect((await saved())[0].name).toBe("Tab A");
  });

  it("keeps nothing of a save the full storage refused, and says so", async () => {
    await demoApi.post("/workflows", { name: "Kept" });
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });

    const error = await demoApi
      .post("/workflows", { name: "Too big" })
      .catch((reason: unknown) => reason);

    expect(error).toMatchObject({
      response: { status: 507, data: { message: STORAGE_FULL_MESSAGE } },
    });
    vi.restoreAllMocks();
    expect((await saved()).map((workflow) => workflow.name)).toEqual(["Kept"]);
  });

  it("serves the same workflows through the store inside a transaction", async () => {
    await demoApi.post("/workflows", { name: "Inside" });
    const names = await demoStore.transaction(() =>
      demoStore.list().map((workflow) => workflow.name),
    );
    expect(names).toContain("Inside");
  });
});
