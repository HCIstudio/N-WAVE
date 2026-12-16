// This file contains type definitions for objects coming from the backend API.
// It helps to decouple frontend type definitions from backend source code.

import type { Edge, Node } from "@xyflow/react";
import type { NodeData } from "../components/nodes/BaseNode";
import type { ExecutionSettings } from "./execution";

/** Canvas graph as persisted by the backend (React Flow nodes and edges). */
export type WorkflowNode = Node<NodeData>;
export type WorkflowEdge = Edge;

export interface WorkflowOriginDescriptor {
  type: "database" | "builtin" | "imported";
  sourceFormat: "visual" | "nextflow";
  sourceKey?: string | null;
  readOnly: boolean;
  canDuplicate: boolean;
}

export interface WorkflowDescriptor {
  _id: string;
  name: string;
  description: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  executionSettings?: ExecutionSettings | null;
  rawSource?: string | null;
  importWarnings?: string[];
  isBuiltin?: boolean;
  isReadOnly?: boolean;
  origin?: WorkflowOriginDescriptor;
  /** Set for saved workflows (not for built-in examples). */
  updatedAt?: string;
  /**
   * Raised by every save of a saved workflow. A save sends the one it was
   * based on as `baseRevision`, and is refused (409) when the stored one is
   * newer: the workflow was changed elsewhere meanwhile.
   */
  revision?: number;
}

/** A connection as a workflow's preview draws it: a line between two nodes. */
export type WorkflowPreviewEdge = Pick<WorkflowEdge, "source" | "target">;

/**
 * A workflow as the list gives it (GET /workflows), for its card: without its
 * code and settings, each node with only its place, size and kind, and each
 * pair of connected nodes once. Opening it fetches all of it.
 */
export interface WorkflowListEntry
  extends Omit<WorkflowDescriptor, "edges" | "executionSettings" | "rawSource" | "importWarnings"> {
  edges: WorkflowPreviewEdge[];
}

/** A saved workflow a custom node update moved to a new revision. */
export interface WorkflowRevisionChange {
  id: string;
  from: number;
  to: number;
}
