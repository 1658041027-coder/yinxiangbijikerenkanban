import { matchesAllSearchTokens, parseSearchTokens } from '@/lib/searchQuery';

export type SearchDocument = {
  id: string;
  doc_id: string;
  doc_type: string;
  title: string;
  content: string;
  folder_id?: string;
  project_id?: string;
  module_id?: string;
};

export type SearchHit = SearchDocument & {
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

type SearchableState = {
  importantNotes: Array<Record<string, string>>;
  tasks: Array<Record<string, string>>;
  todos: Array<Record<string, string>>;
  meetings: Array<Record<string, string>>;
  problems: Array<Record<string, string>>;
  knowledgeItems: Array<Record<string, string>>;
  projectNotes: Array<Record<string, string>>;
  projects: Array<Record<string, string>>;
  modules: Array<Record<string, string>>;
  moduleRows: Array<Record<string, string>>;
  quiz: Array<Record<string, string>>;
};

export function buildSearchDocuments(
  state: SearchableState,
  ebookTexts?: Map<string, string>,
): SearchDocument[] {
  const docs: SearchDocument[] = [
    ...state.importantNotes.map((r) => doc('important_note', r.id, r.event || '重要记事', [r.location, r.event, r.remark, r.memo])),
    ...state.tasks.map((r) => doc('task', r.id, r.description || '任务', [r.description, r.result, r.remark, r.memo])),
    ...state.todos.map((r) => doc('todo', r.id, r.title || '待办', [r.title, r.remark, r.memo])),
    ...state.meetings.map((r) => doc('meeting', r.id, r.title || '会议', [r.title, r.participants, stripHtml(r.summary || ''), r.memo])),
    ...state.problems.map((r) => doc('problem', r.id, r.project_name || '问题', [r.description, r.measures, r.remark])),
    ...state.knowledgeItems.map((r) => doc(
      r.item_type === 'file' ? 'knowledge_file' : 'knowledge',
      r.id,
      r.title || '知识库',
      [r.title, extractKnowledgeSearchText(r, ebookTexts?.get(r.id))],
      { folder_id: r.folder_id || '' },
    )),
    ...state.projectNotes.map((r) => doc('project_note', r.id, r.title || '项目笔记', [r.title, stripHtml(r.content_html || '')], { project_id: r.project_id || '' })),
    ...state.quiz.map((r) => doc('quiz', r.id, r.stem || '题目', [r.stem, r.options_json, r.answer])),
  ];

  for (const row of state.moduleRows) {
    const mod = state.modules.find((m) => m.id === row.module_id);
    const data = parseModuleRow(row);
    const title = data['材料名称'] || data['问题描述'] || data['单位工程名称'] || mod?.name || '台账行';
    docs.push(doc('ledger_row', row.id, String(title), Object.values(data), {
      project_id: mod?.project_id || '',
      module_id: row.module_id || '',
    }));
  }

  return docs;
}

export function searchDocuments(docs: SearchDocument[], q: string, limit = 50): SearchHit[] {
  const keyword = q.trim();
  if (!keyword) return [];

  const tokens = parseSearchTokens(keyword);
  const hits: SearchHit[] = [];
  for (const item of docs) {
    const title = item.title || '';
    const content = item.content || '';
    const hay = `${title} ${content}`;
    if (!matchesAllSearchTokens(hay, tokens)) continue;
    const snippetToken = tokens.find((t) => hay.toLowerCase().includes(t.toLowerCase())) || tokens[0];
    const snippetSource = pickSnippet(content || title, snippetToken);
    hits.push({
      ...item,
      snippet: snippetSource,
      highlightHtml: highlightSnippet(snippetSource, tokens),
    });
    if (hits.length >= limit) break;
  }

  hits.sort((a, b) => {
    const lower = tokens[0]?.toLowerCase() || '';
    const aTitle = a.title.toLowerCase().includes(lower) ? 1 : 0;
    const bTitle = b.title.toLowerCase().includes(lower) ? 1 : 0;
    return bTitle - aTitle;
  });

  return hits;
}

const KNOWLEDGE_DOC_TYPES = new Set(['knowledge', 'knowledge_file']);

export function searchKnowledgeDocuments(docs: SearchDocument[], q: string, limit = 50): SearchHit[] {
  return searchDocuments(
    docs.filter((doc) => KNOWLEDGE_DOC_TYPES.has(doc.doc_type)),
    q,
    limit,
  );
}

export function normalizeSearchHit(raw: Record<string, unknown>, keyword: string): SearchHit {
  const title = String(raw.title || raw.doc_type || '');
  const content = String(raw.content || '');
  const tokens = parseSearchTokens(keyword);
  const matched = raw.matched_keyword ? String(raw.matched_keyword) : '';
  const snippetKey = matched || tokens[0] || keyword;
  const highlight = raw.highlight as Record<string, string[]> | undefined;
  const snippetFromEs = highlight?.content?.[0] || highlight?.title?.[0];
  const snippetSource = snippetFromEs
    ? stripHtml(snippetFromEs)
    : pickSnippet(content || title, snippetKey);
  const highlightTokens = matched ? [matched, ...tokens] : tokens.length ? tokens : [keyword];
  return {
    id: String(raw.id || `${raw.doc_type}:${raw.doc_id}`),
    doc_id: String(raw.doc_id || ''),
    doc_type: String(raw.doc_type || ''),
    title,
    content,
    folder_id: raw.folder_id ? String(raw.folder_id) : undefined,
    project_id: raw.project_id ? String(raw.project_id) : undefined,
    module_id: raw.module_id ? String(raw.module_id) : undefined,
    snippet: snippetSource,
    highlightHtml: highlightSnippet(snippetSource, highlightTokens),
    page_number: raw.page_number != null ? Number(raw.page_number) : undefined,
    chapter_index: raw.chapter_index != null ? Number(raw.chapter_index) : undefined,
    sheet_name: raw.sheet_name ? String(raw.sheet_name) : undefined,
    cell_ref: raw.cell_ref ? String(raw.cell_ref) : undefined,
    row_index: raw.row_index != null ? Number(raw.row_index) : undefined,
    col_index: raw.col_index != null ? Number(raw.col_index) : undefined,
    matched_keyword: raw.matched_keyword ? String(raw.matched_keyword) : undefined,
  };
}

function doc(
  docType: string,
  docId: string,
  title: string,
  parts: Array<string | undefined>,
  extra: Partial<SearchDocument> = {},
): SearchDocument {
  return {
    id: `${docType}:${docId}`,
    doc_id: docId,
    doc_type: docType,
    title: title.trim(),
    content: parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(),
    ...extra,
  };
}

function parseModuleRow(row: Record<string, string>) {
  try {
    return JSON.parse(row.data_json || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export function extractKnowledgeSearchText(item: Record<string, string>, ebookText = '') {
  if (ebookText.trim()) return ebookText.trim();
  const html = item.content_html || '';
  const preMatch = html.match(/<pre[^>]*class="[^"]*excel-search-text[^"]*"[^>]*>([\s\S]*?)<\/pre>/i);
  if (preMatch?.[1]) {
    return decodeHtmlEntities(preMatch[1]).replace(/\s+/g, ' ').trim();
  }
  const wordPreMatch = html.match(/<pre[^>]*class="[^"]*word-search-text[^"]*"[^>]*>([\s\S]*?)<\/pre>/i);
  if (wordPreMatch?.[1]) {
    return decodeHtmlEntities(wordPreMatch[1]).replace(/\s+/g, ' ').trim();
  }
  return stripHtml(html);
}

function decodeHtmlEntities(text: string) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export function stripHtml(html: string) {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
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
