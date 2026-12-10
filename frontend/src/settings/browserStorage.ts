// What N-WAVE keeps in this browser, and clearing it all.
//
// The page may share its origin with other sites (e.g. on GitHub Pages), so
// only N-WAVE's own entries are removed, never the whole origin's storage.

/** The IndexedDB database the browser demo keeps its workflows in (demoStore). */
export const DEMO_DATABASE = "nwave-demo";

const isOwnKey = (key: string): boolean =>
  key.startsWith("nwave") || key.startsWith("panel-size-") || key === "executionSettings";

const removeOwnKeys = (storage: Storage): void => {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key !== null && isOwnKey(key)) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
};

const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      resolve();
      return;
    }
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    // Another N-WAVE tab holds the database open: it is deleted once that closes.
    request.onblocked = () => resolve();
  });

/** Removes everything N-WAVE stored in this browser (localStorage, sessionStorage, IndexedDB). */
export const clearBrowserStorage = async (): Promise<void> => {
  removeOwnKeys(localStorage);
  removeOwnKeys(sessionStorage);
  await deleteDatabase(DEMO_DATABASE);
};
