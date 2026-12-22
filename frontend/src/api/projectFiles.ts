import api, { isDemoMode } from "../api";
import { demoProjectFiles } from "../demo/demoProjectFiles";
import { IMPORTED_SOURCE_PATH, type ImportedSource, isInternalProjectFile, readImportedSource } from "../project/preservedSource";

// The files of an imported project that aren't nodes: a pipeline's lib/,
// bin/ and assets/ folders, module templates, nextflow_schema.json, ….
// They are kept with the workflow (backend: workflows/projectFiles.ts; the
// demo: in the browser), go into its project export, and next to the script
// of its runs.

export interface ProjectFileEntry {
  path: string;
  bytes: number;
}

const base = (workflowId: string) => `/workflows/${encodeURIComponent(workflowId)}/project-files`;
const filePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/** The workflow's project files, by path ([] when it has none); N-WAVE's own (`.nwave/`) with `internal`. */
export const listProjectFiles = async (workflowId: string, { internal = false } = {}): Promise<ProjectFileEntry[]> => {
  const files = isDemoMode ? await demoProjectFiles.list(workflowId) : ((await api.get<{ files: ProjectFileEntry[] }>(base(workflowId))).data.files ?? []);
  return internal ? files : files.filter((file) => !isInternalProjectFile(file.path));
};

/** What the workflow's import kept to write the project back as written; null when it has none. */
export const readImportedSourceOf = async (workflowId: string): Promise<ImportedSource | null> => {
  const listed = await listProjectFiles(workflowId, { internal: true }).catch(() => []);
  if (!listed.some((file) => file.path === IMPORTED_SOURCE_PATH)) return null;
  return readImportedSource(await readProjectFile(workflowId, IMPORTED_SOURCE_PATH).catch(() => undefined));
};

/**
 * Keeps the files with the workflow, a few at a time. `onProgress` gets how
 * many are stored.
 */
export const saveProjectFiles = async (
  workflowId: string,
  files: Record<string, Uint8Array>,
  onProgress?: (stored: number, total: number) => void,
): Promise<void> => {
  const entries = Object.entries(files);
  if (isDemoMode) {
    await demoProjectFiles.save(workflowId, files);
    onProgress?.(entries.length, entries.length);
    return;
  }
  let stored = 0;
  const next = async (): Promise<void> => {
    const entry = entries.shift();
    if (!entry) return;
    const [path, content] = entry;
    await api.put(`${base(workflowId)}/${filePath(path)}`, content, {
      headers: { "Content-Type": "application/octet-stream" },
    });
    stored += 1;
    onProgress?.(stored, stored + entries.length);
    await next();
  };
  await Promise.all(Array.from({ length: 4 }, next));
};

/** The workflow's project files with their bytes, by path. */
export const readProjectFiles = async (workflowId: string): Promise<Record<string, Uint8Array>> => {
  if (isDemoMode) {
    return Object.fromEntries(Object.entries(await demoProjectFiles.read(workflowId)).filter(([path]) => !isInternalProjectFile(path)));
  }
  const entries = await listProjectFiles(workflowId);
  const files: Record<string, Uint8Array> = {};
  const queue = [...entries];
  const next = async (): Promise<void> => {
    const entry = queue.shift();
    if (!entry) return;
    const { data } = await api.get<ArrayBuffer>(`${base(workflowId)}/${filePath(entry.path)}`, {
      responseType: "arraybuffer",
    });
    files[entry.path] = new Uint8Array(data);
    await next();
  };
  await Promise.all(Array.from({ length: 4 }, next));
  return files;
};

/** One project file's bytes. */
export const readProjectFile = async (workflowId: string, path: string): Promise<Uint8Array> => {
  if (isDemoMode) {
    const content = (await demoProjectFiles.read(workflowId))[path];
    if (!content) throw new Error(`No file ${path} in the workflow's project`);
    return content;
  }
  const { data } = await api.get<ArrayBuffer>(`${base(workflowId)}/${filePath(path)}`, { responseType: "arraybuffer" });
  return new Uint8Array(data);
};

/** Removes one project file. */
export const removeProjectFile = async (workflowId: string, path: string): Promise<void> => {
  if (isDemoMode) {
    await demoProjectFiles.removeOne(workflowId, path);
    return;
  }
  await api.delete(`${base(workflowId)}/${filePath(path)}`);
};

/** Removes the workflow's project files (when its import is given up). */
export const removeProjectFiles = async (workflowId: string): Promise<void> => {
  if (isDemoMode) return demoProjectFiles.remove(workflowId);
  await api.delete(base(workflowId));
};
