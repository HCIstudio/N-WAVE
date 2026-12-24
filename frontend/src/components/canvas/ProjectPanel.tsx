// The Project panel, under the canvas's bar at the top left: what the
// workflow holds besides its flow. Its parameters and the code that runs
// outside the flow ("In the code"), and the files of its project ("Files").
// No data passes through them, but each changes what the workflow does, and
// each goes into its export and its runs. Folded, it is one line.

import { ChevronDown, ChevronRight, Code, FileText, Folder, FolderTree, SlidersHorizontal, Trash2, Upload } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  listProjectFiles,
  type ProjectFileEntry,
  readProjectFile,
  removeProjectFile,
  saveProjectFiles,
} from "../../api/projectFiles";
import { MAX_SUPPORT_FILE_BYTES } from "../../workflows/import/readProject";
import { type ConfigParameter, configParameters, type SchemaParameter, schemaParameters } from "../../project/projectConfig";
import { fileUses, folderOf, type ProjectContents, type ProjectParameter } from "../../project/projectContents";
import ProjectConfiguration from "./ProjectConfiguration";
import { type RunValue, runValuesOf } from "../../project/runValues";
import type { ExecutionSettings } from "../../types/execution";
import type { NodeData } from "../nodes/BaseNode";
import type { Node } from "@xyflow/react";

/** What the user looks at in the panel: its users light up on the canvas. */
export type ProjectFocus = { kind: "parameter" | "code" | "file"; key: string; users: string[] } | null;

interface ProjectPanelProps {
  workflowId: string | undefined;
  nodes: Node<NodeData>[];
  contents: ProjectContents;
  /** Each node's name, for the lists of where something is used. */
  labels: Record<string, string>;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** Outlined for a moment: a node has just moved here from the canvas. */
  flash?: boolean;
  focus: ProjectFocus;
  onFocus: (focus: ProjectFocus) => void;
  /** Opens a node's settings (a Parameters node, a code node). */
  onOpenNode: (id: string) => void;
  /** Shows a node on the canvas. */
  onShowNode: (id: string) => void;
  /** Files can be added and removed (not in a read-only example, not during a run). */
  editable: boolean;
  /** The files changed (added or removed). */
  onFilesChanged?: () => void;
  /** The nextflow.config N-WAVE writes for the workflow now (what runs and the export use). */
  workflowConfig: () => Promise<string>;
  /** Whether runs use the imported nextflow.config itself (with N-WAVE's changes after it). */
  checkOwnConfig?: () => Promise<boolean>;
  /** What runs carry over from the project's config (the workflow's settings). */
  carried?: ExecutionSettings["project"];
  /** Puts values into a Parameters node, for runs; a message on what it did, or null when it can't. */
  onUseInRuns?: (values: RunValue[], from: string) => string | null;
}

const CHIP =
  "inline-flex max-w-full items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-xs transition-colors";
const chipClass = (pressed: boolean) =>
  `${CHIP} ${pressed ? "border-nextflow-green bg-nextflow-green/15 text-text" : "border-panel-border text-text hover:border-nextflow-green"}`;
const SMALL_BUTTON = "rounded-sm border border-panel-border px-1.5 py-0.5 text-xs hover:bg-accent disabled:opacity-50";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const sizeOf = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** A text file's content, or null for one that isn't text. */
const asText = (bytes: Uint8Array): string | null => {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text.includes("\u0000") ? null : text;
  } catch {
    return null;
  }
};

const PREVIEW_BYTES = 200 * 1024;

/** Where something is used: each node, shown on the canvas or opened when the panel holds it. */
const UsedBy: React.FC<{
  users: string[];
  labels: Record<string, string>;
  offCanvas: Set<string>;
  onShowNode: (id: string) => void;
  onOpenNode: (id: string) => void;
  none: string;
}> = ({ users, labels, offCanvas, onShowNode, onOpenNode, none }) =>
  users.length === 0 ? (
    <p className="text-xs text-text-light">{none}</p>
  ) : (
    <ul aria-label="Used by" className="flex flex-wrap items-center gap-1">
      <li className="text-xs text-text-light">Used by</li>
      {users.map((id) => (
        <li key={id}>
          <button
            type="button"
            className={SMALL_BUTTON}
            title={offCanvas.has(id) ? "Open its code (it is here, in the panel)" : "Show it on the canvas"}
            onClick={() => (offCanvas.has(id) ? onOpenNode(id) : onShowNode(id))}
          >
            {labels[id] ?? id}
          </button>
        </li>
      ))}
    </ul>
  );

const ParameterChip: React.FC<{ parameter: ProjectParameter; pressed: boolean; onClick: () => void }> = ({
  parameter,
  pressed,
  onClick,
}) => (
  <button
    type="button"
    aria-pressed={pressed}
    aria-label={`Parameter ${parameter.name}`}
    onClick={onClick}
    className={chipClass(pressed)}
    title={parameter.value === undefined ? "Read by the workflow; no value is set here (given when it runs)" : undefined}
  >
    <span className="font-mono">{parameter.name}</span>
    {parameter.value !== undefined && <span className="truncate font-mono text-text-light">= {parameter.value || "''"}</span>}
  </button>
);

const ProjectPanel: React.FC<ProjectPanelProps> = ({
  workflowId,
  nodes,
  contents,
  labels,
  expanded,
  onExpandedChange,
  flash,
  focus,
  onFocus,
  onOpenNode,
  onShowNode,
  editable,
  onFilesChanged,
  workflowConfig,
  checkOwnConfig,
  carried,
  onUseInRuns,
}) => {
  const [files, setFiles] = useState<ProjectFileEntry[]>([]);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => new Set());
  const [preview, setPreview] = useState<{ path: string; text: string | null; cut: boolean } | null>(null);
  const [addTo, setAddTo] = useState("assets/");
  const picker = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => {
    if (!workflowId) return;
    try {
      setFiles(await listProjectFiles(workflowId));
      setFilesError(null);
    } catch {
      setFilesError("The project's files couldn't be read.");
    }
  }, [workflowId]);
  useEffect(() => {
    setFiles([]);
    setPreview(null);
    void reload();
  }, [reload]);

  const readText = useCallback(
    async (path: string): Promise<string | null> => (workflowId ? asText(await readProjectFile(workflowId, path)) : null),
    [workflowId],
  );
  // The imported project's parameters with their defaults (nextflow.config) and descriptions (nextflow_schema.json).
  const [configParams, setConfigParams] = useState<Map<string, ConfigParameter>>(() => new Map());
  const [schema, setSchema] = useState<Map<string, SchemaParameter>>(() => new Map());
  const hasConfig = files.some((file) => file.path === "nextflow.config");
  const hasSchema = files.some((file) => file.path === "nextflow_schema.json");
  useEffect(() => {
    let cancelled = false;
    setConfigParams(new Map());
    if (hasConfig) {
      void readText("nextflow.config")
        .then((text) => {
          if (!cancelled && text) setConfigParams(new Map(configParameters(text, "nextflow.config").map((entry) => [entry.name, entry])));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [hasConfig, readText]);
  useEffect(() => {
    let cancelled = false;
    setSchema(new Map());
    if (hasSchema) {
      void readText("nextflow_schema.json")
        .then((text) => {
          if (!cancelled && text) setSchema(schemaParameters(text));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [hasSchema, readText]);
  // Whether runs use the imported nextflow.config itself; found out when the panel is opened.
  const [ownConfig, setOwnConfig] = useState(false);
  useEffect(() => {
    let cancelled = false;
    if (!hasConfig) setOwnConfig(false);
    else if (expanded) {
      void checkOwnConfig?.()
        .then((own) => {
          if (!cancelled) setOwnConfig(own);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [hasConfig, expanded, checkOwnConfig]);
  // Config files are under Configuration; the rest under Files.
  const configPaths = useMemo(() => files.filter((file) => file.path.endsWith(".config")).map((file) => file.path), [files]);
  const otherFiles = useMemo(() => files.filter((file) => !file.path.endsWith(".config")), [files]);

  // Where a file is used: worked out when it is looked at (a pipeline has hundreds).
  const usesOf = (path: string) => fileUses([path], nodes).get(path) ?? [];
  const focusedFileUses = useMemo(
    () => (focus?.kind === "file" ? (fileUses([focus.key], nodes).get(focus.key) ?? []) : []),
    [focus, nodes],
  );
  const folders = useMemo(() => {
    const byFolder = new Map<string, ProjectFileEntry[]>();
    for (const file of otherFiles) {
      const folder = folderOf(file.path);
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), file]);
    }
    return [...byFolder].sort(([left], [right]) => (left === "" ? 1 : right === "" ? -1 : left.localeCompare(right)));
  }, [otherFiles]);

  const { code, offCanvas } = contents;
  // A parameter the workflow reads gets its default from the imported config when nothing else sets it.
  const parameters = useMemo(
    () => contents.parameters.map((entry) => (entry.value === undefined && configParams.has(entry.name) ? { ...entry, value: configParams.get(entry.name)?.value } : entry)),
    [contents.parameters, configParams],
  );
  // The imported config's other parameters: no step here reads them.
  const configOnly = useMemo((): ProjectParameter[] => {
    const known = new Set(contents.parameters.map((entry) => entry.name));
    return [...configParams.values()].filter((entry) => !known.has(entry.name)).map((entry) => ({ name: entry.name, value: entry.value, usedBy: [] }));
  }, [contents.parameters, configParams]);
  const parameterCount = parameters.length + configOnly.length;
  const empty = parameterCount === 0 && code.length === 0 && files.length === 0;
  const summary = empty
    ? "nothing beside the flow"
    : [
        parameterCount > 0 && plural(parameterCount, "parameter"),
        code.length > 0 && `${code.length} code`,
        configPaths.length > 0 && plural(configPaths.length, "config file"),
        otherFiles.length > 0 && plural(otherFiles.length, "file"),
      ]
        .filter(Boolean)
        .join(" · ");

  const toggleFocus = (next: NonNullable<ProjectFocus>) =>
    onFocus(focus && focus.kind === next.kind && focus.key === next.key ? null : next);
  const focusedParameter =
    focus?.kind === "parameter" ? [...parameters, ...configOnly].find((entry) => entry.name === focus.key) : undefined;
  const focusedDefault = focusedParameter ? configParams.get(focusedParameter.name) : undefined;
  // In a Parameters node, the config's values can be changed (and are used, where runs don't read that config).
  const [usedMessage, setUsedMessage] = useState<string | null>(null);
  const configLookup = useCallback((name: string) => configParams.get(name)?.value, [configParams]);
  const focusedRunValue = useMemo(
    () => (focusedDefault ? runValuesOf([focusedDefault], configLookup) : null),
    [focusedDefault, configLookup],
  );
  // The parameters the workflow reads that nothing in it sets, with a value in the config.
  const unsetValues = useMemo(
    () =>
      runValuesOf(
        contents.parameters.flatMap((entry) => (entry.setIn === undefined && configParams.has(entry.name) ? [configParams.get(entry.name) as ConfigParameter] : [])),
        configLookup,
      ).values,
    [contents.parameters, configParams, configLookup],
  );
  const takeIntoRuns = (values: RunValue[], from: string) => {
    const message = onUseInRuns?.(values, from);
    if (message) setUsedMessage(message);
  };
  const focusedSchema = focusedParameter ? schema.get(focusedParameter.name) : undefined;
  const focusedCode = focus?.kind === "code" ? code.find((entry) => entry.id === focus.key) : undefined;

  const openPreview = async (path: string) => {
    if (!workflowId) return;
    if (preview?.path === path) {
      setPreview(null);
      return;
    }
    try {
      const bytes = await readProjectFile(workflowId, path);
      const cut = bytes.byteLength > PREVIEW_BYTES;
      setPreview({ path, text: asText(cut ? bytes.slice(0, PREVIEW_BYTES) : bytes), cut });
    } catch {
      setFilesError(`${path} couldn't be read.`);
    }
  };

  const remove = async (path: string) => {
    if (!workflowId || !window.confirm(`Remove ${path} from the workflow's project? Its export and its runs won't have it any more.`)) return;
    setBusy(true);
    try {
      await removeProjectFile(workflowId, path);
      if (preview?.path === path) setPreview(null);
      if (focus?.kind === "file" && focus.key === path) onFocus(null);
      await reload();
      onFilesChanged?.();
    } catch {
      setFilesError(`${path} couldn't be removed.`);
    } finally {
      setBusy(false);
    }
  };

  const add = async (chosen: FileList | null) => {
    if (!workflowId || !chosen || chosen.length === 0) return;
    const folder = addTo.trim().replace(/^\/+/, "").replace(/\/*$/, "");
    const tooLarge = [...chosen].filter((file) => file.size > MAX_SUPPORT_FILE_BYTES);
    if (tooLarge.length > 0) {
      setFilesError(`${tooLarge.map((file) => file.name).join(", ")}: larger than ${MAX_SUPPORT_FILE_BYTES / 1024 / 1024} MB.`);
      return;
    }
    setBusy(true);
    try {
      const contents: Record<string, Uint8Array> = {};
      for (const file of chosen) {
        contents[folder ? `${folder}/${file.name}` : file.name] = new Uint8Array(await file.arrayBuffer());
      }
      await saveProjectFiles(workflowId, contents);
      if (folder) setOpenFolders((current) => new Set([...current, `${folder.split("/")[0]}/`]));
      await reload();
      onFilesChanged?.();
    } catch {
      setFilesError("The files couldn't be added.");
    } finally {
      setBusy(false);
      if (picker.current) picker.current.value = "";
    }
  };

  return (
    <section
      aria-label="Project"
      data-canvas-overlay
      data-project-panel
      className={`pointer-events-auto w-[23rem] max-w-full rounded-md border bg-panel-background text-sm text-text shadow-sm ${flash ? "find-flash border-nextflow-green" : "border-panel-border"}`}
    >
      <h2 className="m-0 text-sm font-normal">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="project-panel-body"
          onClick={() => onExpandedChange(!expanded)}
          className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left hover:bg-accent"
          title={expanded ? "Fold the Project panel to one line" : "Open the Project panel: what the workflow holds besides its flow"}
        >
          <FolderTree className="h-4 w-4 shrink-0 text-nextflow-green" aria-hidden />
          <span className="font-semibold">Project</span>
          <span className="min-w-0 truncate text-xs text-text-light">· {summary}</span>
          {expanded ? (
            <ChevronDown className="ml-auto h-4 w-4 shrink-0" aria-hidden />
          ) : (
            <ChevronRight className="ml-auto h-4 w-4 shrink-0" aria-hidden />
          )}
        </button>
      </h2>
      {expanded && (
        <div id="project-panel-body" className="max-h-[min(60vh,32rem)] space-y-3 overflow-y-auto border-t border-panel-border px-2 pb-2 pt-1.5">
          <p className="text-xs text-text-light">
            Part of this workflow, beside its flow: what its steps read and run besides their data. It goes into the
            workflow&apos;s export and its runs. Not a setting of N-WAVE.
          </p>

          <section aria-label="In the code" className="space-y-2">
            <h3 className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-text-light">
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
              In the code
            </h3>
            <div>
              <h4 className="mb-1 text-xs font-medium">Parameters</h4>
              {parameterCount === 0 ? (
                <p className="text-xs text-text-light">None: the parameters the workflow sets or reads show here.</p>
              ) : (
                <ul aria-label="Parameters" className="flex flex-wrap gap-1">
                  {parameters.map((parameter) => (
                    <li key={parameter.name} className="max-w-full">
                      <ParameterChip
                        parameter={parameter}
                        pressed={focus?.kind === "parameter" && focus.key === parameter.name}
                        onClick={() => toggleFocus({ kind: "parameter", key: parameter.name, users: parameter.usedBy })}
                      />
                    </li>
                  ))}
                </ul>
              )}
              {unsetValues.length > 0 && !ownConfig && onUseInRuns && editable && (
                <button
                  type="button"
                  className={`${SMALL_BUTTON} mt-1`}
                  title="Put the imported nextflow.config's values of the parameters the workflow reads, and nothing in it sets, into a Parameters node"
                  onClick={() => takeIntoRuns(unsetValues, "the imported nextflow.config")}
                >
                  Use the config&apos;s values in runs ({unsetValues.length})
                </button>
              )}
              {usedMessage && (
                <p role="status" className="mt-1 text-xs text-nextflow-green">
                  {usedMessage}
                </p>
              )}
              {configOnly.length > 0 && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-text-light">
                    {plural(configOnly.length, "more parameter")} set in the imported nextflow.config, read by no step here
                  </summary>
                  <ul aria-label="Parameters of the imported config" className="mt-1 flex flex-wrap gap-1">
                    {configOnly.map((parameter) => (
                      <li key={parameter.name} className="max-w-full">
                        <ParameterChip
                          parameter={parameter}
                          pressed={focus?.kind === "parameter" && focus.key === parameter.name}
                          onClick={() => toggleFocus({ kind: "parameter", key: parameter.name, users: [] })}
                        />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {focusedParameter && (
                <section aria-label={`About the parameter ${focusedParameter.name}`} className="mt-1.5 space-y-1 rounded-sm bg-accent/40 p-1.5">
                  <p className="text-xs">
                    <code>params.{focusedParameter.name}</code>{" "}
                    {focusedParameter.setIn === undefined && focusedDefault && ownConfig
                      ? "is set in the project's nextflow.config."
                      : focusedParameter.setIn === undefined
                      ? "is read here but not set: it is given when the workflow runs (on the command line, a profile or a config)."
                      : focusedParameter.type === "code"
                        ? `is set in the code of ${labels[focusedParameter.setIn] ?? focusedParameter.setIn}.`
                        : "is set in the Parameters node."}
                  </p>
                  {focusedSchema?.description && <p className="text-xs text-text-light">{focusedSchema.description}</p>}
                  {focusedDefault && (
                    <p className="text-xs">
                      The imported nextflow.config sets it to <code>{focusedDefault.value}</code>
                      {ownConfig ? ". " : ". Runs don't read that config: "}
                      {ownConfig && focusedParameter.setIn === undefined
                        ? `Runs use that value.${focusedRunValue?.values.length ? " To change it, put it in a Parameters node." : ""}`
                        : focusedParameter.setIn !== undefined
                        ? "the value above is the one they use."
                        : focusedRunValue?.values.length
                          ? "Use in runs puts this value in a Parameters node."
                          : "that value is code, so N-WAVE can't take it; set one in a Parameters node."}
                    </p>
                  )}
                  {focusedDefault && focusedParameter.setIn === undefined && focusedRunValue?.values.length && onUseInRuns && editable ? (
                    <button
                      type="button"
                      className={SMALL_BUTTON}
                      aria-label={ownConfig ? `Put ${focusedParameter.name} in a Parameters node` : `Use ${focusedParameter.name} in runs`}
                      onClick={() => takeIntoRuns(focusedRunValue.values, "the imported nextflow.config")}
                    >
                      {ownConfig ? "Put in a Parameters node" : "Use in runs"}
                    </button>
                  ) : null}
                  <UsedBy
                    users={focusedParameter.usedBy}
                    labels={labels}
                    offCanvas={offCanvas}
                    onShowNode={onShowNode}
                    onOpenNode={onOpenNode}
                    none="No node reads it in its code."
                  />
                  {focusedParameter.setIn !== undefined && (
                    <button type="button" className={SMALL_BUTTON} onClick={() => onOpenNode(focusedParameter.setIn as string)}>
                      {focusedParameter.type === "code" ? "Open the code that sets it" : "Edit in the Parameters node"}
                    </button>
                  )}
                </section>
              )}
            </div>
            <div>
              <h4 className="mb-1 text-xs font-medium">Code outside the flow</h4>
              {code.length === 0 ? (
                <p className="text-xs text-text-light">None: code at the top of the script, after the workflow or run for its effects shows here.</p>
              ) : (
                <ul aria-label="Code outside the flow" className="flex flex-wrap gap-1">
                  {code.map((entry) => (
                    <li key={entry.id} className="max-w-full">
                      <button
                        type="button"
                        aria-pressed={focus?.kind === "code" && focus.key === entry.id}
                        aria-label={`Code ${entry.label}`}
                        onClick={() => toggleFocus({ kind: "code", key: entry.id, users: [] })}
                        className={chipClass(focus?.kind === "code" && focus.key === entry.id)}
                      >
                        <Code className="h-3 w-3 shrink-0" aria-hidden />
                        <span className="truncate">{entry.label}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {focusedCode && (
                <section aria-label={`About the code ${focusedCode.label}`} className="mt-1.5 space-y-1 rounded-sm bg-accent/40 p-1.5">
                  <p className="text-xs">Runs {focusedCode.where}.</p>
                  <button type="button" className={SMALL_BUTTON} onClick={() => onOpenNode(focusedCode.id)}>
                    Open its code
                  </button>
                </section>
              )}
            </div>
          </section>

          <ProjectConfiguration
            configPaths={configPaths}
            readText={readText}
            workflowConfig={workflowConfig}
            ownConfig={ownConfig}
            carried={carried}
            onUseInRuns={editable ? onUseInRuns : undefined}
          />

          <section aria-label="Files" className="space-y-1.5">
            <h3 className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-text-light">
              <Folder className="h-3.5 w-3.5" aria-hidden />
              Files
            </h3>
            {otherFiles.length === 0 && (
              <p className="text-xs text-text-light">No files: an imported project&apos;s lib/, bin/, assets/ and others show here.</p>
            )}
            {filesError && (
              <p role="alert" className="text-xs text-danger">
                {filesError}
              </p>
            )}
            {folders.length > 0 && (
              <ul aria-label="Project files" className="space-y-0.5">
                {folders.map(([folder, entries]) => {
                  const open = folder === "" || openFolders.has(folder);
                  const rows = (
                    <ul className={folder ? "ml-4 space-y-0.5" : "space-y-0.5"}>
                      {entries.map((file) => {
                        const pressed = focus?.kind === "file" && focus.key === file.path;
                        const users = pressed ? focusedFileUses : [];
                        return (
                          <li key={file.path}>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-pressed={pressed}
                                aria-label={`File ${file.path}`}
                                onClick={() => toggleFocus({ kind: "file", key: file.path, users: usesOf(file.path) })}
                                className={`flex min-w-0 flex-1 items-center gap-1 rounded-sm px-1 text-left text-xs ${pressed ? "bg-nextflow-green/15" : "hover:bg-accent"}`}
                              >
                                <FileText className="h-3 w-3 shrink-0" aria-hidden />
                                <span className="truncate font-mono">{folder ? file.path.slice(folder.length) : file.path}</span>
                                <span className="ml-auto shrink-0 text-text-light">{sizeOf(file.bytes)}</span>
                              </button>
                              {editable && (
                                <button
                                  type="button"
                                  aria-label={`Remove ${file.path}`}
                                  title="Remove the file from the workflow's project"
                                  disabled={busy}
                                  onClick={() => void remove(file.path)}
                                  className="rounded-sm p-0.5 text-text-light hover:bg-accent hover:text-danger"
                                >
                                  <Trash2 className="h-3 w-3" aria-hidden />
                                </button>
                              )}
                            </div>
                            {pressed && (
                              <section aria-label={`About the file ${file.path}`} className="ml-4 mt-1 space-y-1 rounded-sm bg-accent/40 p-1.5">
                                <UsedBy
                                  users={users}
                                  labels={labels}
                                  offCanvas={offCanvas}
                                  onShowNode={onShowNode}
                                  onOpenNode={onOpenNode}
                                  none="No node names it in its code: it may still be read by another file, or by a path the code puts together."
                                />
                                <button type="button" className={SMALL_BUTTON} onClick={() => void openPreview(file.path)}>
                                  {preview?.path === file.path ? "Close" : "Open"}
                                </button>
                                {preview?.path === file.path &&
                                  (preview.text === null ? (
                                    <p className="text-xs text-text-light">Not a text file.</p>
                                  ) : (
                                    <pre data-project-file-content={file.path} className="max-h-48 overflow-auto rounded-sm bg-background p-1.5 font-mono text-[11px] leading-4">
                                      {preview.text}
                                      {preview.cut && "\n…"}
                                    </pre>
                                  ))}
                              </section>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  );
                  if (!folder) return <li key="(top)">{rows}</li>;
                  return (
                    <li key={folder}>
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-label={`Folder ${folder}`}
                        onClick={() =>
                          setOpenFolders((current) => {
                            const next = new Set(current);
                            if (next.has(folder)) next.delete(folder);
                            else next.add(folder);
                            return next;
                          })
                        }
                        className="flex w-full items-center gap-1 rounded-sm px-1 text-left text-xs hover:bg-accent"
                      >
                        {open ? <ChevronDown className="h-3 w-3" aria-hidden /> : <ChevronRight className="h-3 w-3" aria-hidden />}
                        <Folder className="h-3 w-3 text-nextflow-green" aria-hidden />
                        <span className="font-mono">{folder}</span>
                        <span className="ml-auto text-text-light">{plural(entries.length, "file")}</span>
                      </button>
                      {open && rows}
                    </li>
                  );
                })}
              </ul>
            )}
            {editable && workflowId && (
              <div className="flex items-center gap-1 pt-1">
                <label className="flex items-center gap-1 text-xs">
                  To folder
                  <input
                    value={addTo}
                    onChange={(event) => setAddTo(event.target.value)}
                    aria-label="Folder for added files"
                    placeholder="(the project's top)"
                    className="w-24 rounded-sm border border-panel-border bg-background px-1 py-0.5 font-mono text-xs"
                  />
                </label>
                <button type="button" className={`${SMALL_BUTTON} flex items-center gap-1`} disabled={busy} onClick={() => picker.current?.click()}>
                  <Upload className="h-3 w-3" aria-hidden />
                  Add files
                </button>
                <input
                  ref={picker}
                  type="file"
                  multiple
                  className="hidden"
                  aria-label="Files to add to the project"
                  onChange={(event) => void add(event.target.files)}
                />
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  );
};

export default ProjectPanel;
