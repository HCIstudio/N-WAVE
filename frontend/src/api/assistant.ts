import type { Edge } from "@xyflow/react";
import api from "../api";

export type AssistantIntent = "explain" | "debug" | "propose";
export type AssistantOperation =
  | { type: "updateNode"; nodeId: string; label?: string; settings?: Record<string, string | number | boolean | null> }
  | { type: "addNode"; ref: string; definitionId: string; label?: string; settings?: Record<string, string | number | boolean | null> }
  | { type: "installNfCore"; id: string }
  | { type: "addEdge"; source: string; sourceHandle?: string | null; target: string; targetHandle?: string | null }
  | { type: "removeEdge"; edgeId: string };
export interface AssistantResponse {
  explanation: string;
  confidence: "low" | "medium" | "high";
  citations: { id: string; note: string }[];
  rationale?: string;
  proposal?: { summary: string; operations: AssistantOperation[] };
  promptVersion: string;
  sources?: { id: string; url: string }[];
}
export interface AssistantStatus { available: boolean; reason?: string; model?: string; promptVersion?: string }
export interface AssistantChat {
  _id: string;
  workflowId: string;
  title: string;
  archived: boolean;
  messages: { _id: string; question: string; intent: AssistantIntent; reply: AssistantResponse }[];
  createdAt: string;
  updatedAt: string;
}
export const listAssistantChats = async (): Promise<AssistantChat[]> =>
  (await api.get<AssistantChat[]>("/assistant/chats")).data;
export const createAssistantChat = async (body: { workflowId: string; title: string; question: string; intent: AssistantIntent; reply: AssistantResponse }): Promise<AssistantChat> =>
  (await api.post<AssistantChat>("/assistant/chats", body)).data;
export const addAssistantChatTurn = async (id: string, body: { question: string; intent: AssistantIntent; reply: AssistantResponse }): Promise<AssistantChat> =>
  (await api.post<AssistantChat>(`/assistant/chats/${id}/messages`, body)).data;
export const deleteAssistantChat = async (id: string): Promise<void> => { await api.delete(`/assistant/chats/${id}`); };

export interface AssistantPort { name: string; label?: string; kind?: string; filePattern?: string; multiple?: boolean }
export interface AssistantFile { name: string; size: number; fileType?: string; preview?: string }
export interface AssistantNode {
  id: string; type: string; label: string; definitionId?: string; moduleId?: string; description?: string;
  inputs: AssistantPort[]; outputs: AssistantPort[];
  settings: Record<string, string | number | boolean | null>; files?: AssistantFile[];
}
export interface AssistantAvailableNode {
  id: string; label: string; description: string; type: string;
  inputs: AssistantPort[]; outputs: AssistantPort[]; editableSettings: string[];
}
export interface AssistantWorkflow {
  nodes: AssistantNode[]; edges: Edge[]; availableNodes: AssistantAvailableNode[];
  generatedScript?: string; checkProblems?: unknown[];
}

export const getAssistantStatus = async (): Promise<AssistantStatus> =>
  (await api.get<AssistantStatus>("/assistant/status")).data;
export const askAssistant = async (body: {
  intent: AssistantIntent; question: string;
  workflowId?: string;
  chatId?: string;
  workflow: AssistantWorkflow;
  consent: { filePreviews: boolean; onlineDocs: boolean };
  failure?: { explanation?: string; logExcerpt?: string };
}): Promise<AssistantResponse> => (await api.post<AssistantResponse>("/assistant/messages", body)).data;
