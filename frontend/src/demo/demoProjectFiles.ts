// The demo's project files (see api/projectFiles.ts), in IndexedDB: they can
// be tens of MB, more than localStorage takes. Without IndexedDB they are
// kept for the page's lifetime only.

interface StoredFile {
  key: string;
  workflowId: string;
  path: string;
  content: Uint8Array;
}

const DB_NAME = "nwave-demo-project-files";
const STORE = "files";
const keyOf = (workflowId: string, path: string) => `${workflowId}\n${path}`;

const memory = new Map<string, StoredFile>();

let db: Promise<IDBDatabase> | null = null;
const openDb = (): Promise<IDBDatabase> => {
  db ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "key" });
      store.createIndex("workflowId", "workflowId");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return db;
};

const done = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });

const hasIndexedDb = () => typeof indexedDB !== "undefined";

const filesOf = async (workflowId: string): Promise<StoredFile[]> => {
  if (!hasIndexedDb()) return [...memory.values()].filter((file) => file.workflowId === workflowId);
  const transaction = (await openDb()).transaction(STORE, "readonly");
  const request = transaction.objectStore(STORE).index("workflowId").getAll(workflowId);
  await done(transaction);
  return request.result as StoredFile[];
};

const removeAll = async (workflowId: string): Promise<void> => {
  if (!hasIndexedDb()) {
    for (const [key, file] of memory) if (file.workflowId === workflowId) memory.delete(key);
    return;
  }
  const keys = (await filesOf(workflowId)).map((file) => file.key);
  if (keys.length === 0) return;
  const transaction = (await openDb()).transaction(STORE, "readwrite");
  const store = transaction.objectStore(STORE);
  for (const key of keys) store.delete(key);
  await done(transaction);
};

const saveAll = async (workflowId: string, files: Record<string, Uint8Array>): Promise<void> => {
  const records = Object.entries(files).map(([path, content]) => ({
    key: keyOf(workflowId, path),
    workflowId,
    path,
    content,
  }));
  if (!hasIndexedDb()) {
    for (const record of records) memory.set(record.key, record);
    return;
  }
  const transaction = (await openDb()).transaction(STORE, "readwrite");
  const store = transaction.objectStore(STORE);
  for (const record of records) store.put(record);
  await done(transaction);
};

export const demoProjectFiles = {
  list: async (workflowId: string) =>
    (await filesOf(workflowId))
      .map((file) => ({ path: file.path, bytes: file.content.byteLength }))
      .sort((a, b) => a.path.localeCompare(b.path)),
  read: async (workflowId: string): Promise<Record<string, Uint8Array>> =>
    Object.fromEntries((await filesOf(workflowId)).map((file) => [file.path, file.content])),
  save: saveAll,
  remove: removeAll,
  /** Removes one file; false when there is no such file. */
  removeOne: async (workflowId: string, path: string): Promise<boolean> => {
    const key = keyOf(workflowId, path);
    if (!hasIndexedDb()) return memory.delete(key);
    if (!(await filesOf(workflowId)).some((file) => file.key === key)) return false;
    const transaction = (await openDb()).transaction(STORE, "readwrite");
    transaction.objectStore(STORE).delete(key);
    await done(transaction);
    return true;
  },
  /** Gives a copy of a workflow the same files. */
  copy: async (fromId: string, toId: string): Promise<void> => {
    const files = await demoProjectFiles.read(fromId);
    if (Object.keys(files).length > 0) await saveAll(toId, files);
  },
};
