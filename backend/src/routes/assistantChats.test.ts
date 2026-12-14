import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { chats, workflows } = vi.hoisted(() => ({
  chats: new Map<string, Record<string, unknown>>(),
  workflows: new Set<string>(),
}));

vi.mock("../models/WorkflowModel", () => ({ default: {
  exists: async ({ _id }: { _id: string }) => workflows.has(_id),
  find: ({ _id }: { _id: { $in: string[] } }) => ({ select: () => ({ lean: async () =>
    _id.$in.filter((id) => workflows.has(id)).map((_id) => ({ _id })) }) }),
} }));
vi.mock("../models/AssistantChatModel", () => ({ default: {
  find: () => ({ sort: () => ({ lean: async () => [...chats.values()] }) }),
  create: async (data: Record<string, unknown>) => {
    const chat = { ...data, _id: "111111111111111111111111", createdAt: new Date(), updatedAt: new Date() };
    chats.set(String(chat._id), chat);
    return { ...chat, toObject: () => chat };
  },
  findById: async (id: string) => {
    const chat = chats.get(id);
    return chat ? { ...chat, save: async () => { chats.set(id, chat); }, toObject: () => chat } : null;
  },
  findByIdAndDelete: async (id: string) => {
    const chat = chats.get(id);
    chats.delete(id);
    return chat;
  },
} }));

import { createApp } from "../app";
const app = createApp();
const workflowId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const turn = { question: "What does this do?", intent: "explain", reply: {
  explanation: "It checks reads.", confidence: "high", citations: [], promptVersion: "test",
} };

describe("assistant chat history", () => {
  beforeEach(() => { chats.clear(); workflows.clear(); workflows.add(workflowId); });
  afterEach(() => { delete process.env.NWAVE_OLLAMA_MODEL; vi.unstubAllGlobals(); });

  it("keeps a titled chat linked to its workflow, archives it when the workflow disappears, and deletes it", async () => {
    const created = await request(app).post("/api/assistant/chats")
      .send({ workflowId, title: "Read checks", ...turn }).expect(201);
    expect(created.body).toMatchObject({ title: "Read checks", workflowId, archived: false });

    const chatId = created.body._id;
    await request(app).post(`/api/assistant/chats/${chatId}/messages`)
      .send({ ...turn, question: "And then?" }).expect(200);
    const active = await request(app).get("/api/assistant/chats").expect(200);
    expect(active.body[0]).toMatchObject({ archived: false, messages: [{ question: turn.question }, { question: "And then?" }] });

    workflows.delete(workflowId);
    const archived = await request(app).get("/api/assistant/chats").expect(200);
    expect(archived.body[0].archived).toBe(true);
    await request(app).post(`/api/assistant/chats/${chatId}/messages`).send(turn).expect(409);
    await request(app).delete(`/api/assistant/chats/${chatId}`).expect(204);
    expect((await request(app).get("/api/assistant/chats").expect(200)).body).toEqual([]);
  });

  it("rejects chats for nonexistent workflows and invalid turns", async () => {
    workflows.clear();
    await request(app).post("/api/assistant/chats").send({ workflowId, title: "Read checks", ...turn }).expect(404);
    workflows.add(workflowId);
    await request(app).post("/api/assistant/chats").send({ workflowId, title: "", ...turn }).expect(400);
  });

  it("uses the matching chat for follow-up context and rejects another workflow", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const created = await request(app).post("/api/assistant/chats")
      .send({ workflowId, title: "Read checks", ...turn }).expect(201);
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body.messages[1].content).toContain("It checks reads.");
      return { ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "It filters reads.", confidence: "medium", citations: [],
      }) } }) };
    });
    vi.stubGlobal("fetch", fetcher);
    const requestBody = { workflowId, chatId: created.body._id, intent: "explain",
      question: "What comes next?", consent: { filePreviews: false, onlineDocs: false },
      workflow: { nodes: [], edges: [], availableNodes: [] } };
    await request(app).post("/api/assistant/messages").send(requestBody).expect(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await request(app).post("/api/assistant/messages")
      .send({ ...requestBody, workflowId: "bbbbbbbbbbbbbbbbbbbbbbbb" }).expect(409);
  });
});
