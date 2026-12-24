import type { Node } from "@xyflow/react";
import type { NodeData } from "../../components/nodes/BaseNode";
import { getNodeDefinitionForNode } from "../nodeDefinitions";

/**
 * The nf-core modules and subworkflows (install ids such as
 * "nf-core/fastqc") that nodes on the canvas use but that aren't installed:
 * those nodes generate no code until they are.
 */
export const getMissingNfCoreComponents = (nodes: Node<NodeData>[]): string[] =>
  Array.from(
    new Set(
      nodes.flatMap((node) => {
        const id = node.data?.nwaveNfCoreModuleId;
        return typeof id === "string" && !getNodeDefinitionForNode(node)
          ? [id]
          : [];
      }),
    ),
  ).sort();

/**
 * Of the missing components, those the imported project has its own copy of: runs and the export
 * use that copy, so nothing has to be installed.
 */
export const projectOwnComponents = (nodes: Node<NodeData>[], missing: string[]): string[] => {
  const own = new Set(
    nodes.flatMap((node) => (typeof node.data?.nfcoreCopyDir === "string" && typeof node.data.nwaveNfCoreModuleId === "string" ? [node.data.nwaveNfCoreModuleId] : [])),
  );
  return missing.filter((id) => own.has(id));
};
