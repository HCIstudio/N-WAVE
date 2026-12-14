import type { Edge, Node } from "@xyflow/react";
import type { AssistantAvailableNode, AssistantNode, AssistantPort, AssistantWorkflow } from "../api/assistant";
import type { NodeData, PortData } from "../components/nodes/BaseNode";
import { getNodeDefinitionForNode, nodeDefinitions, type NodeDefinition } from "../registry/nodeDefinitions";
import { getNodeParameters } from "../registry/params";

type Setting = string | number | boolean | null;

const FIELDS: Record<string, readonly string[]> = {
  filter: ["filterText", "filterMode", "filterNegate"],
  map: ["mapOperation", "mapChangeCase", "mapReplaceFind", "mapReplaceWith"],
  merge: ["mergeOperation", "mergeJoinSeparator"],
  note: ["noteText"],
  pipeline: ["pipelineTestProfile"],
};
const NFCORE_FIELDS = ["overrideResources", "cpus", "memory", "timeLimit", "nfcorePublish"] as const;

export const editableSettings = (definition: NodeDefinition | undefined): string[] => {
  if (!definition) return [];
  if (definition.defaults?.nwaveExecutionBackend === "nf-core") {
    return definition.defaults.nwaveNfCoreSupportsResources === false ? ["nfcorePublish"] : [...NFCORE_FIELDS];
  }
  return [...(FIELDS[definition.id] ?? [])];
};

export const validAssistantSetting = (key: string, value: unknown, definition: NodeDefinition | undefined): value is Setting => {
  if (!editableSettings(definition).includes(key)) return false;
  if (value === null) return true;
  if (typeof value === "string") {
    if (value.length > 500) return false;
    if (key === "filterMode") return ["contains", "startsWith", "endsWith", "matches"].includes(value);
    if (key === "mapOperation") return ["changeCase", "replaceText"].includes(value);
    if (key === "mapChangeCase") return ["toUpperCase", "toLowerCase"].includes(value);
    if (key === "mergeOperation") return value === "join";
    if (key === "memory") return /^\d+(?:\.\d+)?\s*\.?\s*[KMGT]?B$/i.test(value);
    if (key === "timeLimit") return /^\d+(?:\.\d+)?\s*\.?\s*[smhd]$/i.test(value);
    return true;
  }
  if (typeof value === "boolean") return ["filterNegate", "pipelineTestProfile", "overrideResources", "nfcorePublish"].includes(key);
  if (typeof value === "number") return key === "cpus" && Number.isInteger(value) && value >= 1 && value <= 256;
  return false;
};

/** Graph fields relevant to a proposal, independent of asynchronously loaded registry definitions. */
export const proposalGraphKey = (nodes: Node<NodeData>[], edges: Edge[]): string => JSON.stringify({
  nodes: nodes.map(({ id, type, data }) => ({
    id, type, label: data.label, operatorType: data.operatorType, processType: data.processType,
    moduleId: data.nwaveNfCoreModuleId,
    inputs: data.inputs?.map(({ name }) => name), outputs: data.outputs?.map(({ name }) => name),
    files: data.files?.map(({ name, originalName }) => name ?? originalName),
    samplesheet: data.samplesheet,
    settings: Object.fromEntries([...new Set([...Object.values(FIELDS).flat(), ...NFCORE_FIELDS])]
      .filter((key) => data[key] !== undefined).map((key) => [key, data[key]])),
    nfcoreValues: data.nfcoreValues, pipelineValues: data.pipelineValues,
  })),
  edges: edges.map(({ id, source, target, sourceHandle, targetHandle }) =>
    ({ id, source, target, sourceHandle, targetHandle })),
});

const ports = (items: PortData[] | undefined): AssistantPort[] =>
  (Array.isArray(items) ? items : []).filter((item) => item && typeof item.name === "string" && item.name.length > 0 && item.name.length <= 200)
    .slice(0, 40).map(({ name, label, kind, filePattern, multiple }) => ({
      name, ...(typeof label === "string" ? { label: label.slice(0, 200) } : {}),
      ...(typeof kind === "string" ? { kind: kind.slice(0, 30) } : {}),
      ...(typeof filePattern === "string" ? { filePattern: filePattern.slice(0, 200) } : {}),
      ...(typeof multiple === "boolean" ? { multiple } : {}),
    }));

const settingsOf = (data: NodeData, definition: NodeDefinition | undefined): Record<string, Setting> =>
  Object.fromEntries(editableSettings(definition).flatMap((key) => {
    const value = data[key];
    return validAssistantSetting(key, value, definition) ? [[key, value]] : [];
  }));

const TEXT_FILE = /\.(?:txt|csv|tsv|json|yaml|yml|xml|md|fa|fasta|fna|fq|fastq|gtf|gff3?|bed|vcf|nf)$/i;
const MAX_FILE_PREVIEW = 1600;
const MAX_PREVIEW_FILES = 6;

export const projectAssistantWorkflow = (
  nodes: Node<NodeData>[], edges: Edge[],
  options: { filePreviews: boolean; generatedScript?: string; checkProblems?: unknown[] },
): AssistantWorkflow => {
  let previews = 0;
  const summaries: AssistantNode[] = nodes.map((node) => {
    const definition = getNodeDefinitionForNode(node);
    const files = node.type === "fileInput" && Array.isArray(node.data.files)
      ? node.data.files.slice(0, 40).map((file) => {
        const preview = options.filePreviews && previews < MAX_PREVIEW_FILES &&
          !file.encoding && TEXT_FILE.test(file.name) && typeof file.content === "string"
          ? file.content.slice(0, MAX_FILE_PREVIEW) : undefined;
        if (preview !== undefined) previews++;
        return { name: String(file.name ?? file.originalName ?? "unnamed"), size: Number(file.size) || 0,
          ...(file.fileType ? { fileType: String(file.fileType) } : {}), ...(preview !== undefined ? { preview } : {}) };
      }) : undefined;
    const settings = settingsOf(node.data, definition);
    for (const [prefix, values] of [["nfcoreValue", node.data.nfcoreValues], ["pipelineValue", node.data.pipelineValues]] as const) {
      if (!values || typeof values !== "object" || Array.isArray(values)) continue;
      for (const [name, value] of Object.entries(values).slice(0, 20)) {
        if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
          settings[`${prefix}:${name.slice(0, 60)}`] = typeof value === "string" ? value.slice(0, 200) : value;
        }
      }
    }
    if (node.type === "parameters") {
      for (const parameter of getNodeParameters(node.data).slice(0, 30)) {
        settings[`parameter:${parameter.name}`] = `${parameter.type}: ${parameter.value}`.slice(0, 200);
      }
    }
    if (node.type === "samplesheet" && typeof node.data.samplesheet === "string") {
      const lines = node.data.samplesheet.split(/\r?\n/);
      settings.samplesheetColumns = (lines[0] ?? "").slice(0, 300);
      settings.samplesheetRows = Math.max(0, lines.filter((line) => line.trim()).length - 1);
      if (options.filePreviews && previews < MAX_PREVIEW_FILES) {
        settings.samplesheetPreview = node.data.samplesheet.slice(0, MAX_FILE_PREVIEW);
        previews++;
      }
    }
    return {
      id: node.id, type: node.type ?? "unknown", label: String(node.data.label || definition?.label || node.type || node.id),
      ...(definition ? { definitionId: definition.id, description: definition.description.slice(0, 300) } : {}),
      ...(typeof node.data.nwaveNfCoreModuleId === "string" ? { moduleId: node.data.nwaveNfCoreModuleId } : {}),
      inputs: ports(node.data.inputs ?? definition?.inputs), outputs: ports(node.data.outputs ?? definition?.outputs),
      settings, ...(files ? { files } : {}),
    };
  });
  const availableNodes: AssistantAvailableNode[] = nodeDefinitions.filter((definition) => !definition.hiddenFromPalette)
    .slice(0, 500).map((definition) => ({
      id: definition.id, label: definition.label, description: definition.description.slice(0, 300),
      type: definition.type, inputs: ports(definition.inputs ?? definition.defaults?.inputs),
      outputs: definition.id === "fileInput" ? [{ name: "ch_files_out" }] : ports(definition.outputs ?? definition.defaults?.outputs),
      editableSettings: editableSettings(definition),
    }));
  return { nodes: summaries, edges: edges.map(({ id, source, target, sourceHandle, targetHandle }) => ({
    id, source, target, sourceHandle, targetHandle,
  })), availableNodes, generatedScript: options.generatedScript?.slice(0, 20_000),
  checkProblems: options.checkProblems?.slice(0, 100) };
};
