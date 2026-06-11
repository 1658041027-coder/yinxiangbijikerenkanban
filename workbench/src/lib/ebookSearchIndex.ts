import {
  buildEbookSearchText,
  extractSearchTextFromEbookHtml,
  isMobiQuickPreviewHtml,
} from '@/lib/ebookPreview';
import { getCachedEbookPreviewHtml } from '@/lib/ebookPreviewCache';
import {
  isEbookExt,
  isLikelyEbookKnowledgeItem,
  isMobiFamilyExt,
  loadEbookFileForItem,
  normalizeKnowledgeExt,
  shouldUseEpubNativeViewer,
  type KnowledgeItemRow,
} from '@/lib/knowledgeFilePreview';

const DB_NAME = 'personal-workbench-ebook-search-index';
const STORE_NAME = 'text';
const DB_VERSION = 1;

type SearchRecord = {
  text: string;
  builtAt: number;
};

const memory = new Map<string, string>();
const indexInFlight = new Map<string, Promise<string>>();

export function ebookSearchIndexKey(item: KnowledgeItemRow, fileSize = 0) {
  const ext = normalizeKnowledgeExt(item);
  return [item.id, item.file_path || '', item.updated_at || '', ext, String(fileSize)].join('\0');
}

export function isKnowledgeEbookItem(item: KnowledgeItemRow) {
  const ext = normalizeKnowledgeExt(item);
  if (isEbookExt(ext) || isMobiFamilyExt(ext)) return true;
  if (shouldUseEpubNativeViewer(item)) return true;
  return isLikelyEbookKnowledgeItem(item) && Boolean((item.file_path || '').trim());
}

export { extractSearchTextFromEbookHtml } from '@/lib/ebookPreview';

export function peekEbookSearchText(item: KnowledgeItemRow, fileSize = 0) {
  const direct = memory.get(ebookSearchIndexKey(item, fileSize));
  if (direct) return direct;
  for (const [key, text] of memory) {
    if (key.startsWith(`${item.id}\0`)) return text;
  }
  return '';
}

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

async function idbGet(key: string): Promise<SearchRecord | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => db.close();
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve((req.result as SearchRecord | undefined) ?? null);
  });
}

async function idbPut(key: string, record: SearchRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.objectStore(STORE_NAME).put(record, key);
  });
}

export async function getEbookSearchText(item: KnowledgeItemRow, fileSize = 0): Promise<string> {
  const peeked = peekEbookSearchText(item, fileSize);
  if (peeked) return peeked;
  const key = ebookSearchIndexKey(item, fileSize);
  try {
    const rec = await idbGet(key);
    if (rec?.text) {
      memory.set(key, rec.text);
      return rec.text;
    }
  } catch (err) {
    console.warn('[ebook-search-index] read failed', err);
  }
  return '';
}

export async function setEbookSearchText(
  item: KnowledgeItemRow,
  text: string,
  fileSize = 0,
): Promise<void> {
  const trimmed = text.replace(/\s+/g, ' ').trim().slice(0, 500_000);
  if (trimmed.length < 20) return;
  const key = ebookSearchIndexKey(item, fileSize);
  memory.set(key, trimmed);
  try {
    await idbPut(key, { text: trimmed, builtAt: Date.now() });
  } catch (err) {
    console.warn('[ebook-search-index] write failed', err);
  }
}

export async function deleteEbookSearchIndexForItem(itemId: string): Promise<void> {
  for (const key of memory.keys()) {
    if (key.startsWith(`${itemId}\0`)) memory.delete(key);
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    const req = store.openCursor();
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      if (String(cursor.key).startsWith(`${itemId}\0`)) cursor.delete();
      cursor.continue();
    };
  });
}

export async function indexKnowledgeEbookSearch(item: KnowledgeItemRow): Promise<string> {
  if (!isKnowledgeEbookItem(item) || !(item.file_path || '').trim()) return '';

  const inflightKey = `${item.id}:${item.updated_at || ''}:${item.file_path || ''}`;
  const existing = indexInFlight.get(inflightKey);
  if (existing) return existing;

  const job = (async () => {
    const file = await loadEbookFileForItem(item);
    const cachedText = peekEbookSearchText(item, file.size)
      || await getEbookSearchText(item, file.size);
    if (cachedText.length >= 80) return cachedText;

    const previewHtml = await getCachedEbookPreviewHtml(item, file.size);
    if (previewHtml && !isMobiQuickPreviewHtml(previewHtml)) {
      const fromHtml = extractSearchTextFromEbookHtml(previewHtml);
      if (fromHtml.length >= 80) {
        await setEbookSearchText(item, fromHtml, file.size);
        return fromHtml;
      }
    }

    const text = await buildEbookSearchText(file);
    if (text.trim().length >= 80) {
      await setEbookSearchText(item, text, file.size);
    }
    return text;
  })().finally(() => {
    indexInFlight.delete(inflightKey);
  });

  indexInFlight.set(inflightKey, job);
  return job;
}

export async function ensureKnowledgeEbooksIndexed(
  items: KnowledgeItemRow[],
  concurrency = 3,
): Promise<void> {
  const pending = items.filter((item) => {
    if (!isKnowledgeEbookItem(item) || !(item.file_path || '').trim()) return false;
    return peekEbookSearchText(item).length < 80;
  });
  for (let i = 0; i < pending.length; i += concurrency) {
    await Promise.all(
      pending.slice(i, i + concurrency).map((item) => indexKnowledgeEbookSearch(item)),
    );
  }
}

export async function loadEbookSearchTextMap(
  items: KnowledgeItemRow[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const ebooks = items.filter(isKnowledgeEbookItem);
  await ensureKnowledgeEbooksIndexed(ebooks);
  for (const item of ebooks) {
    const text = peekEbookSearchText(item) || await getEbookSearchText(item);
    if (text) map.set(item.id, text);
  }
  return map;
}

export function warmEbookSearchIndex(item: KnowledgeItemRow): void {
  if (!isKnowledgeEbookItem(item) || !(item.file_path || '').trim()) return;
  if (peekEbookSearchText(item).length >= 80) return;
  void indexKnowledgeEbookSearch(item).catch((err) => {
    console.warn('[ebook-search-index] warm failed', item.title, err);
  });
}
