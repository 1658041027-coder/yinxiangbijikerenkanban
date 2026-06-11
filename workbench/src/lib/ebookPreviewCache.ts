import { isUsefulEbookHtml, extractSearchTextFromEbookHtml } from '@/lib/ebookPreview';
import {
  isMobiFamilyExt,
  loadEbookFileForItem,
  normalizeKnowledgeExt,
  shouldUseMobiFaithfulPreview,
  type KnowledgeItemRow,
} from '@/lib/knowledgeFilePreview';
import { setEbookSearchText } from '@/lib/ebookSearchIndex';

const DB_NAME = 'personal-workbench-ebook-preview-cache';
const STORE_NAME = 'html';
const DB_VERSION = 1;

type CacheRecord = {
  html: string;
  builtAt: number;
};

const memory = new Map<string, string>();

/** 条目或文件变更后 token 变化，自动失效旧缓存（含 fileSize 对齐 epub-reader file_signature） */
export function ebookPreviewCacheToken(item: KnowledgeItemRow, fileSize = 0) {
  const ext = normalizeKnowledgeExt(item);
  return [item.id, item.file_path || '', item.updated_at || '', ext, item.title || '', String(fileSize)].join('\0');
}

export function shouldCacheEbookFaithfulPreview(item: KnowledgeItemRow) {
  return shouldUseMobiFaithfulPreview(item) || isMobiFamilyExt(normalizeKnowledgeExt(item));
}

function memoryKeysForItem(itemId: string) {
  const prefix = `${itemId}\0`;
  return [...memory.keys()].filter((k) => k.startsWith(prefix));
}

export function peekCachedEbookPreviewHtml(item: KnowledgeItemRow, fileSize = 0) {
  if (!shouldCacheEbookFaithfulPreview(item)) return undefined;
  const direct = memory.get(ebookPreviewCacheToken(item, fileSize));
  if (direct) return direct;
  for (const key of memoryKeysForItem(item.id)) {
    const html = memory.get(key);
    if (html) return html;
  }
  return undefined;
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

async function idbGet(token: string): Promise<CacheRecord | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => db.close();
    const req = tx.objectStore(STORE_NAME).get(token);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve((req.result as CacheRecord | undefined) ?? null);
  });
}

async function idbPut(token: string, record: CacheRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.objectStore(STORE_NAME).put(record, token);
  });
}

async function idbDeleteByItemPrefix(itemId: string): Promise<void> {
  const prefix = `${itemId}\0`;
  const db = await openDb();
  return new Promise((resolve, reject) => {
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
      const key = String(cursor.key);
      if (key.startsWith(prefix)) cursor.delete();
      cursor.continue();
    };
  });
}

export async function getCachedEbookPreviewHtml(
  item: KnowledgeItemRow,
  fileSize = 0,
): Promise<string | null> {
  if (!shouldCacheEbookFaithfulPreview(item)) return null;
  const peeked = peekCachedEbookPreviewHtml(item, fileSize);
  if (peeked) return peeked;
  const token = ebookPreviewCacheToken(item, fileSize);
  try {
    const rec = await idbGet(token);
    if (rec?.html && isUsefulEbookHtml(rec.html)) {
      memory.set(token, rec.html);
      return rec.html;
    }
    for (const key of memoryKeysForItem(item.id)) {
      const rec2 = await idbGet(key);
      if (rec2?.html && isUsefulEbookHtml(rec2.html)) {
        memory.set(key, rec2.html);
        return rec2.html;
      }
    }
  } catch (err) {
    console.warn('[ebook-preview-cache] read failed', err);
  }
  return null;
}

export async function setCachedEbookPreviewHtml(
  item: KnowledgeItemRow,
  html: string,
  fileSize = 0,
): Promise<void> {
  if (!shouldCacheEbookFaithfulPreview(item) || !isUsefulEbookHtml(html)) return;
  const token = ebookPreviewCacheToken(item, fileSize);
  memory.set(token, html);
  try {
    await idbPut(token, { html, builtAt: Date.now() });
  } catch (err) {
    console.warn('[ebook-preview-cache] write failed', err);
  }
  const searchText = extractSearchTextFromEbookHtml(html);
  if (searchText.length >= 80) {
    void setEbookSearchText(item, searchText, fileSize);
  }
}

export async function deleteEbookPreviewCacheForItem(itemId: string): Promise<void> {
  for (const key of memory.keys()) {
    if (key.startsWith(`${itemId}\0`)) memory.delete(key);
  }
  try {
    await idbDeleteByItemPrefix(itemId);
  } catch (err) {
    console.warn('[ebook-preview-cache] delete failed', err);
  }
}

const warmInFlight = new Map<string, Promise<void>>();

/** 导入或替换文件后后台预解析，首次打开预览可直接读缓存 */
export function warmEbookPreviewCache(item: KnowledgeItemRow): void {
  if (!shouldCacheEbookFaithfulPreview(item)) return;
  if (!(item.file_path || '').trim()) return;
  const token = ebookPreviewCacheToken(item);
  if (memory.has(token)) return;
  if (warmInFlight.has(token)) return;

  const job = (async () => {
    const file = await loadEbookFileForItem(item);
    if (await getCachedEbookPreviewHtml(item, file.size)) return;
    const { buildEbookPreviewHtml } = await import('@/lib/ebookPreview');
    const html = await buildEbookPreviewHtml(file);
    await setCachedEbookPreviewHtml(item, html, file.size);
  })().catch((err) => {
    console.warn('[ebook-preview-cache] warm failed', item.title, err);
  }).finally(() => {
    warmInFlight.delete(token);
  });

  warmInFlight.set(token, job);
}
