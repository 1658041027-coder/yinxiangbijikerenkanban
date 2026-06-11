import { getDb } from './database.js';
import { findAllJumpHintsInKnowledgeFile } from './knowledgeFileText.js';
import type { LocalSearchHit } from './localSearch.js';
import { parseSearchTokens } from './searchQuery.js';
import type { SearchJumpHint, SearchJumpHintMatch } from './textSections.js';

const MAX_EXPANDED_HITS = 80;
const MAX_LOCATIONS_PER_FILE = 30;

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pickSnippet(text: string, token: string, radius = 80) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  const lower = normalized.toLowerCase();
  const needle = token.toLowerCase();
  const idx = lower.indexOf(needle);
  if (idx < 0) return normalized.slice(0, 200);
  const start = Math.max(0, idx - radius);
  const end = Math.min(normalized.length, idx + token.length + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < normalized.length ? '…' : '';
  return `${prefix}${normalized.slice(start, end)}${suffix}`;
}

function highlightSnippet(snippet: string, tokens: string[]) {
  if (!snippet || !tokens.length) return escapeHtml(snippet);
  let html = escapeHtml(snippet);
  for (const token of tokens) {
    const re = new RegExp(escapeRegExp(token), 'gi');
    html = html.replace(re, (m) => `<mark>${m}</mark>`);
  }
  return html;
}

function applyJumpHint(hit: LocalSearchHit, hint: SearchJumpHint): LocalSearchHit {
  return {
    ...hit,
    page_number: hint.page_number ?? hit.page_number,
    chapter_index: hint.chapter_index ?? hit.chapter_index,
    sheet_name: hint.sheet_name ?? hit.sheet_name,
    cell_ref: hint.cell_ref ?? hit.cell_ref,
    row_index: hint.row_index ?? hit.row_index,
    col_index: hint.col_index ?? hit.col_index,
  };
}

function formatLocationTitle(baseTitle: string, hint: SearchJumpHint, token: string) {
  if (hint.page_number) return `${baseTitle} · 第 ${hint.page_number} 页 · 「${token}」`;
  if (hint.chapter_index != null) return `${baseTitle} · 第 ${hint.chapter_index + 1} 章 · 「${token}」`;
  if (hint.cell_ref && hint.sheet_name) {
    return `${baseTitle} · ${hint.sheet_name}!${hint.cell_ref} · 「${token}」`;
  }
  if (hint.cell_ref) return `${baseTitle} · ${hint.cell_ref} · 「${token}」`;
  return `${baseTitle} · 「${token}」`;
}

function locationKey(hint: SearchJumpHint, token: string) {
  return [
    token,
    hint.page_number ?? '',
    hint.chapter_index ?? '',
    hint.sheet_name ?? '',
    hint.cell_ref ?? '',
    hint.row_index ?? '',
    hint.col_index ?? '',
  ].join('|');
}

function expandKnowledgeFileHit(hit: LocalSearchHit, keyword: string, tokens: string[]): LocalSearchHit[] {
  const db = getDb();
  const row = db.prepare('SELECT file_path FROM knowledge_items WHERE id = ?').get(hit.doc_id) as
    | { file_path?: string }
    | undefined;
  const filePath = (row?.file_path || '').trim();
  if (!filePath) return [hit];

  const matches = findAllJumpHintsInKnowledgeFile(hit.doc_id, filePath, keyword);
  if (!matches.length) return [hit];

  const seen = new Set<string>();
  const expanded: LocalSearchHit[] = [];
  for (const match of matches) {
    if (expanded.length >= MAX_LOCATIONS_PER_FILE) break;
    const key = locationKey(match, match.matched_token);
    if (seen.has(key)) continue;
    seen.add(key);

    const { matched_token, snippet_text, ...hint } = match;
    const snippetSource = pickSnippet(snippet_text || hit.content || hit.title, matched_token);
    const locId = `${hit.doc_id}:${key}`;
    expanded.push({
      ...applyJumpHint(hit, hint),
      id: `${hit.doc_type}:${locId}`,
      title: formatLocationTitle(hit.title, hint, matched_token),
      snippet: snippetSource,
      highlightHtml: highlightSnippet(snippetSource, [matched_token, ...tokens]),
      matched_keyword: matched_token,
    });
  }
  return expanded;
}

export function enrichSearchHitsWithJumpTarget(hits: LocalSearchHit[], keyword: string): LocalSearchHit[] {
  const tokens = parseSearchTokens(keyword);
  if (!tokens.length) return hits;

  const out: LocalSearchHit[] = [];
  for (const hit of hits) {
    if (hit.doc_type === 'knowledge_file') {
      out.push(...expandKnowledgeFileHit(hit, keyword, tokens));
      continue;
    }
    if (hit.doc_type === 'knowledge' && tokens.length > 1) {
      const hay = `${hit.title} ${hit.content}`.toLowerCase();
      const snippetSource = pickSnippet(
        hit.content || hit.title,
        tokens.find((t) => hay.includes(t.toLowerCase())) || tokens[0],
      );
      out.push({
        ...hit,
        snippet: snippetSource,
        highlightHtml: highlightSnippet(snippetSource, tokens),
      });
      continue;
    }
    out.push({
      ...hit,
      highlightHtml: highlightSnippet(hit.snippet, tokens),
    });
  }

  return out.slice(0, MAX_EXPANDED_HITS);
}

/** @deprecated use enrichSearchHitsWithJumpTarget */
export function enrichSearchHitsWithPageNumber(hits: LocalSearchHit[], keyword: string): LocalSearchHit[] {
  return enrichSearchHitsWithJumpTarget(hits, keyword);
}
