// What a workflow holds besides its flow (the Project panel, top left of the
// canvas): the parameters it reads, the code that runs outside the flow, and
// the files of its project (lib/, bin/, assets/, …). None of them is a step
// that data passes through, but each changes what the workflow does.
//
// Where each is used is found in the code: `params.x` in a step's settings,
// code and conditions; a bin/ script's name in a process's script; a lib/
// class's name; a file's path. A good guess, not a proof.

import type { Edge, Node } from "@xyflow/react";
import { branchesOf, paramsRead } from "../branches/branches";
import { CODE_PLACEMENTS, placementOf } from "../generators/core/placement";
import { getNodeParameters, type WorkflowParameterType } from "../registry/params";

type AnyNode = Pick<Node, "id" | "type" | "data">;
type AnyEdge = Pick<Edge, "source" | "target" | "sourceHandle">;

export interface ProjectParameter {
  name: string;
  /** Its value, as a Parameters node or the code sets it; none when it is only read (set at run time, or by a config). */
  value?: string;
  /** A Parameters node's type; "code" when the code sets it. */
  type?: WorkflowParameterType | "code";
  /** The node that sets it: a Parameters node, or code. */
  setIn?: string;
  /** The nodes that read it. */
  usedBy: string[];
}

export interface ProjectCode {
  id: string;
  label: string;
  /** Where in the script it runs. */
  where: string;
}

export interface ProjectContents {
  parameters: ProjectParameter[];
  code: ProjectCode[];
  /** The nodes the panel holds instead of the canvas. */
  offCanvas: Set<string>;
}

/** Keys of node data that are for the canvas only, never code. */
const NOT_CODE = new Set(["label", "subtitle", "note", "noteText", "scriptComments", "icon", "groupColor", "group", "branch"]);

/** Each node's code by its data: a drag or a selection changes the node, not its data. */
const codes = new WeakMap<object, string>();

/** The code and settings a node holds, as one text. */
export const codeOf = (node: AnyNode): string => {
  const data = node.data as object;
  const known = codes.get(data);
  if (known !== undefined) return known;
  const texts: string[] = [];
  const walk = (value: unknown, depth: number) => {
    if (depth > 6) return;
    if (typeof value === "string") texts.push(value);
    else if (Array.isArray(value)) for (const item of value) walk(item, depth + 1);
    else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) if (!NOT_CODE.has(key)) walk(item, depth + 1);
    }
  };
  walk(node.data, 0);
  const code = texts.join("\n");
  codes.set(data, code);
  return code;
};

const PARAM_READ = /(?<![\w$])params\.([A-Za-z_]\w*)/g;
const PARAM_SET = /^[ \t]*params\.([A-Za-z_]\w*)[ \t]*=(?!=)[ \t]*(.*)$/gm;

/** The params a code sets: `params.x = …` lines, and `x = …` in a `params { }` block. */
const paramsSetIn = (code: string): Map<string, string> => {
  const known = setCache.get(code);
  if (known) return known;
  const set = new Map<string, string>();
  for (const match of code.matchAll(PARAM_SET)) set.set(match[1], match[2].trim());
  const block = code.match(/(?:^|\n)[ \t]*params[ \t]*\{([\s\S]*?)\n[ \t]*\}/);
  if (block) for (const line of block[1].matchAll(/^[ \t]*([A-Za-z_]\w*)[ \t]*=(?!=)[ \t]*(.*)$/gm)) set.set(line[1], line[2].trim());
  remember(setCache, code, set);
  return set;
};

/** The params a code reads, in order. */
const paramsReadIn = (code: string): string[] => {
  const known = readCache.get(code);
  if (known) return known;
  const read = [...new Set([...code.matchAll(PARAM_READ)].map((match) => match[1]))];
  remember(readCache, code, read);
  return read;
};

// By the code's text (a string can't key a WeakMap): kept for the last codes seen.
const setCache = new Map<string, Map<string, string>>();
const readCache = new Map<string, string[]>();
const remember = <T>(cache: Map<string, T>, code: string, value: T) => {
  if (cache.size > 20000) cache.clear();
  cache.set(code, value);
};

const connected = (edges: AnyEdge[]): Set<string> => new Set(edges.flatMap((edge) => [edge.source, edge.target]));

const hasNoPorts = (data: Record<string, unknown>) =>
  Array.isArray(data.inputs) && data.inputs.length === 0 && Array.isArray(data.outputs) && data.outputs.length === 0;

/**
 * Whether the panel holds this node instead of the canvas: nothing connects
 * it, and it is no step of the flow.
 * - A Parameters node with values only (a reference file is data a step reads: it stays).
 * - Code placed outside the workflow block (top of the script, onComplete, …).
 * - Code in the workflow with no inputs and no outputs, run for its effects (a check, a log line).
 * A node that was just added (a Parameters node without parameters, an
 * operator with its ports) stays where it was put.
 */
export const isOffCanvas = (node: AnyNode, linked: Set<string>): boolean => {
  if (linked.has(node.id)) return false;
  const data = node.data as Record<string, unknown>;
  if (node.type === "parameters") {
    const parameters = getNodeParameters(data);
    return parameters.length > 0 && parameters.every((parameter) => parameter.type !== "file");
  }
  if (node.type !== "channelOperator") return false;
  if (placementOf(data)) return true;
  return !data.group && !data.branch && hasNoPorts(data);
};

/** The parameters, the code outside the flow, and the nodes the panel holds instead of the canvas. */
export const projectContents = (nodes: AnyNode[], edges: AnyEdge[]): ProjectContents => {
  const linked = connected(edges);
  // A Branch draws a line from the Parameters node its condition reads: that is a connection too.
  const branchRead = new Set(
    [...branchesOf(nodes as Array<Node & { data: Record<string, unknown> }>).values()].flatMap((branch) =>
      branch.conditions.flatMap(paramsRead),
    ),
  );
  if (branchRead.size > 0) {
    for (const node of nodes) {
      if (node.type === "parameters" && getNodeParameters(node.data).some((parameter) => branchRead.has(parameter.name))) linked.add(node.id);
    }
  }
  const offCanvas = new Set(nodes.filter((node) => isOffCanvas(node, linked)).map((node) => node.id));
  const byName = new Map<string, ProjectParameter>();
  const parameter = (name: string) => {
    const known = byName.get(name);
    if (known) return known;
    const fresh: ProjectParameter = { name, usedBy: [] };
    byName.set(name, fresh);
    return fresh;
  };
  for (const node of nodes) {
    if (node.type !== "parameters") continue;
    for (const declared of getNodeParameters(node.data)) {
      if (!declared.name) continue;
      Object.assign(parameter(declared.name), { value: declared.value, type: declared.type, setIn: node.id });
    }
    // A reference file's port: the steps connected to it read it.
    for (const edge of edges) {
      if (edge.source !== node.id || !edge.sourceHandle) continue;
      const read = byName.get(edge.sourceHandle);
      if (read && !read.usedBy.includes(edge.target)) read.usedBy.push(edge.target);
    }
  }
  for (const node of nodes) {
    if (node.type === "parameters") continue;
    const code = codeOf(node);
    if (!code.includes("params")) continue;
    const set = paramsSetIn(code);
    for (const [name, value] of set) {
      const entry = parameter(name);
      if (entry.setIn === undefined) Object.assign(entry, { value, type: "code", setIn: node.id });
    }
    for (const name of paramsReadIn(code)) {
      const entry = parameter(name);
      if (entry.setIn === node.id && set.has(name)) continue;
      if (!entry.usedBy.includes(node.id)) entry.usedBy.push(node.id);
    }
  }
  const code = nodes
    .filter((node) => offCanvas.has(node.id) && node.type === "channelOperator")
    .map((node) => {
      const placement = placementOf(node.data as Record<string, unknown>);
      return {
        id: node.id,
        label: placement ? CODE_PLACEMENTS[placement].label : String((node.data as { label?: unknown }).label || "Code"),
        where: placement ? CODE_PLACEMENTS[placement].where : "in the workflow, run for what it does: no data goes in or out",
      };
    });
  return {
    parameters: [...byName.values()].sort((left, right) => left.name.localeCompare(right.name)),
    code,
    offCanvas,
  };
};

/** A file's top folder (`lib/`), or "" for one at the project's top. */
export const folderOf = (path: string): string => (path.includes("/") ? `${path.slice(0, path.indexOf("/"))}/` : "");

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** How code names a project file: a bin/ script by its name, a lib/ class by its own, any file by its path. */
const fileReference = (path: string): RegExp => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const folder = folderOf(path);
  if (folder === "bin/") return new RegExp(`(?<![\\w./-])${escapeRegExp(name)}(?![\\w-])`);
  if (folder === "lib/" && /\.groovy$/.test(name)) return new RegExp(`\\b${escapeRegExp(name.replace(/\.groovy$/, ""))}\\b`);
  if (folder === "templates/") return new RegExp(`['"]${escapeRegExp(name)}['"]|${escapeRegExp(path)}`);
  return new RegExp(`(?<![\\w-])${escapeRegExp(path)}(?![\\w-])`);
};

/** The nodes whose code names each file. */
export const fileUses = (paths: string[], nodes: AnyNode[]): Map<string, string[]> => {
  const codes = nodes.map((node) => ({ id: node.id, code: codeOf(node) }));
  return new Map(paths.map((path) => {
    const pattern = fileReference(path);
    return [path, codes.filter((entry) => pattern.test(entry.code)).map((entry) => entry.id)];
  }));
};
