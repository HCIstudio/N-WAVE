// Values from the imported project's config (a parameter's default, a
// profile's parameters) taken into the workflow: runs don't read the
// project's config, so a value they are to use goes into a Parameters node.

import type { Node } from "@xyflow/react";
import type { NodeData } from "../components/nodes/BaseNode";
import { summarizeParameters } from "../components/panels/input/ParametersPanel";
import { getNodeParameters, RESERVED_PARAM_NAMES, type WorkflowParameter } from "../registry/params";
import { type ConfigParameter, plainValue } from "./projectConfig";

export interface RunValue {
  name: string;
  type: WorkflowParameter["type"];
  value: string;
}

/**
 * The values of config parameters a run can take: plain text, numbers and
 * true/false (a `params.x` in them read through `lookup`). Not code, not
 * null, not the names N-WAVE sets itself (outdir, …).
 */
export const runValuesOf = (
  entries: ConfigParameter[],
  lookup: (name: string) => string | undefined,
): { values: RunValue[]; code: string[] } => {
  const values: RunValue[] = [];
  const code: string[] = [];
  for (const entry of entries) {
    if (RESERVED_PARAM_NAMES.has(entry.name)) continue;
    const value = plainValue(entry.value, lookup);
    if (value) values.push({ name: entry.name, type: value.type, value: value.value });
    else if (entry.value.trim() !== "null") code.push(entry.name);
  }
  return { values, code };
};

/**
 * The nodes with the values in a Parameters node: the one that sets them
 * already, else the first, else a new one (`create`). A value replaces the
 * one a Parameters node has for that name.
 */
export const withRunValues = (
  nodes: Node<NodeData>[],
  values: RunValue[],
  create: () => Node<NodeData>,
): { nodes: Node<NodeData>[]; nodeId: string; added: number; changed: number } => {
  const holders = nodes.filter((node) => node.type === "parameters");
  const byName = new Map<string, string>();
  for (const holder of holders) for (const parameter of getNodeParameters(holder.data)) byName.set(parameter.name, holder.id);
  const target = holders[0] ?? create();
  const all = holders.length > 0 ? nodes : [...nodes, target];
  let added = 0;
  let changed = 0;
  const updates = new Map<string, Map<string, RunValue>>();
  for (const value of values) {
    const id = byName.get(value.name) ?? target.id;
    updates.set(id, (updates.get(id) ?? new Map()).set(value.name, value));
  }
  const next = all.map((node) => {
    const update = updates.get(node.id);
    if (!update) return node;
    const before = added + changed;
    const parameters = getNodeParameters(node.data).map((parameter) => {
      const value = update.get(parameter.name);
      if (!value) return parameter;
      update.delete(parameter.name);
      if (parameter.value === value.value && parameter.type === value.type) return parameter;
      changed += 1;
      return { ...parameter, type: value.type, value: value.value };
    });
    for (const value of update.values()) {
      parameters.push({ name: value.name, type: value.type, value: value.value });
      added += 1;
    }
    if (added + changed === before && node !== target) return node;
    return { ...node, data: { ...node.data, parameters, subtitle: summarizeParameters(parameters) } };
  });
  return { nodes: next, nodeId: target.id, added, changed };
};
