import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app";

describe("createApp", () => {
  it("refuses other sites with 403 and says how to allow one", async () => {
    const res = await request(createApp()).get("/api/health").set("Origin", "http://other.example");
    expect(res.status).toBe(403);
    expect(res.body.error).toContain("CORS_ORIGIN");
  });

  it("answers an unknown API route with JSON", async () => {
    const res = await request(createApp()).get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("No such API route");
  });
});
