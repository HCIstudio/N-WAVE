import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import demoApi from "../demo/demoApi";
import type { WorkflowDescriptor } from "../types/backend";
import { clearBrowserStorage } from "./browserStorage";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

const savedNames = async (): Promise<string[]> =>
  (await demoApi.get<WorkflowDescriptor[]>("/workflows")).data
    .filter((workflow) => !workflow.isBuiltin)
    .map((workflow) => workflow.name);

describe("clearBrowserStorage", () => {
  it("removes N-WAVE's entries and leaves other sites' alone", async () => {
    localStorage.setItem("nwave.course.active", "{}");
    localStorage.setItem("nwave-notifications", "{}");
    localStorage.setItem("executionSettings", "{}");
    localStorage.setItem("panel-size-node-note", "300");
    localStorage.setItem("another-site", "kept");
    sessionStorage.setItem("nwave.session", "x");

    await clearBrowserStorage();

    expect(Object.keys(localStorage)).toEqual(["another-site"]);
    expect(sessionStorage.length).toBe(0);
  });

  it("deletes the demo's workflows, also while the store is open", async () => {
    await demoApi.post("/workflows", { name: "Mine" });
    expect(await savedNames()).toEqual(["Mine"]);

    await clearBrowserStorage();

    expect(await savedNames()).toEqual([]);
  });
});
