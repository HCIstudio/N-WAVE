import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { list, remove, ask, create, append } = vi.hoisted(() => ({
  list: vi.fn(), remove: vi.fn(), ask: vi.fn(), create: vi.fn(), append: vi.fn(),
}));
vi.mock("../../api/assistant", () => ({
  getAssistantStatus: async () => ({ available: true, model: "local" }),
  listAssistantChats: list,
  deleteAssistantChat: remove,
  askAssistant: ask,
  createAssistantChat: create,
  addAssistantChatTurn: append,
}));
vi.mock("../../activity/activityLog", () => ({ logActivity: vi.fn() }));

import AiCompanionPanel from "./AiCompanionPanel";
const reply = { explanation: "Reads are checked.", confidence: "high", citations: [], promptVersion: "test" };
const active = { _id: "active", workflowId: "flow", title: "Read checks", archived: false,
  messages: [{ _id: "turn", question: "What happens?", intent: "explain", reply }], createdAt: "", updatedAt: "" };
const archived = { ...active, _id: "archived", workflowId: "deleted", title: "Old workflow", archived: true };

describe("AI companion chat history", () => {
  beforeEach(() => {
    list.mockReset().mockResolvedValue([active, archived]);
    remove.mockReset().mockResolvedValue(undefined);
    ask.mockReset().mockResolvedValue(reply);
    create.mockReset().mockResolvedValue(active);
    append.mockReset().mockResolvedValue({ ...active, messages: [
      ...active.messages, { _id: "turn2", question: "Next?", intent: "explain", reply },
    ] });
  });

  it("shows current and archived chats and deletes an archived chat", async () => {
    render(<MemoryRouter><AiCompanionPanel workflowId="flow" nodes={[]} edges={[]} problems={[]}
      disabled={false} onApply={async () => {}} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Open AI companion" }));
    const history = await screen.findByRole("list", { name: "Chat history" });
    expect(within(history).getByText("Read checks")).toBeTruthy();
    expect(within(history).queryByText("Old workflow")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    const archive = await screen.findByRole("list", { name: "Archived chats" });
    expect(within(archive).getByText("Old workflow")).toBeTruthy();
    fireEvent.click(within(archive).getByRole("button", { name: "Old workflow" }));
    expect(await screen.findByText("Reads are checked.")).toBeTruthy();
    fireEvent.click(within(archive).getByRole("button", { name: "Delete chat Old workflow" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("archived"));
    expect(within(archive).queryByText("Old workflow")).toBeNull();
  });

  it("creates a titled chat for the workflow and appends the next answer", async () => {
    list.mockResolvedValue([]);
    render(<MemoryRouter><AiCompanionPanel workflowId="flow" nodes={[]} edges={[]} problems={[]}
      disabled={false} onApply={async () => {}} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Open AI companion" }));
    const prompt = await screen.findByRole("textbox", { name: "Ask about this workflow" });
    fireEvent.change(prompt, { target: { value: "What happens?" } });
    fireEvent.click(screen.getByRole("button", { name: "Explain" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({
      workflowId: "flow", title: "What happens?", question: "What happens?", reply,
    })));
    await screen.findByText("Read checks");
    fireEvent.change(prompt, { target: { value: "Next?" } });
    fireEvent.click(screen.getByRole("button", { name: "Explain" }));
    await waitFor(() => expect(append).toHaveBeenCalledWith("active", expect.objectContaining({ question: "Next?", reply })));
  });
});
