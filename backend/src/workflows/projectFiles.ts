import fs from "node:fs";
import path from "node:path";
import { getNwaveDataRoot } from "../execution/nfcoreModules";

// The files of an imported project that aren't turned into nodes: a pipeline's
// lib/, bin/ and assets/ folders, module templates, nextflow_schema.json, ….
// Its export writes them back, and its runs get them next to their script.
// They are kept on disk (some are tens of MB), one folder per workflow.

/** The most one file may have: what the frontend's nginx passes on (frontend/nginx.conf). */
export const MAX_PROJECT_FILE_BYTES = 50 * 1024 * 1024;
/** The most all files of one workflow may have together. */
export const MAX_PROJECT_BYTES = 512 * 1024 * 1024;

const WORKFLOW_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const isValidWorkflowId = (id: string): boolean => WORKFLOW_ID.test(id);

/** N-WAVE's own files of a project (what an import keeps to write the project back): not run, not exported. */
export const INTERNAL_PROJECT_FOLDER = ".nwave";

/**
 * A safe path inside a workflow's folder: relative, `/`-separated, without
 * `.`/`..` or hidden parts (but N-WAVE's own `.nwave/`). Null if it isn't one.
 */
export const safeProjectPath = (value: string): string | null => {
  const parts = value.split("/");
  if (value.length === 0 || value.length > 512) return null;
  const hidden = (part: string, index: number) => part.startsWith(".") && !(index === 0 && part === INTERNAL_PROJECT_FOLDER && parts.length > 1);
  if (parts.some((part, index) => part === "" || hidden(part, index) || part.includes("\\") || part.includes("\0"))) return null;
  return parts.join("/");
};

export const projectFilesRoot = (): string => path.join(getNwaveDataRoot(), "project-files");

export const projectFilesDir = (workflowId: string): string => {
  if (!isValidWorkflowId(workflowId)) throw new Error(`Invalid workflow id: ${workflowId}`);
  return path.join(projectFilesRoot(), workflowId);
};

export interface ProjectFileEntry {
  path: string;
  bytes: number;
}

/** The workflow's files, by path, sorted; [] when it has none. */
export const listProjectFiles = (workflowId: string): ProjectFileEntry[] => {
  const root = projectFilesDir(workflowId);
  if (!fs.existsSync(root)) return [];
  const entries: ProjectFileEntry[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        entries.push({ path: path.relative(root, full).split(path.sep).join("/"), bytes: fs.statSync(full).size });
      }
    }
  };
  walk(root);
  return entries.sort((a, b) => a.path.localeCompare(b.path));
};

/** The file's full path on disk, or null when the path isn't safe or there is no such file. */
export const projectFilePath = (workflowId: string, relative: string): string | null => {
  const safe = safeProjectPath(relative);
  if (!safe) return null;
  const full = path.join(projectFilesDir(workflowId), ...safe.split("/"));
  return fs.existsSync(full) && fs.statSync(full).isFile() ? full : null;
};

/** Writes one file; throws when the path isn't safe or the workflow would hold too much. */
export const writeProjectFile = (workflowId: string, relative: string, content: Buffer): void => {
  const safe = safeProjectPath(relative);
  if (!safe) throw new Error(`Not a safe path in a project: ${relative}`);
  if (content.length > MAX_PROJECT_FILE_BYTES) throw new Error(`${safe} is larger than ${MAX_PROJECT_FILE_BYTES / 1024 / 1024} MB.`);
  const full = path.join(projectFilesDir(workflowId), ...safe.split("/"));
  const others = listProjectFiles(workflowId)
    .filter((entry) => entry.path !== safe)
    .reduce((sum, entry) => sum + entry.bytes, 0);
  if (others + content.length > MAX_PROJECT_BYTES) {
    throw new Error(`The project's files would be larger than ${MAX_PROJECT_BYTES / 1024 / 1024} MB.`);
  }
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
};

/** Removes one file, and the folders it leaves empty; false when there is no such file. */
export const removeProjectFile = (workflowId: string, relative: string): boolean => {
  const full = projectFilePath(workflowId, relative);
  if (!full) return false;
  fs.rmSync(full);
  const root = projectFilesDir(workflowId);
  for (let folder = path.dirname(full); folder.startsWith(root) && folder !== root; folder = path.dirname(folder)) {
    if (fs.readdirSync(folder).length > 0) break;
    fs.rmdirSync(folder);
  }
  return true;
};

/** Removes all files of the workflow (nothing happens if it has none). */
export const removeProjectFiles = (workflowId: string): void => {
  fs.rmSync(projectFilesDir(workflowId), { recursive: true, force: true });
};

/** Gives the copy of a workflow the same files. */
export const copyProjectFiles = (fromId: string, toId: string): void => {
  const from = projectFilesDir(fromId);
  if (!fs.existsSync(from)) return;
  fs.cpSync(from, projectFilesDir(toId), { recursive: true });
};

/**
 * Puts the workflow's files next to a run's script, keeping what is there
 * already (the script N-WAVE generated). Returns how many were copied.
 */
/** Project files a run leaves out: the configs Nextflow reads by itself from the script's folder. */
const RUN_SKIPS = new Set(["nextflow.config"]);

/** The folders of a project's nf-core components: each under modules/nf-core or subworkflows/nf-core with a main.nf. */
const componentDirs = (paths: string[]): Set<string> => {
  const dirs = new Set<string>();
  for (const file of paths) {
    const match = file.match(/^((?:modules|subworkflows)\/nf-core\/.+)\/main\.nf$/);
    const dir = match?.[1];
    if (dir && !/\/tests(\/|$)/.test(dir)) dirs.add(dir);
  }
  return dirs;
};

const componentDirOf = (file: string, dirs: Set<string>): string | null => {
  let found: string | null = null;
  for (const dir of dirs) if (file.startsWith(`${dir}/`) && (!found || dir.length > found.length)) found = dir;
  return found;
};

/**
 * The main.nf of an nf-core component (`modules/nf-core/fastqc`) that the workflow's project has
 * its own copy of, and that a run takes from there: not one of `catalogComponents`.
 */
export const ownComponentSource =
  (workflowId: string, catalogComponents: string[] = []) =>
  (folder: string): string | undefined => {
    if (!isValidWorkflowId(workflowId) || catalogComponents.includes(folder)) return undefined;
    // Older pipelines have some as one file (`bam_stats_samtools.nf`).
    const file = projectFilePath(workflowId, `${folder}/main.nf`) ?? projectFilePath(workflowId, `${folder}.nf`);
    return file ? fs.readFileSync(file, "utf8") : undefined;
  };

/** The scripts and configs of the project's own components in `folders`, by path (their tests aside). */
export const ownComponentFiles = (workflowId: string, folders: string[]): Record<string, string> => {
  const files: Record<string, string> = {};
  if (folders.length === 0 || !isValidWorkflowId(workflowId)) return files;
  for (const { path: file } of listProjectFiles(workflowId)) {
    if (!/\.(nf|config)$/.test(file)) continue;
    const used = folders.some((folder) => file === `${folder}.nf` || (file.startsWith(`${folder}/`) && !file.startsWith(`${folder}/tests/`)));
    const full = used ? projectFilePath(workflowId, file) : null;
    if (full) files[file] = fs.readFileSync(full, "utf8");
  }
  return files;
};

const INCLUDE_SOURCE = /\bfrom\s+['"](\.{1,2}\/[^'"]+)['"]/g;

/**
 * The project's stored scripts that `scripts` include by their paths, and what those include, by
 * path, as Nextflow finds them (`./x`, `./x.nf` or `./x/main.nf`). Not those of `catalogComponents`.
 */
export const includedFiles = (workflowId: string, scripts: Record<string, string>, catalogComponents: string[] = []): Record<string, string> => {
  const found: Record<string, string> = {};
  if (!isValidWorkflowId(workflowId)) return found;
  const stored = new Set(listProjectFiles(workflowId).map((entry) => entry.path));
  const queue = Object.entries(scripts).filter(([file]) => file.endsWith(".nf"));
  for (let next = queue.pop(); next; next = queue.pop()) {
    const [from, source] = next;
    for (const match of source.matchAll(INCLUDE_SOURCE)) {
      const target = path.posix.join(path.posix.dirname(from), match[1] ?? "");
      const file = [target, `${target}.nf`, `${target}/main.nf`].find((candidate) => candidate in scripts || stored.has(candidate));
      if (!file || file in scripts || file in found) continue;
      if (catalogComponents.some((folder) => file.startsWith(`${folder}/`) || file === `${folder}.nf`)) continue;
      const full = projectFilePath(workflowId, file);
      if (!full) continue;
      const text = fs.readFileSync(full, "utf8");
      found[file] = text;
      if (file.endsWith(".nf")) queue.push([file, text]);
    }
  }
  return found;
};

/** The project's Groovy classes, which Nextflow adds to every script (`lib/Utils.groovy`), by path. */
export const libFiles = (workflowId: string): Record<string, string> => {
  const files: Record<string, string> = {};
  if (!isValidWorkflowId(workflowId)) return files;
  for (const { path: file } of listProjectFiles(workflowId)) {
    const full = /^lib\/.+\.groovy$/.test(file) ? projectFilePath(workflowId, file) : null;
    if (full) files[file] = fs.readFileSync(full, "utf8");
  }
  return files;
};

/**
 * Copy a workflow's project files next to a run's script. A file the run
 * has already (N-WAVE's own) stays, except with `ownComponents`: then the
 * project's copy of an nf-core module or subworkflow takes the place of the
 * catalog's (the version the project pins), unless it is one of
 * `catalogComponents`, whose catalog version a node needs.
 */
export const copyProjectFilesInto = (
  workflowId: string,
  targetDir: string,
  options: {
    ownComponents?: boolean;
    catalogComponents?: string[];
    /** The project's own nextflow.config too: the run is the project's code as written (#406). */
    withConfig?: boolean;
  } = {},
): number => {
  if (!isValidWorkflowId(workflowId)) return 0;
  let copied = 0;
  const entries = listProjectFiles(workflowId);
  const dirs = options.ownComponents ? componentDirs(entries.map((entry) => entry.path)) : new Set<string>();
  const catalog = new Set(options.catalogComponents ?? []);
  const replaced = new Set<string>();
  for (const entry of entries) {
    const component = componentDirOf(entry.path, dirs);
    if (component && catalog.has(component)) continue;
    if (component && !replaced.has(component)) {
      // The catalog's version, as the run installed it, goes: the project's whole folder comes in its place.
      replaced.add(component);
      const folder = path.join(targetDir, ...component.split("/"));
      if (path.resolve(folder).startsWith(`${path.resolve(targetDir)}${path.sep}`)) fs.rmSync(folder, { recursive: true, force: true });
    }
    // The project's own nextflow.config is kept to be shown: next to the script, Nextflow would
    // read it in every run. Runs use the settings N-WAVE writes; the files it includes are only
    // read through it.
    if ((RUN_SKIPS.has(entry.path) && !options.withConfig) || entry.path.startsWith(`${INTERNAL_PROJECT_FOLDER}/`)) continue;
    const target = path.join(targetDir, ...entry.path.split("/"));
    if (fs.existsSync(target)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(projectFilesDir(workflowId), ...entry.path.split("/")), target);
    // bin/ scripts are run as commands.
    if (entry.path.startsWith("bin/")) fs.chmodSync(target, 0o755);
    copied += 1;
  }
  return copied;
};

/**
 * Writes an imported project's own scripts into a run's folder, by path; a path that isn't safe
 * is left out. Returns how many were written.
 */
export const writeProjectScripts = (targetDir: string, scripts: Record<string, string>): number => {
  let written = 0;
  for (const [relative, content] of Object.entries(scripts)) {
    const safe = safeProjectPath(relative);
    if (!safe || safe.startsWith(`${INTERNAL_PROJECT_FOLDER}/`)) continue;
    const target = path.join(targetDir, ...safe.split("/"));
    if (!path.resolve(target).startsWith(`${path.resolve(targetDir)}${path.sep}`)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    written += 1;
  }
  return written;
};
