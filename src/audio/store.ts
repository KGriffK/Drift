// User-imported audio, kept in the browser's IndexedDB. Nothing leaves the device.

const DB_NAME = 'drift';
const STORE = 'clips';

export interface StoredClip {
  id: string;
  name: string;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const saveClip = (clip: StoredClip) => run('readwrite', (s) => s.put(clip));
export const removeClip = (id: string) => run('readwrite', (s) => s.delete(id));
export const getClip = (id: string) => run<StoredClip | undefined>('readonly', (s) => s.get(id));

export async function listClips(): Promise<StoredClip[]> {
  try {
    return await run<StoredClip[]>('readonly', (s) => s.getAll());
  } catch {
    return [];
  }
}
