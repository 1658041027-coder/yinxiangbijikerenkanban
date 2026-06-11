import path from 'path';
import { flushDbSync, getDb, type DbWrapper } from './database.js';
import { buildAllSearchDocuments, type SearchDocument } from './searchDocuments.js';
import { extractAndCacheKnowledgeFileText } from './knowledgeFileText.js';
import { matchesAllSearchTokens, parseSearchTokens } from './searchQuery.js';

export type FtsSearchHit = SearchDocument & {
  snippet: string;
  highlightHtml: string;
};

/** sql.js 预编译包不含 FTS5 模块，使用普通表 + LIKE/扫描实现全文检索 */
const INDEX_TABLE = 'search_index';

let indexReady = false;
let rebuildInProgress = false;
let rebuildPromise: Promise<number> | null = null;

export function initFtsSchema(database: DbWrapper) {
  if (indexReady) return;
  database.exec(`
    CREATE TABLE IF NOT EXISTS ${INDEX_TABLE} (
      doc_key TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      doc_type TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      folder_id TEXT NOT NULL DEFAULT '',
      project_id TEXT NOT NULL DEFAULT '',
      module_id TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_search_index_title ON ${INDEX_TABLE}(title);
  `);

  database.exec(`
    CREATE TABLE IF NOT EXISTS knowledge_file_text (
      item_id TEXT PRIMARY KEY,
      file_path TEXT NOT NULL,
      file_mtime REAL NOT NULL DEFAULT 0,
      text_content TEXT NOT NULL DEFAULT '',
      text_pages_json TEXT,
      updated_at TEXT NOT NULL
    );
  `);
  indexReady = true;
}

export function getSearchIndexStatus() {
  return {
    ready: indexReady,
    count: getFtsDocumentCount(),
    rebuilding: rebuildInProgress,
  };
}

export function getFtsDocumentCount(): number {
  if (!indexReady) return 0;
  const row = getDb().prepare(`SELECT COUNT(*) AS c FROM ${INDEX_TABLE}`).get() as { c?: number };
  return Number(row?.c || 0);
}

export function upsertFtsDocument(doc: SearchDocument) {
  if (!indexReady) return;
  const db = getDb();
  db.prepare(`DELETE FROM ${INDEX_TABLE} WHERE doc_key = ?`).run(doc.id);
  db.prepare(`
    INSERT INTO ${INDEX_TABLE} (
      doc_key, doc_id, doc_type, title, content, folder_id, project_id, module_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    doc.id,
    doc.doc_id,
    doc.doc_type,
    doc.title || '',
    doc.content || '',
    doc.folder_id || '',
    doc.project_id || '',
    doc.module_id || '',
  );
}

export function removeFtsDocument(docType: string, docId: string) {
  if (!indexReady) return;
  getDb().prepare(`DELETE FROM ${INDEX_TABLE} WHERE doc_key = ?`).run(`${docType}:${docId}`);
}

export async function rebuildFtsIndex(): Promise<number> {
  if (!indexReady) return 0;
  if (rebuildPromise) return rebuildPromise;

  rebuildInProgress = true;
  rebuildPromise = (async () => {
    try {
      const db = getDb();
      const fileItems = db.prepare(`
        SELECT id, file_path FROM knowledge_items
        WHERE item_type = 'file' AND file_path IS NOT NULL AND file_path != ''
      `).all() as Array<{ id: string; file_path: string }>;
      for (const item of fileItems) {
        try {
          const ext = path.extname(item.file_path || '').toLowerCase();
          await extractAndCacheKnowledgeFileText(item.id, item.file_path, {
            forceOcr: ext === '.pdf',
          });
        } catch (err) {
          console.warn('[search-index] extract file text failed', item.file_path, err);
        }
      }

      db.exec(`DELETE FROM ${INDEX_TABLE}`);
      const docs = await buildAllSearchDocuments();
      const insert = db.prepare(`
        INSERT INTO ${INDEX_TABLE} (
          doc_key, doc_id, doc_type, title, content, folder_id, project_id, module_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      db.batch(() => {
        for (const item of docs) {
          insert.run(
            item.id,
            item.doc_id,
            item.doc_type,
            item.title || '',
            item.content || '',
            item.folder_id || '',
            item.project_id || '',
            item.module_id || '',
          );
        }
      });
      flushDbSync();
      console.log(`[search-index] indexed ${docs.length} documents`);
      return docs.length;
    } finally {
      rebuildInProgress = false;
      rebuildPromise = null;
    }
  })();

  return rebuildPromise;
}

function escapeLike(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function pickSnippet(text: string, keyword: string, radius = 80) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  const lower = normalized.toLowerCase();
  const idx = lower.indexOf(keyword.toLowerCase());
  if (idx < 0) return normalized.slice(0, 200);
  const start = Math.max(0, idx - radius);
  const end = Math.min(normalized.length, idx + keyword.length + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < normalized.length ? '…' : '';
  return `${prefix}${normalized.slice(start, end)}${suffix}`;
}

function highlightSnippet(snippet: string, keyword: string | string[]) {
  const tokens = Array.isArray(keyword) ? keyword : [keyword];
  if (!snippet || !tokens.length) return escapeHtml(snippet);
  let html = escapeHtml(snippet);
  for (const token of tokens) {
    if (!token) continue;
    const re = new RegExp(escapeRegExp(token), 'gi');
    html = html.replace(re, (m) => `<mark>${m}</mark>`);
  }
  return html;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rowToHit(row: Record<string, string>, keyword: string): FtsSearchHit {
  const tokens = parseSearchTokens(keyword);
  const content = row.content || '';
  const title = row.title || '';
  const hay = `${title} ${content}`;
  const snippetToken = tokens.find((t) => hay.toLowerCase().includes(t.toLowerCase())) || tokens[0] || keyword;
  const snippetSource = pickSnippet(content || title, snippetToken);
  return {
    id: row.doc_key,
    doc_id: row.doc_id,
    doc_type: row.doc_type,
    title,
    content,
    folder_id: row.folder_id || undefined,
    project_id: row.project_id || undefined,
    module_id: row.module_id || undefined,
    snippet: snippetSource,
    highlightHtml: highlightSnippet(snippetSource, tokens.length ? tokens : keyword),
  };
}

function scanIndex(keyword: string, limit: number, docTypes?: string[]) {
  const tokens = parseSearchTokens(keyword);
  const typeSet = docTypes?.length ? new Set(docTypes) : null;
  const rows = getDb().prepare(`
    SELECT doc_key, doc_id, doc_type, title, content, folder_id, project_id, module_id
    FROM ${INDEX_TABLE}
  `).all() as Array<Record<string, string>>;

  const hits: FtsSearchHit[] = [];
  for (const row of rows) {
    if (typeSet && !typeSet.has(row.doc_type)) continue;
    const hay = `${row.title || ''} ${row.content || ''}`;
    if (!matchesAllSearchTokens(hay, tokens)) continue;
    hits.push(rowToHit(row, keyword));
    if (hits.length >= limit) break;
  }

  hits.sort((a, b) => {
    const lower = tokens[0]?.toLowerCase() || '';
    const aTitle = a.title.toLowerCase().includes(lower) ? 1 : 0;
    const bTitle = b.title.toLowerCase().includes(lower) ? 1 : 0;
    return bTitle - aTitle;
  });

  return { hits, total: hits.length };
}

export function ftsSearchAll(q: string, limit = 50, docTypes?: string[]) {
  const keyword = q.trim();
  if (!keyword || !indexReady) {
    return { hits: [] as FtsSearchHit[], total: 0 };
  }

  const tokens = parseSearchTokens(keyword);
  const typeFilter = docTypes?.length
    ? ` AND doc_type IN (${docTypes.map(() => '?').join(', ')})`
    : '';
  const typeParams = docTypes?.length ? docTypes : [];

  const tokenClause = tokens
    .map(() => '(title LIKE ? ESCAPE \'\\\' OR content LIKE ? ESCAPE \'\\\')')
    .join(' AND ');
  const likeParams = tokens.flatMap((t) => {
    const like = `%${escapeLike(t)}%`;
    return [like, like];
  });

  try {
    const rows = getDb().prepare(`
      SELECT doc_key, doc_id, doc_type, title, content, folder_id, project_id, module_id
      FROM ${INDEX_TABLE}
      WHERE ${tokenClause}${typeFilter}
      LIMIT ?
    `).all(...[...likeParams, ...typeParams, limit * 3]) as Array<Record<string, string>>;

    const hits = rows
      .map((row) => rowToHit(row, keyword))
      .filter((hit) => matchesAllSearchTokens(`${hit.title} ${hit.content}`, tokens))
      .slice(0, limit);

    hits.sort((a, b) => {
      const lower = tokens[0]?.toLowerCase() || '';
      const aTitle = a.title.toLowerCase().includes(lower) ? 1 : 0;
      const bTitle = b.title.toLowerCase().includes(lower) ? 1 : 0;
      return bTitle - aTitle;
    });

    if (hits.length > 0) return { hits, total: hits.length };
    return scanIndex(keyword, limit, docTypes);
  } catch (err) {
    console.warn('[search-index] query failed, fallback scan', err);
    return scanIndex(keyword, limit, docTypes);
  }
}
