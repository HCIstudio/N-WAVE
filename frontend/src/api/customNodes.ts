import api from "../api";
import {
  registerCustomNodes,
  syncCustomNodes,
  unregisterCustomNode,
  type StoredCustomNode,
} from "../registry/customNodes";
import type { WorkflowRevisionChange } from "../types/backend";
import { getResponseStatus } from "../utils/errors";
import { announceWorkflowRevisions } from "./workflowRevisions";

const LEGACY_STORAGE_KEY = "nwave.customNodes.v1";

interface CustomNodeRegistryResponse {
  schemaVersion: number;
  nodes: StoredCustomNode[];
}

export const refreshCustomNodes = async (): Promise<StoredCustomNode[]> => {
  const response = await api.get<CustomNodeRegistryResponse>("/custom-nodes");
  const nodes = Array.isArray(response.data.nodes) ? response.data.nodes : [];
  syncCustomNodes(nodes);
  return nodes;
};

/**
 * refreshCustomNodes for a menu that only shows them: when N-WAVE doesn't
 * answer, the registry keeps what it has, and there is no unhandled error.
 */
export const reloadCustomNodes = (): Promise<StoredCustomNode[] | null> =>
  refreshCustomNodes().catch(() => null);

export const persistCustomNode = async (
  node: StoredCustomNode
): Promise<StoredCustomNode> => {
  const response = await api.post<{
    node: StoredCustomNode;
    workflows?: WorkflowRevisionChange[];
  }>("/custom-nodes", { node });
  registerCustomNodes([response.data.node]);
  announceWorkflowRevisions(response.data.workflows);
  return response.data.node;
};

export const deleteCustomNode = async (nodeId: string): Promise<void> => {
  try {
    const response = await api.delete<{ workflows?: WorkflowRevisionChange[] }>(
      `/custom-nodes/${encodeURIComponent(nodeId)}`
    );
    announceWorkflowRevisions(response.data?.workflows);
  } catch (error: unknown) {
    if (getResponseStatus(error) !== 404) {
      throw error;
    }
  }
  unregisterCustomNode(nodeId);
};

export const migrateLegacyCustomNodes = async (): Promise<number> => {
  if (typeof window === "undefined") return 0;

  const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
  if (!raw) return 0;

  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.length === 0) return 0;

  for (const node of parsed) {
    await persistCustomNode(node);
  }

  window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  return parsed.length;
};
