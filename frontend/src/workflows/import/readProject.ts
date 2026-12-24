// A Nextflow project to import, from a zip or a folder: its main script,
// the other .nf files its includes read, its nextflow.config, the files in
// its inputs/ folder (where "Export project" puts uploaded files), and every
// other file it has (lib/, bin/, assets/, module templates, …), which the
// workflow keeps for its runs and its export.

import { resolvedConfig } from "../../project/projectConfig";
import { encodeFileContent, type FileContent, fileBytes } from "../../utils/fileContent";

export interface ImportProject {
  /** The main script's path among the files (`main.nf`). */
  path: string;
  source: string;
  /** Every .nf file, by path from the project folder. */
  files: Record<string, string>;
  /** nextflow.config with the files it includes in place (outside profiles), when the project has one. */
  config: string;
  /** The files in inputs/, by name. */
  inputs: Record<string, FileContent>;
  /** Every other file (lib/, bin/, assets/, …), and the config files as they are, by path from the project folder. */
  support: Record<string, Uint8Array>;
  /** Files left out because they are too large to keep. */
  skipped: string[];
}

/** The most one kept file may have (as the backend takes). */
export const MAX_SUPPORT_FILE_BYTES = 50 * 1024 * 1024;
/** The most all kept files may have together (as the backend takes). */
export const MAX_SUPPORT_BYTES = 512 * 1024 * 1024;

const TEXT_FILE = /\.(nf|config)$/;
/** Hidden files and folders (.git, .github, …) and Nextflow's work folder aren't part of a project. */
const LEFT_OUT = (path: string) => path.split("/").some((part) => part.startsWith(".") || part === "work");
/** An nf-core module or subworkflow's folder: `modules/nf-core/fastqc/…`, `subworkflows/nf-core/…`. */
const NF_CORE_COMPONENT = /^(modules|subworkflows)\/nf-core\//;

/** The .nf files the main script reaches through its includes (`include { X } from './a/b'`). */
const reachedScripts = (files: Record<string, string>, main: string): Set<string> => {
  const reached = new Set<string>();
  const todo = [main];
  while (todo.length > 0) {
    const path = todo.pop() as string;
    if (reached.has(path) || files[path] === undefined) continue;
    reached.add(path);
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    for (const match of files[path].matchAll(/include\s*\{[^}]*\}\s*from\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const parts = folder ? folder.split("/") : [];
      for (const part of match[1].split("/")) {
        if (part === "..") parts.pop();
        else if (part !== "." && part !== "") parts.push(part);
      }
      const target = parts.join("/");
      for (const candidate of [target, `${target}.nf`, `${target}/main.nf`]) if (files[candidate] !== undefined) todo.push(candidate);
    }
  }
  return reached;
};

/** What a project import reads: every file but those. */
const WANTED = (path: string) => !path.endsWith("/") && !LEFT_OUT(path);

const asText = (content: string | Uint8Array): string => (typeof content === "string" ? content : new TextDecoder().decode(content));

/** The folder every path is in (a zip of `Project/…`), or "". */
const sharedFolder = (paths: string[]): string => {
  const first = paths[0]?.split("/") ?? [];
  let shared = 0;
  while (shared < first.length - 1 && paths.every((path) => path.split("/")[shared] === first[shared])) shared += 1;
  return first.slice(0, shared).join("/");
};

/**
 * The project in a set of files (paths as in the zip or folder). Its main
 * script is main.nf at the top, else the top-most .nf with an entry
 * workflow (`workflow { … }`).
 */
export const readProject = (entries: Record<string, string | Uint8Array>): ImportProject => {
  const paths = Object.keys(entries).filter((path) => !LEFT_OUT(path));
  const folder = sharedFolder(paths);
  const files: Record<string, string> = {};
  const inputs: Record<string, FileContent> = {};
  const support: Record<string, Uint8Array> = {};
  const skipped: string[] = [];
  let supportBytes = 0;
  for (const path of [...paths].sort()) {
    const relative = folder ? path.slice(folder.length + 1) : path;
    const content = entries[path];
    if (TEXT_FILE.test(relative)) files[relative] = asText(content);
    if (/^inputs\/[^/]+$/.test(relative)) {
      inputs[relative.slice("inputs/".length)] = typeof content === "string" ? { content } : encodeFileContent(content);
    }
  }
  const scripts = Object.keys(files).filter((path) => path.endsWith(".nf"));
  const depth = (path: string) => path.split("/").length;
  const main =
    scripts.find((path) => path === "main.nf") ??
    scripts.filter((path) => /(^|\n)\s*workflow\s*\{/.test(files[path])).sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))[0];
  if (!main) throw new Error("No Nextflow script with a workflow (`workflow { … }`) was found in the project.");
  const reached = reachedScripts(files, main);
  for (const path of [...paths].sort()) {
    const relative = folder ? path.slice(folder.length + 1) : path;
    if (/^inputs\/[^/]+$/.test(relative)) continue;
    // Scripts become the canvas. Kept as they are: the project's own copies of nf-core
    // components (the versions it pins, its patches in place), which its runs and export use,
    // and scripts nothing includes. Config files are read for the import and kept to be shown
    // (runs use the nextflow.config N-WAVE writes). Every other file is kept for the runs.
    if (relative.endsWith(".nf") && reached.has(relative) && !NF_CORE_COMPONENT.test(relative)) continue;
    const content = entries[path];
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    if (bytes.byteLength > MAX_SUPPORT_FILE_BYTES || supportBytes + bytes.byteLength > MAX_SUPPORT_BYTES) {
      skipped.push(relative);
      continue;
    }
    supportBytes += bytes.byteLength;
    support[relative] = bytes;
  }
  return { path: main, source: files[main], files, config: files["nextflow.config"] === undefined ? "" : resolvedConfig(files), inputs, support, skipped };
};

/**
 * The files of a project's inputs/ folder that no node holds, by path from the project folder: kept
 * with its other files, since its code reads them itself (`params.reads = 'inputs/*.fastq.gz'`).
 */
export const inputsNoNodeHolds = (
  inputs: Record<string, FileContent>,
  nodes: Array<{ data: { files?: Array<{ name: string }>; samplesheetFileName?: string } }>,
): Record<string, Uint8Array> => {
  const held = new Set(nodes.flatMap(({ data }) => [...(data.files ?? []).map((file) => file.name), data.samplesheetFileName]));
  return Object.fromEntries(
    Object.entries(inputs).flatMap(([name, content]) => (held.has(name) ? [] : [[`inputs/${name}`, fileBytes(content)]])),
  );
};

/** Whether a text can be a Nextflow script: it has a process, a workflow or an include. */
export const looksLikeNextflow = (source: string): boolean =>
  /(^|[\s;}])(process\s+[^\s{]+\s*\{|workflow(\s+[^\s{]+)?\s*\{|include\s*\{)/.test(source);

/** The files of a zip a project import reads, by path. */
export const readZip = async (bytes: Uint8Array): Promise<Record<string, Uint8Array>> => {
  const { unzipSync } = await import("fflate");
  return unzipSync(bytes, { filter: (file) => WANTED(file.name) });
};

/** The files of a chosen folder (`<input webkitdirectory>`) a project import reads, by path. */
export const readFolder = async (files: Iterable<File>): Promise<Record<string, Uint8Array>> => {
  const entries: Record<string, Uint8Array> = {};
  for (const file of files) {
    const path = file.webkitRelativePath || file.name;
    if (WANTED(path)) entries[path] = new Uint8Array(await file.arrayBuffer());
  }
  return entries;
};
