const DB_NAME = 'personal-workbench-knowledge-blobs';
const STORE_NAME = 'files';
const DB_VERSION = 1;

export const KNOWLEDGE_BLOB_URL_PREFIX = 'workbench-blob://';

/** Above this size, web import stores the raw file in IndexedDB instead of a data: URL in localStorage. */
export const KNOWLEDGE_BLOB_SIZE_THRESHOLD = 256 * 1024;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
  });
}

export async function putKnowledgeBlob(itemId: string, file: File | Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.objectStore(STORE_NAME).put(file, itemId);
  });
}

export async function getKnowledgeBlob(itemId: string): Promise<Blob | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => db.close();
    const req = tx.objectStore(STORE_NAME).get(itemId);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
  });
}

export async function deleteKnowledgeBlob(itemId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.objectStore(STORE_NAME).delete(itemId);
  });
}

export function isKnowledgeBlobUrl(path: string) {
  return path.startsWith(KNOWLEDGE_BLOB_URL_PREFIX);
}

export function knowledgeBlobIdFromUrl(path: string) {
  return path.slice(KNOWLEDGE_BLOB_URL_PREFIX.length);
}
