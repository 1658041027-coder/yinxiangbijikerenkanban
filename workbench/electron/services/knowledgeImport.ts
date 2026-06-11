import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from './database.js';
import { getFilesDir } from './paths.js';
import { buildFilePreviewHtml } from './knowledgePreview.js';
import { stripHtml } from './extract.js';
import { indexDocument } from './search.js';
import { extractAndCacheKnowledgeFileText } from './knowledgeFileText.js';

function nowIso() {
  return new Date().toISOString();
}

/** 扫描版 PDF：后台 OCR，完成后更新搜索索引 */
async function backgroundOcrKnowledgePdf(
  itemId: string,
  filePath: string,
  title: string,
  folderId?: string,
) {
  try {
    const text = await extractAndCacheKnowledgeFileText(itemId, filePath, { forceOcr: true });
    if (!text) return;
    indexDocument({
      doc_id: itemId,
      doc_type: 'knowledge_file',
      title,
      content: text,
      folder_id: folderId,
    });
    console.log(`[knowledge-import] OCR indexed ${itemId}, chars=${text.length}`);
  } catch (err) {
    console.warn('[knowledge-import] background OCR failed', filePath, err);
  }
}

export async function importKnowledgeFileFromPath(src: string, folderId?: string): Promise<string | null> {
  const normalized = (src || '').trim();
  if (!normalized || !fs.existsSync(normalized)) return null;

  const filesDir = getFilesDir();
  const db = getDb();
  const ts = nowIso();
  const base = path.basename(normalized);
  const dest = path.join(filesDir, `${uuidv4()}_${base}`);
  fs.copyFileSync(normalized, dest);

  const id = uuidv4();
  const ext = path.extname(base).toLowerCase();
  let contentHtml = '';
  try {
    contentHtml = await buildFilePreviewHtml(dest);
  } catch {
    /* preview optional */
  }

  try {
    const text = ext === '.pdf' ? '' : await extractAndCacheKnowledgeFileText(id, dest);
    indexDocument({
      doc_id: id,
      doc_type: 'knowledge_file',
      title: base,
      content: text || stripHtml(contentHtml),
      folder_id: folderId,
    });
  } catch (err) {
    console.warn('[knowledge-import] index text failed', dest, err);
  }

  db.prepare(
    'INSERT INTO knowledge_items (id, folder_id, title, item_type, content_html, file_path, file_ext, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
  ).run(id, folderId || null, base, 'file', contentHtml, dest, ext, ts, ts);

  return id;
}

export async function importKnowledgeFilesFromPaths(paths: string[], folderId?: string) {
  const ids: string[] = [];
  for (const src of paths) {
    const id = await importKnowledgeFileFromPath(src, folderId);
    if (id) ids.push(id);
  }
  return { imported: ids.length, ids };
}

export async function replaceKnowledgeItemFileFromPath(itemId: string, sourcePath: string) {
  const normalized = (sourcePath || '').trim();
  if (!normalized || !fs.existsSync(normalized)) {
    return { ok: false as const, error: '替换文件不存在' };
  }

  const db = getDb();
  const item = db.prepare('SELECT * FROM knowledge_items WHERE id = ?').get(itemId) as {
    file_path?: string;
    folder_id?: string;
  } | undefined;
  if (!item) return { ok: false as const, error: '条目不存在' };

  const base = path.basename(normalized);
  const dest = path.join(getFilesDir(), `${uuidv4()}_${base}`);
  fs.copyFileSync(normalized, dest);

  const oldPath = item.file_path || '';
  if (oldPath && fs.existsSync(oldPath) && oldPath !== dest) {
    try {
      fs.unlinkSync(oldPath);
    } catch {
      /* ignore */
    }
  }

  const ext = path.extname(base).toLowerCase();
  const ts = nowIso();
  let contentHtml = '';
  try {
    contentHtml = await buildFilePreviewHtml(dest);
  } catch {
    /* preview optional */
  }

  try {
    const text = ext === '.pdf' ? '' : await extractAndCacheKnowledgeFileText(itemId, dest);
    indexDocument({
      doc_id: itemId,
      doc_type: 'knowledge_file',
      title: base,
      content: text || stripHtml(contentHtml),
      folder_id: item.folder_id,
    });
  } catch (err) {
    console.warn('[knowledge-import] replace index failed', dest, err);
  }

  db.prepare(
    'UPDATE knowledge_items SET title = ?, file_path = ?, file_ext = ?, content_html = ?, updated_at = ? WHERE id = ?',
  ).run(base, dest, ext, contentHtml, ts, itemId);

  return { ok: true as const, id: itemId, filePath: dest, fileExt: ext, title: base, contentHtml, updatedAt: ts };
}
