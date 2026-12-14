import fs from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";
import { z } from "zod";
import { ASSISTANT_PROMPT_VERSION } from "../assistant/prompt";
import { assistantConfig } from "../assistant/config";
import { type OfficialDoc, lookupOfficialDocs } from "../assistant/docs";
import { AssistantUnavailableError, askAssistant, getAssistantStatus } from "../assistant/service";
import { settingOptions, settingValueProblem } from "../assistant/settingRules";
import { getNwaveDataRoot } from "../execution/nfcoreModules";
import { loadCatalog, loadInstalledIndex } from "../nfcore/library";
import { parseBody } from "../validation/validate";
import AssistantChatModel from "../models/AssistantChatModel";
import WorkflowModel from "../models/WorkflowModel";
import { isBuiltinWorkflowId } from "../workflows";

const port = z.object({ name: z.string().max(200), label: z.string().max(200).optional(),
  kind: z.string().max(30).optional(), filePattern: z.string().max(200).optional(), multiple: z.boolean().optional() }).strict();
const setting = z.union([z.string().max(1_600), z.number(), z.boolean(), z.null()]);
const settings = z.record(z.string().max(100), setting).refine((value) => Object.keys(value).length <= 60);
const node = z.object({ id: z.string().max(200), type: z.string().max(100), label: z.string().max(200),
  definitionId: z.string().max(200).optional(), moduleId: z.string().max(200).optional(), description: z.string().max(300).optional(),
  inputs: z.array(port).max(40), outputs: z.array(port).max(40), settings,
  files: z.array(z.object({ name: z.string().max(255), size: z.number().nonnegative(), fileType: z.string().max(80).optional(),
    preview: z.string().max(1_600).optional() }).strict()).max(40).optional() }).strict();
const edge = z.object({ id: z.string().max(200), source: z.string().max(200), target: z.string().max(200),
  sourceHandle: z.string().max(200).nullable().optional(), targetHandle: z.string().max(200).nullable().optional() }).strict();
const availableNode = z.object({ id: z.string().max(200), label: z.string().max(200), description: z.string().max(300),
  type: z.string().max(100), inputs: z.array(port).max(40), outputs: z.array(port).max(40),
  editableSettings: z.array(z.string().max(100)).max(30) }).strict();
const json = z.record(z.string(), z.unknown());
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const stringOr = (value: unknown, fallback: unknown): unknown =>
  typeof value === "string" && value.length > 0 ? value : fallback;
const legacySettings = ["filterText", "filterMode", "filterNegate", "mapOperation", "mapChangeCase",
  "mapReplaceFind", "mapReplaceWith", "mergeOperation", "mergeJoinSeparator", "noteText",
  "pipelineTestProfile", "overrideResources", "cpus", "memory", "timeLimit", "nfcorePublish"];
const legacyPorts = (value: unknown): unknown => Array.isArray(value) ? value.map((item) => {
  const source = record(item);
  if (!source) return item;
  const { name, label, kind, filePattern, multiple } = source;
  return { name, ...(label !== undefined ? { label } : {}), ...(kind !== undefined ? { kind } : {}),
    ...(filePattern !== undefined ? { filePattern } : {}), ...(multiple !== undefined ? { multiple } : {}) };
}) : [];

/** Old open tabs send React Flow nodes. Project only bounded metadata, never file content. */
const normalizeLegacyMessage = (value: unknown): unknown => {
  const body = record(value);
  const workflow = record(body?.workflow);
  if (!body || !workflow || !Array.isArray(workflow.nodes) ||
    !workflow.nodes.some((item) => { const node = record(item); return node && typeof node.label !== "string" && record(node.data); })) return value;
  const nodes = workflow.nodes.map((item) => {
    const node = record(item);
    if (!node) return item;
    const data = record(node.data) ?? {};
    const settings = record(node.settings) ?? Object.fromEntries(legacySettings.flatMap((key) => {
      const setting = data[key];
      return typeof setting === "string" || typeof setting === "number" || typeof setting === "boolean" || setting === null
        ? [[key, setting]] : [];
    }));
    const rawFiles = Array.isArray(node.files) ? node.files : data.files;
    const files = Array.isArray(rawFiles) ? rawFiles.map((file) => {
      const source = record(file) ?? {};
      return { name: stringOr(source.name, source.originalName), size: source.size,
        ...(source.fileType !== undefined ? { fileType: source.fileType } : {}) };
    }) : undefined;
    const inferredDefinition = node.type === "operator" ? data.operatorType
      : node.type === "process" ? data.processType : node.type;
    return { id: node.id, type: node.type, label: stringOr(node.label, stringOr(data.label, stringOr(node.type, node.id))),
      ...(stringOr(node.definitionId, inferredDefinition) !== undefined ? { definitionId: stringOr(node.definitionId, inferredDefinition) } : {}),
      ...(node.description !== undefined ? { description: node.description } : {}),
      ...(stringOr(node.moduleId, data.nwaveNfCoreModuleId) !== undefined ? { moduleId: stringOr(node.moduleId, data.nwaveNfCoreModuleId) } : {}),
      inputs: legacyPorts(node.inputs ?? data.inputs), outputs: legacyPorts(node.outputs ?? data.outputs),
      settings, ...(files ? { files } : {}) };
  });
  const edges = Array.isArray(workflow.edges) ? workflow.edges.map((item) => {
    const edge = record(item);
    return edge ? { id: edge.id, source: edge.source, target: edge.target,
      ...(edge.sourceHandle !== undefined ? { sourceHandle: edge.sourceHandle } : {}),
      ...(edge.targetHandle !== undefined ? { targetHandle: edge.targetHandle } : {}) } : item;
  }) : workflow.edges;
  const availableNodes = Array.isArray(workflow.availableNodes) ? workflow.availableNodes.map((item) => {
    const entry = record(item);
    const defaults = record(entry?.defaults) ?? {};
    return entry ? { id: entry.id, label: stringOr(entry.label, entry.id), description: entry.description ?? "",
      type: stringOr(entry.type, "unknown"),
      inputs: legacyPorts(entry.inputs ?? defaults.inputs), outputs: legacyPorts(entry.outputs ?? defaults.outputs),
      editableSettings: entry.editableSettings ?? [] } : item;
  }) : workflow.availableNodes;
  return { ...body, workflow: { nodes, edges: edges ?? [], availableNodes: availableNodes ?? [],
    ...(workflow.generatedScript !== undefined ? { generatedScript: workflow.generatedScript } : {}),
    ...(Array.isArray(workflow.checkProblems) ? { checkProblems: workflow.checkProblems.map((item) =>
      record(item) ?? { message: String(item) }) } : {}) } };
};
const messageSchema = z.preprocess(normalizeLegacyMessage, z.object({
  intent: z.enum(["explain", "debug", "propose"]), question: z.string().trim().min(1).max(2_000),
  workflowId: z.string().min(1).max(200).optional(),
  chatId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  // Older browser sessions may omit consent. Treat that as no permission;
  // previews and online documentation still require explicit opt-in.
  consent: z.object({ filePreviews: z.boolean(), onlineDocs: z.boolean() }).strict()
    .default({ filePreviews: false, onlineDocs: false }),
  workflow: z.object({ nodes: z.array(node).max(500), edges: z.array(edge).max(1_500),
    availableNodes: z.array(availableNode).max(500), generatedScript: z.string().max(20_000).optional(),
    checkProblems: z.array(json).max(100).optional() }).strict(),
  failure: z.object({ explanation: z.string().max(4_000).optional(), logExcerpt: z.string().max(12_000).optional() }).strict().optional(),
}).strict());
type Message = z.infer<typeof messageSchema>;

const keywords = (text: string): string[] => [...new Set((text.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? [])
  .filter((word) => !["the", "and", "for", "this", "with", "from", "node", "workflow", "change", "suggest"].includes(word)))];
const rank = (query: string, label: string, description: string, extra = ""): number => {
  const phrase = `${label} ${description} ${extra}`.toLowerCase();
  return keywords(query).reduce((score, word) => score + (label.toLowerCase().includes(word) ? 4 : phrase.includes(word) ? 1 : 0), 0);
};

const catalogMatches = (body: Message) => {
  try {
    const catalog = loadCatalog();
    const installed = loadInstalledIndex();
    const query = `${body.question} ${body.workflow.nodes.map((item) => item.label).join(" ")} ${body.workflow.nodes.flatMap((item) => item.files?.map((file) => file.name) ?? []).join(" ")}`;
    return [...catalog.modules, ...(catalog.subworkflows ?? [])]
      .filter((entry) => entry.support !== "unsupported" && entry.installability?.automatic !== false)
      .map((entry) => ({ entry, score: rank(query, entry.label, entry.description, [entry.id, ...entry.keywords].join(" ")) }))
      .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, 10)
      .map(({ entry }) => ({ id: entry.id, citationId: `catalog:${entry.id}`, label: entry.label,
        description: entry.description, installed: Object.keys(installed).includes(entry.id),
        inputs: "inputs" in entry ? entry.inputs : entry.takes.map((take) => take.name),
        outputs: "outputs" in entry ? entry.outputs : entry.emits.map((emit) => emit.name),
        installable: entry.installability?.automatic !== false }));
  } catch { return []; }
};

const installedModuleDocs = (body: Message): OfficialDoc[] => {
  try {
    const installed = loadInstalledIndex();
    return [...new Set(body.workflow.nodes.map((item) => item.moduleId).filter((id): id is string => Boolean(id)))]
      .slice(0, 3).flatMap((id) => {
        const entry = Object.keys(installed).includes(id) ? installed[id] : undefined;
        if (!entry) return [];
        const libraryRoot = fs.realpathSync(path.join(getNwaveDataRoot(), "nf-core"));
        const root = fs.realpathSync(entry.moduleDir);
        const relative = path.relative(libraryRoot, root);
        if (relative.startsWith("..") || path.isAbsolute(relative)) return [];
        const metaPath = fs.realpathSync(path.resolve(root, "meta.yml"));
        if (path.relative(root, metaPath).startsWith("..") || fs.statSync(metaPath).size > 100_000) return [];
        return [{ id: `meta:${id}`, url: "", text: fs.readFileSync(metaPath, "utf8").slice(0, 6_000) }];
      });
  } catch { return []; }
};

/** Values are bounded projections, never the full uploaded files or custom code. */
export const buildAssistantContext = (body: Message, docs: OfficialDoc[] = []) => {
  const byId = new Map(body.workflow.nodes.map((item) => [item.id, item]));
  const describe = (id: string) => {
    const item = byId.get(id);
    return item ? `${item.label} [${item.id}]` : `Unknown [${id}]`;
  };
  const nodes = body.workflow.nodes.map((item) => ({ ...item, citationId: `node:${item.id}`,
    inputHandles: item.inputs.map((port) => port.name), outputHandles: item.outputs.map((port) => port.name),
    files: item.files?.map((file) => ({ ...file, ...(body.consent.filePreviews ? {} : { preview: undefined }) })),
    settings: Object.fromEntries(Object.entries(item.settings).filter(([key]) => body.consent.filePreviews || key !== "samplesheetPreview")),
  }));
  const connections = body.workflow.edges.map((item) => ({ id: item.id, citationId: `edge:${item.id}`,
    source: item.source, from: describe(item.source), fromHandle: item.sourceHandle ?? null,
    target: item.target, to: describe(item.target), toHandle: item.targetHandle ?? null }));
  const available = body.workflow.availableNodes.map((item) => ({ ...item, citationId: `library:${item.id}`,
    inputHandles: item.inputs.map((port) => port.name), outputHandles: item.outputs.map((port) => port.name),
    settingOptions: settingOptions(item.editableSettings),
    ...(item.id === "merge" ? { behavior: "Merge joins all files connected to its in port. Add an edge from each new branch to Merge.in; mergeOperation only supports join." } : {}),
    ...(item.id === "filter" ? { behavior: "A new Filter needs a nonempty filterText and an incoming edge to its in port. Copy a requested literal with its exact case. filterMode defaults to contains." } : {}),
  }))
    .map((item) => ({ item, score: rank(body.question, item.label, item.description) }))
    .sort((a, b) => b.score - a.score).slice(0, 24).map(({ item }) => item);
  const catalog = catalogMatches(body);
  const budget = assistantConfig().maxContextChars;
  const connectionSyntax = "For addEdge, source and target are node ids (or new: refs). sourceHandle is exactly one name from the source node's outputHandles; targetHandle is exactly one name from the target node's inputHandles. Node labels and citation ids are never handles.";
  const full = { graph: { nodes, connections }, connectionSyntax, catalog, availableNodes: available,
    documentation: docs, checkProblems: body.workflow.checkProblems,
    failure: body.failure, generatedScript: body.workflow.generatedScript };
  let encoded = JSON.stringify(full, null, 2);
  if (encoded.length <= budget) return encoded;

  // Keep the graph machine-readable when a large workflow exceeds the model's
  // context window. Report omissions so the model cannot imply it saw all nodes.
  const rankedNodes = [...nodes].sort((a, b) => rank(body.question, b.label, b.description ?? "") - rank(body.question, a.label, a.description ?? ""));
  const compact = {
    graph: { nodes: rankedNodes.map((item) => ({ ...item,
      settings: Object.fromEntries(Object.entries(item.settings).slice(0, 20).map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 200) : value])),
      files: item.files?.slice(0, 8).map((file) => ({ ...file, preview: file.preview?.slice(0, 500) })) })),
      connections: [...connections] },
    connectionSyntax, catalog: catalog.slice(0, 5), availableNodes: available.slice(0, 12),
    documentation: docs.map((doc) => ({ ...doc, text: doc.text.slice(0, 2_000) })),
    checkProblems: body.workflow.checkProblems?.slice(0, 20), failure: body.failure,
    omitted: { nodes: 0, connections: 0, catalog: Math.max(0, catalog.length - 5) },
  };
  const serialize = () => {
    const included = new Set(compact.graph.nodes.map((item) => item.id));
    compact.graph.connections = connections.filter((item) => included.has(item.source) && included.has(item.target));
    compact.omitted.nodes = nodes.length - compact.graph.nodes.length;
    compact.omitted.connections = connections.length - compact.graph.connections.length;
    compact.omitted.catalog = catalog.length - compact.catalog.length;
    return JSON.stringify(compact, null, 2);
  };
  encoded = serialize();
  while (encoded.length > budget && compact.graph.nodes.length > 1) {
    compact.graph.nodes = compact.graph.nodes.slice(0, Math.ceil(compact.graph.nodes.length / 2));
    encoded = serialize();
  }
  while (encoded.length > budget && compact.availableNodes.length > 0) {
    compact.availableNodes = compact.availableNodes.slice(0, Math.floor(compact.availableNodes.length / 2));
    encoded = serialize();
  }
  while (encoded.length > budget && compact.documentation.length > 0) {
    compact.documentation = compact.documentation.slice(0, -1);
    encoded = serialize();
  }
  while (encoded.length > budget && compact.catalog.length > 0) {
    compact.catalog = compact.catalog.slice(0, -1);
    encoded = serialize();
  }
  return encoded.length <= budget ? encoded : JSON.stringify({ graph: { nodes: [], connections: [] },
    omitted: { nodes: nodes.length, connections: connections.length }, note: "Workflow context exceeded the configured limit." });
};

const proposalProblems = (body: Message, result: Awaited<ReturnType<typeof askAssistant>>): string[] => {
  if (!result.proposal) return [];
  const nodes = new Set(body.workflow.nodes.map((item) => item.id));
  const edges = new Set(body.workflow.edges.map((item) => item.id));
  const available = new Map(body.workflow.availableNodes.map((item) => [item.id, item]));
  const catalog = new Map(catalogMatches(body).map((item) => [item.id, item]));
  const refs = new Set<string>();
  const newDefinitions = new Map(result.proposal.operations.filter((item) => item.type === "addNode")
    .map((item) => [item.ref, item.definitionId]));
  const installations = new Set<string>();
  const problems: string[] = [];
  const portNames = (id: string, side: "inputs" | "outputs"): string[] => {
    const existing = body.workflow.nodes.find((item) => item.id === id);
    if (existing) return existing[side].map((port) => port.name);
    const definitionId = newDefinitions.get(id);
    if (!definitionId) return [];
    const definition = available.get(definitionId);
    if (definition) return definition[side].map((port) => port.name);
    return catalog.get(definitionId)?.[side] ?? [];
  };
  const checkHandle = (id: string, side: "inputs" | "outputs", requested: string | null | undefined) => {
    const names = portNames(id, side);
    if (requested === undefined || requested === null) {
      if (names.length !== 1) problems.push(`${id} needs an explicit ${side === "outputs" ? "sourceHandle" : "targetHandle"}; valid ${side} are: ${names.join(", ") || "none"}.`);
    } else if (!names.includes(requested)) {
      problems.push(`${id} has no ${side === "outputs" ? "output" : "input"} port named ${JSON.stringify(requested)}. Valid ${side} are: ${names.join(", ") || "none"}.`);
    }
  };
  const checkSettings = (settings: Record<string, string | number | boolean | null> | undefined,
    definition: z.infer<typeof availableNode> | undefined) => {
    for (const [key, value] of Object.entries(settings ?? {})) {
      if (!definition?.editableSettings.includes(key)) problems.push(`The proposed ${key} setting is not editable for ${definition?.label ?? "this node"}.`);
      else {
        const detail = settingValueProblem(key, value);
        if (detail) problems.push(`The proposed setting is invalid for ${definition.label}: ${detail}.`);
      }
    }
  };
  for (const operation of result.proposal.operations) if (operation.type === "addNode") refs.add(operation.ref);
  for (const operation of result.proposal.operations) {
    if (operation.type === "installNfCore") {
      if (!catalog.has(operation.id)) problems.push(`Unknown or unavailable nf-core component: ${operation.id}.`);
      installations.add(operation.id);
    } else if (operation.type === "addNode") {
      if (nodes.has(operation.ref) || result.proposal.operations.filter((item) => item.type === "addNode" && item.ref === operation.ref).length > 1) problems.push("A new node reference is reused.");
      const definition = available.get(operation.definitionId);
      const catalogEntry = catalog.get(operation.definitionId);
      if (!definition && (!catalogEntry || (!catalogEntry.installed && !installations.has(operation.definitionId)))) {
        problems.push(`The node ${operation.definitionId} is not available or scheduled for installation.`);
      }
      checkSettings(operation.settings, definition);
      if (operation.definitionId === "filter" && (typeof operation.settings?.filterText !== "string" || !operation.settings.filterText.trim())) {
        problems.push("A new Filter needs a nonempty filterText setting for the requested condition.");
      }
      if (operation.definitionId === "filter" && !result.proposal.operations.some((edge) => edge.type === "addEdge" && edge.target === operation.ref)) {
        problems.push("A new Filter needs an incoming connection to its in port.");
      }
    } else if (operation.type === "updateNode") {
      const target = body.workflow.nodes.find((item) => item.id === operation.nodeId);
      if (!target) problems.push("A proposal refers to an unknown node.");
      checkSettings(operation.settings, available.get(target?.definitionId ?? ""));
    } else if (operation.type === "removeEdge") {
      if (!edges.has(operation.edgeId)) problems.push("A proposal refers to an unknown connection.");
    } else if (operation.type === "addEdge") {
      if ((!nodes.has(operation.source) && !refs.has(operation.source)) || (!nodes.has(operation.target) && !refs.has(operation.target))) {
        problems.push("A proposal connects an unknown node.");
      } else {
        checkHandle(operation.source, "outputs", operation.sourceHandle);
        checkHandle(operation.target, "inputs", operation.targetHandle);
      }
    }
  }
  for (const operation of result.proposal.operations) {
    if (operation.type !== "updateNode" || body.workflow.nodes.find((node) => node.id === operation.nodeId)?.definitionId !== "merge" || refs.size === 0) continue;
    const removed = new Set(result.proposal.operations.filter((edge) => edge.type === "removeEdge").map((edge) => edge.edgeId));
    const links = [...body.workflow.edges.filter((edge) => !removed.has(edge.id)),
      ...result.proposal.operations.filter((edge) => edge.type === "addEdge")];
    const reachesMerge = (ref: string) => {
      const visited = new Set<string>();
      const pending = [ref];
      while (pending.length) {
        const current = pending.pop();
        if (!current || visited.has(current)) continue;
        if (current === operation.nodeId) return true;
        visited.add(current);
        pending.push(...links.filter((edge) => edge.source === current).map((edge) => edge.target));
      }
      return false;
    };
    if (![...refs].some(reachesMerge)) {
      problems.push("The new branch is not connected to Merge.in; changing Merge settings cannot connect it.");
    }
  }
  return problems;
};

/** Include an installation step in the reviewable proposal when the catalog says it is needed. */
export const withRequiredInstallations = (result: Awaited<ReturnType<typeof askAssistant>>,
  matches: ReturnType<typeof catalogMatches>) => {
  if (!result.proposal) return result;
  const catalog = new Map(matches.map((entry) => [entry.id, entry]));
  const existing = new Set(result.proposal.operations.filter((item) => item.type === "installNfCore").map((item) => item.id));
  const installs = [...new Set(result.proposal.operations.filter((item) => item.type === "addNode")
    .map((item) => item.definitionId))].filter((id) => catalog.has(id) && !catalog.get(id)?.installed && !existing.has(id))
    .map((id) => ({ type: "installNfCore" as const, id }));
  return installs.length ? { ...result, proposal: { ...result.proposal,
    operations: [...installs, ...result.proposal.operations] } } : result;
};

export const assistantStatus = async (_req: Request, res: Response): Promise<void> => { res.json(await getAssistantStatus()); };
export const assistantMessage = async (req: Request, res: Response): Promise<void> => {
  const body = parseBody(messageSchema, req, res); if (!body) return;
  try {
    const chat = body.chatId ? await AssistantChatModel.findById(body.chatId) : null;
    if (body.chatId && !chat) { res.status(404).json({ message: "Chat not found" }); return; }
    if (chat && chat.workflowId !== body.workflowId) { res.status(409).json({ message: "Chat belongs to another workflow" }); return; }
    if (chat && !isBuiltinWorkflowId(chat.workflowId) && !await WorkflowModel.exists({ _id: chat.workflowId })) {
      res.status(409).json({ message: "This chat is archived" }); return;
    }
    const history = chat?.messages.slice(-5).map((turn) => ({ question: turn.question,
      answer: typeof turn.reply.explanation === "string" ? turn.reply.explanation : "" })) ?? [];
    const relevantIds = catalogMatches(body).slice(0, 2).map((item) => item.id);
    const localDocs = installedModuleDocs(body);
    const onlineDocs = body.consent.onlineDocs ? await lookupOfficialDocs(body.question, relevantIds) : [];
    const docs = [...localDocs, ...onlineDocs];
    const context = buildAssistantContext(body, docs);
    const matches = catalogMatches(body);
    let result = withRequiredInstallations(await askAssistant(body.intent, body.question, context, history), matches);
    let problems = proposalProblems(body, result);
    if (body.intent === "propose" && problems.length > 0) {
      result = withRequiredInstallations(await askAssistant(body.intent,
        `${body.question}\nPrevious proposed operation rejected: ${problems[0]} Correct the operation using exact node ids and port names from inputHandles/outputHandles. Never put a node label or citation in a handle. If no checked change is possible, explain why.`, context, history), matches);
      problems = proposalProblems(body, result);
    }
    if (problems.length > 0) { res.status(422).json({ message: `The proposed change was rejected: ${problems[0]}` }); return; }
    const contextIds = new Set(["workflow", ...body.workflow.nodes.map((item) => `node:${item.id}`),
      ...body.workflow.edges.map((item) => `edge:${item.id}`),
      ...body.workflow.availableNodes.map((item) => `library:${item.id}`),
      ...catalogMatches(body).map((item) => item.citationId), ...docs.map((doc) => doc.id)]);
    res.json({ ...result, citations: result.citations.filter((citation) => contextIds.has(citation.id)),
      sources: onlineDocs.map(({ id, url }) => ({ id, url })), promptVersion: ASSISTANT_PROMPT_VERSION });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "The assistant response could not be read.";
    res.status(error instanceof AssistantUnavailableError ? 503 : 422).json({ message });
  }
};
