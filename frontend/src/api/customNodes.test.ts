import { describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../api", () => ({ default: http }));

const { reloadCustomNodes } = await import("./customNodes");

describe("reloadCustomNodes", () => {
  it("gives the custom nodes N-WAVE has", async () => {
    http.get.mockResolvedValueOnce({ data: { schemaVersion: 1, nodes: [] } });
    await expect(reloadCustomNodes()).resolves.toEqual([]);
  });

  it("gives nothing, and no error, when N-WAVE doesn't answer", async () => {
    http.get.mockRejectedValueOnce(new Error("Network Error"));
    await expect(reloadCustomNodes()).resolves.toBeNull();
  });
});
