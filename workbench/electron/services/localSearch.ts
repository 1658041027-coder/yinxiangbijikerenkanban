import { buildAllSearchDocuments } from './searchDocuments.js';
import { ftsSearchAll, getFtsDocumentCount, rebuildFtsIndex } from './ftsIndex.js';
import { matchesAllSearchTokens, parseSearchTokens } from './searchQuery.js';

export type LocalSearchHit = {
  id: string;
  doc_id: string;
  doc_type: string;
  title: string;
  content: string;
  folder_id?: string;
  project_id?: string;
  module_id?: string;
  snippet: string;
  highlightHtml: string;
  page_number?: number;
  chapter_index?: number;
  sheet_name?: string;
  cell_ref?: string;
  row_index?: number;
  col_index?: number;
  matched_keyword?: string;
};

let rebuildPromise: Promise<number> | null = null;

export const KNOWLEDGE_SEARCH_DOC_TYPES = ['knowledge', 'knowledge_file'] as const;

async function ensureFtsPopulated() {
  if (getFtsDocumentCount() > 0) return;
  if (rebuildPromise) {
    await rebuildPromise;
    return;
  }
  rebuildPromise = rebuildFtsIndex().finally(() => {
    rebuildPromise = null;
  });
  await rebuildPromise;
}

export async function localSearchAll(q: string, limit = 50, docTypes?: string[]) {
  const keyword = q.trim();
  if (!keyword) {
    return { hits: [] as LocalSearchHit[], total: 0, esReady: false, local: true };
  }

  const tokens = parseSearchTokens(keyword);

  await ensureFtsPopulated();
  const fts = ftsSearchAll(keyword, limit, docTypes);
  if (fts.hits.length > 0) {
    return { hits: fts.hits, total: fts.total, esReady: false, local: true };
  }

  const typeSet = docTypes?.length ? new Set(docTypes) : null;
  const hits: LocalSearchHit[] = [];
  for (const item of await buildAllSearchDocuments()) {
    if (typeSet && !typeSet.has(item.doc_type)) continue;
    const hay = `${item.title} ${item.content}`;
    if (!matchesAllSearchTokens(hay, tokens)) continue;
    const snippetToken = tokens.find((t) => hay.toLowerCase().includes(t.toLowerCase())) || tokens[0];
    const snippetSource = pickSnippet(item.content || item.title, snippetToken);
    hits.push({
      ...item,
      snippet: snippetSource,
      highlightHtml: highlightSnippet(snippetSource, tokens),
    });
    if (hits.length >= limit) break;
  }

  hits.sort((a, b) => {
    const aTitle = a.title.toLowerCase().includes(keyword.toLowerCase()) ? 1 : 0;
    const bTitle = b.title.toLowerCase().includes(keyword.toLowerCase()) ? 1 : 0;
    return bTitle - aTitle;
  });

  return { hits, total: hits.length, esReady: false, local: true };
}

export async function localSearchKnowledge(q: string, limit = 50) {
  return localSearchAll(q, limit, [...KNOWLEDGE_SEARCH_DOC_TYPES]);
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
