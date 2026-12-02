import { treeSchema, type TreeData } from "./types";

/**
 * Browser-only persistence. The tree lives in IndexedDB on this device and nowhere else; nothing in
 * this module touches the network. If IndexedDB is unavailable (some private modes) the app keeps
 * working from memory and says so. A tiny wrapper is used (instead of a library) so the connection
 * can be closed before the database is deleted, which a delete would otherwise wait on forever.
 */

const DB = "family-tree-demo";
const STORE = "tree";
const KEY = "current";

let conn: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  conn ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => {
      const db = req.result;
      // If another tab deletes the database, let go of it.
      db.onversionchange = () => {
        db.close();
        conn = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  }).catch((e) => {
    conn = null;
    throw e;
  });
  return conn;
}

function request<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const r = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(r.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      }),
  );
}

export async function loadTree(): Promise<{ tree: TreeData | null; persistent: boolean }> {
  try {
    const raw = await request("readonly", (s) => s.get(KEY));
    if (raw === undefined) return { tree: null, persistent: true };
    const parsed = treeSchema.safeParse(raw);
    return { tree: parsed.success ? parsed.data : null, persistent: true };
  } catch {
    return { tree: null, persistent: false };
  }
}

export async function saveTree(tree: TreeData): Promise<boolean> {
  try {
    await request("readwrite", (s) => s.put(tree, KEY));
    return true;
  } catch {
    return false;
  }
}

/** Deletes everything this app stored in the browser: the database itself, plus any legacy keys. */
export async function clearAllStoredData(): Promise<void> {
  try {
    const db = await conn;
    db?.close();
  } catch {
    /* never opened */
  }
  conn = null;
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(DB);
      req.onsuccess = req.onerror = () => resolve();
      // Another tab still has it open; it closes on versionchange, so the delete completes shortly.
      req.onblocked = () => setTimeout(resolve, 500);
    } catch {
      resolve();
    }
  });
  try {
    for (const k of Object.keys(localStorage))
      if (k.startsWith("family-tree")) localStorage.removeItem(k);
  } catch {
    /* storage blocked */
  }
}
