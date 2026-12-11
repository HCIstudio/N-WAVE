// Browser-backed workflow store for the demo build.
//
// In the hosted GitHub Pages demo there is no backend/MongoDB, so workflows the
// visitor creates live in the browser ("ephemeral projects" — they stay in
// that browser and vanish if storage is cleared). They are kept in IndexedDB,
// one record per workflow, since imported pipelines quickly outgrow the few
// megabytes localStorage allows; localStorage remains the fallback where
// IndexedDB is missing. This module reproduces the
// slice of backend/src/controllers/workflowController.ts that the frontend
// actually uses, returning the exact same WorkflowDescriptor shape.

import type {
  WorkflowDescriptor,
  WorkflowEdge,
  WorkflowNode,
} from "../types/backend";
import type { ExecutionSettings } from "../types/execution";
import { DEFAULT_EXECUTION_SETTINGS } from "../pages/workflow/executionSettings";
import { demoWorkflowSeed } from "./demoWorkflow";
import { rnaseqExampleSeed } from "./rnaseqExample";
import rnaseqStarSalmonExample from "./rnaseqStarSalmonExample.json";
import { DEMO_DATABASE } from "../settings/browserStorage";

const STORAGE_KEY = "nwave.demo.workflows";

/** Internal persisted record. Materialized into a WorkflowDescriptor on read. */
interface StoredWorkflow {
  _id: string;
  name: string;
  description: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  executionSettings: ExecutionSettings | null;
  rawSource: string | null;
  importWarnings: string[];
  originType: "database" | "imported";
  sourceFormat: "visual" | "nextflow";
  sourceKey: string | null;
  createdAt: string;
  updatedAt: string;
  /** Missing on workflows stored before revisions: 0. */
  revision?: number;
}

/** Body of a create/update request (same shape the backend accepts). */
export type WorkflowPayload = Partial<StoredWorkflow> & {
  baseRevision?: number;
};

const generateId = (): string => {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj?.randomUUID) {
    return `demo-${cryptoObj.randomUUID()}`;
  }
  return `demo-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
};

const isStoredWorkflow = (workflow: unknown): workflow is StoredWorkflow =>
  !!workflow &&
  typeof workflow === "object" &&
  typeof (workflow as StoredWorkflow)._id === "string";

/** The workflows kept in localStorage (the fallback, and older versions' store). */
const readLocalStore = (): StoredWorkflow[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    // Drop malformed entries so one bad record can't hide the whole library.
    return Array.isArray(parsed)
      ? (parsed as unknown[]).filter(isStoredWorkflow)
      : [];
  } catch {
    return [];
  }
};

// IndexedDB: one record per workflow, keyed by its id.
const DB_NAME = DEMO_DATABASE;
const DB_STORE = "workflows";

const hasIndexedDb = (): boolean => typeof indexedDB !== "undefined";

let dbPromise: Promise<IDBDatabase> | null = null;

const openDb = (): Promise<IDBDatabase> => {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(DB_STORE, { keyPath: "_id" });
    };
    request.onsuccess = () => {
      const db = request.result;
      // Let a purge (deleteDatabase) or a newer tab's upgrade go ahead.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("The workflow storage is blocked by another N-WAVE tab."));
  }).catch((error: unknown) => {
    dbPromise = null;
    throw error;
  });
  return dbPromise;
};

const done = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    // A full disk aborts the transaction with a QuotaExceededError.
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Saving the workflow was aborted."));
    transaction.onerror = () => undefined;
  });

/** Every stored workflow, oldest first; moves an older localStorage store over. */
const loadAll = async (): Promise<StoredWorkflow[]> => {
  const db = await openDb();
  const legacy = readLocalStore();
  if (legacy.length > 0) {
    const transaction = db.transaction(DB_STORE, "readwrite");
    const store = transaction.objectStore(DB_STORE);
    for (const workflow of legacy) store.put(workflow);
    await done(transaction);
  }
  if (localStorage.getItem(STORAGE_KEY) !== null) {
    localStorage.removeItem(STORAGE_KEY);
  }
  const transaction = db.transaction(DB_STORE, "readonly");
  const request = transaction.objectStore(DB_STORE).getAll();
  await done(transaction);
  return (request.result as unknown[])
    .filter(isStoredWorkflow)
    .sort(
      (a, b) =>
        (a.createdAt ?? "").localeCompare(b.createdAt ?? "") ||
        a._id.localeCompare(b._id),
    );
};

/** Writes the changed records and deletes the removed ones, all or nothing. */
const saveChanges = async (
  puts: Map<string, StoredWorkflow>,
  deletes: Set<string>,
): Promise<void> => {
  if (puts.size === 0 && deletes.size === 0) return;
  const db = await openDb();
  const transaction = db.transaction(DB_STORE, "readwrite");
  const store = transaction.objectStore(DB_STORE);
  for (const id of deletes) store.delete(id);
  for (const workflow of puts.values()) store.put(workflow);
  await done(transaction);
};

/**
 * The workflows of the running transaction (see demoStore.transaction), with
 * the records it changed. Null outside one: the store then reads and writes
 * localStorage directly (the fallback without IndexedDB).
 */
let current: {
  workflows: StoredWorkflow[];
  puts: Map<string, StoredWorkflow>;
  deletes: Set<string>;
} | null = null;

const readStore = (): StoredWorkflow[] =>
  current ? [...current.workflows] : readLocalStore();

/** Saves `workflows`; `changed` and `removed` name the records that differ. */
const writeStore = (
  workflows: StoredWorkflow[],
  changed: StoredWorkflow[],
  removed: string[] = [],
): void => {
  if (!current) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(workflows));
    return;
  }
  current.workflows = workflows;
  for (const workflow of changed) {
    current.puts.set(workflow._id, workflow);
    current.deletes.delete(workflow._id);
  }
  for (const id of removed) {
    current.puts.delete(id);
    current.deletes.add(id);
  }
};

/** Transactions run one after another, so each sees the one before. */
let queue: Promise<unknown> = Promise.resolve();

/** Mirrors backend materializeWorkflow(): a stored record -> API descriptor. */
const materialize = (stored: StoredWorkflow): WorkflowDescriptor => ({
  _id: stored._id,
  name: stored.name,
  description: stored.description ?? "",
  nodes: stored.nodes ?? [],
  edges: stored.edges ?? [],
  executionSettings: stored.executionSettings ?? DEFAULT_EXECUTION_SETTINGS,
  rawSource: stored.rawSource ?? null,
  importWarnings: stored.importWarnings ?? [],
  isBuiltin: false,
  isReadOnly: false,
  origin: {
    type: stored.originType ?? "database",
    sourceFormat: stored.sourceFormat ?? "visual",
    sourceKey: stored.sourceKey ?? null,
    readOnly: false,
    canDuplicate: true,
  },
  updatedAt: stored.updatedAt,
  revision: stored.revision ?? 0,
});

/** A read-only built-in workflow, materialized. Never persisted. */
const builtinDescriptor = (
  seed: Pick<
    WorkflowDescriptor,
    "name" | "description" | "nodes" | "edges"
  > & { id: string; rawSource?: string | null; importWarnings?: string[] },
  sourceKey: string,
  executionSettings: ExecutionSettings = DEFAULT_EXECUTION_SETTINGS,
  sourceFormat: "visual" | "nextflow" = "visual",
): WorkflowDescriptor => ({
  _id: seed.id,
  name: seed.name,
  description: seed.description,
  nodes: seed.nodes,
  edges: seed.edges,
  executionSettings,
  rawSource: seed.rawSource ?? null,
  importWarnings: seed.importWarnings ?? [],
  isBuiltin: true,
  isReadOnly: true,
  origin: {
    type: "builtin",
    sourceFormat,
    sourceKey,
    readOnly: true,
    canDuplicate: true,
  },
});

type ImportedSeed = Parameters<typeof builtinDescriptor>[0] & {
  resources: Partial<ExecutionSettings["resources"]>;
};

/** Demo 4, nf-core/rnaseq imported from GitHub: large, so loaded on first use, not with the page. */
let rnaseqImportExample: ImportedSeed | null = null;
export const loadLargeExamples = async (): Promise<void> => {
  if (rnaseqImportExample) return;
  const loaded = await import("./rnaseqImportExample.json");
  rnaseqImportExample = (loaded.default ?? loaded) as unknown as ImportedSeed;
};

/** The built-in workflows, in the order the backend lists them. */
const getBuiltinDescriptors = (): WorkflowDescriptor[] => [
  builtinDescriptor(demoWorkflowSeed, "demo/basic"),
  builtinDescriptor(rnaseqExampleSeed, "examples/rnaseq-pipeline", {
    ...DEFAULT_EXECUTION_SETTINGS,
    resources: {
      ...DEFAULT_EXECUTION_SETTINGS.resources,
      ...rnaseqExampleSeed.resources,
    },
  }),
  builtinDescriptor(
    rnaseqStarSalmonExample as unknown as Parameters<
      typeof builtinDescriptor
    >[0],
    "examples/rnaseq-star-salmon",
    {
      ...DEFAULT_EXECUTION_SETTINGS,
      resources: {
        ...DEFAULT_EXECUTION_SETTINGS.resources,
        ...rnaseqStarSalmonExample.resources,
      },
    },
  ),
  ...(rnaseqImportExample
    ? [
        builtinDescriptor(
          rnaseqImportExample,
          "examples/rnaseq-import",
          {
            ...DEFAULT_EXECUTION_SETTINGS,
            resources: {
              ...DEFAULT_EXECUTION_SETTINGS.resources,
              ...rnaseqImportExample.resources,
            },
          },
          "nextflow",
        ),
      ]
    : []),
];

const getBuiltin = (id: string): WorkflowDescriptor | undefined =>
  getBuiltinDescriptors().find((workflow) => workflow._id === id);

const isBuiltinId = (id: string): boolean => getBuiltin(id) !== undefined;

export const demoStore = {
  /**
   * Runs `work` against the stored workflows and saves what it changed. The
   * store's methods are synchronous, so the workflows are loaded first; with
   * IndexedDB every request runs in one of these (see demoApi). If saving
   * fails (e.g. the browser's storage is full), nothing of `work` is kept.
   */
  transaction<T>(work: () => T): Promise<T> {
    const run = async (): Promise<T> => {
      await loadLargeExamples();
      if (!hasIndexedDb()) return work();
      const loaded = { workflows: await loadAll(), puts: new Map(), deletes: new Set<string>() };
      current = loaded;
      let result: T;
      try {
        result = work();
      } finally {
        current = null;
      }
      await saveChanges(loaded.puts, loaded.deletes);
      return result;
    };
    const result = queue.then(run, run);
    queue = result.catch(() => undefined);
    return result;
  },

  /** GET /workflows — built-ins first, then the visitor's saved workflows. */
  list(): WorkflowDescriptor[] {
    return [...getBuiltinDescriptors(), ...readStore().map(materialize)];
  },

  /** GET /workflows/:id */
  get(id: string): WorkflowDescriptor | null {
    const builtin = getBuiltin(id);
    if (builtin) return builtin;
    const stored = readStore().find((workflow) => workflow._id === id);
    return stored ? materialize(stored) : null;
  },

  /** POST /workflows */
  create(payload: WorkflowPayload): WorkflowDescriptor {
    const now = new Date().toISOString();
    const stored: StoredWorkflow = {
      _id: generateId(),
      name: payload.name ?? "Untitled Workflow",
      description: payload.description ?? "",
      nodes: payload.nodes ?? [],
      edges: payload.edges ?? [],
      executionSettings: payload.executionSettings ?? DEFAULT_EXECUTION_SETTINGS,
      rawSource: payload.rawSource ?? null,
      importWarnings: payload.importWarnings ?? [],
      originType: payload.originType ?? "database",
      sourceFormat: payload.sourceFormat ?? "visual",
      sourceKey: payload.sourceKey ?? null,
      createdAt: now,
      updatedAt: now,
    };
    writeStore([...readStore(), stored], [stored]);
    return materialize(stored);
  },

  /** PUT /workflows/:id */
  update(id: string, payload: WorkflowPayload): WorkflowDescriptor {
    if (isBuiltinId(id)) {
      throw new DemoStoreError(
        403,
        "Built-in workflows are read-only. Duplicate the workflow to create an editable copy."
      );
    }
    const workflows = readStore();
    const index = workflows.findIndex((workflow) => workflow._id === id);
    if (index === -1) {
      throw new DemoStoreError(404, "Workflow not found for update");
    }
    const existing = workflows[index];
    const revision = existing.revision ?? 0;
    // Mirrors the backend: a save from an older revision is refused.
    if (
      payload.baseRevision !== undefined &&
      payload.baseRevision !== revision
    ) {
      throw new DemoStoreError(
        409,
        "This workflow was changed elsewhere (in another tab or by a custom node update) since it was opened.",
        { revision },
      );
    }
    const updated: StoredWorkflow = {
      ...existing,
      name: payload.name ?? existing.name,
      description: payload.description ?? existing.description,
      nodes: payload.nodes ?? existing.nodes,
      edges: payload.edges ?? existing.edges,
      executionSettings: payload.executionSettings ?? existing.executionSettings,
      updatedAt: new Date().toISOString(),
      revision: revision + 1,
    };
    workflows[index] = updated;
    writeStore(workflows, [updated]);
    return materialize(updated);
  },

  /** DELETE /workflows/:id */
  remove(id: string): void {
    if (isBuiltinId(id)) {
      throw new DemoStoreError(
        403,
        "Built-in workflows cannot be deleted. Duplicate the workflow to create an editable copy."
      );
    }
    writeStore(
      readStore().filter((workflow) => workflow._id !== id),
      [],
      [id],
    );
  },

  /** POST /workflows/:id/duplicate */
  duplicate(id: string): WorkflowDescriptor {
    const source = this.get(id);
    if (!source) {
      throw new DemoStoreError(404, "Workflow not found");
    }
    return this.create({
      name: `${source.name} Copy`,
      description: source.description,
      nodes: source.nodes,
      edges: source.edges,
      executionSettings: source.executionSettings,
      rawSource: source.rawSource ?? null,
      importWarnings: source.importWarnings ?? [],
      originType: "imported",
      sourceFormat: source.origin?.sourceFormat ?? "visual",
      sourceKey: source.origin?.sourceKey ?? id,
    });
  },
};

/** Carries an HTTP-like status so the demo API client can mimic axios errors. */
export class DemoStoreError extends Error {
  status: number;
  /** More of the response body, as the backend sends it (e.g. a 409's revision). */
  details?: Record<string, unknown>;
  constructor(
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DemoStoreError";
    this.status = status;
    this.details = details;
  }
}
