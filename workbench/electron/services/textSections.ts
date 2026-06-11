import type { PdfPageText } from './pdfTextExtract.js';
import { parseSearchTokens } from './searchQuery.js';

export type TextSection =
  | { kind: 'page'; page: number; text: string }
  | { kind: 'chapter'; chapter: number; text: string }
  | { kind: 'cell'; sheet: string; row: number; col: number; ref: string; text: string };

export type SearchJumpHint = {
  page_number?: number;
  chapter_index?: number;
  sheet_name?: string;
  cell_ref?: string;
  row_index?: number;
  col_index?: number;
};

export type SearchJumpHintMatch = SearchJumpHint & {
  matched_token: string;
  snippet_text?: string;
};

export function pagesToSections(pages: PdfPageText[]): TextSection[] {
  return pages.map((p) => ({ kind: 'page', page: p.page, text: p.text || '' }));
}

function hintFromSection(section: TextSection): SearchJumpHint {
  if (section.kind === 'page') return { page_number: section.page };
  if (section.kind === 'chapter') return { chapter_index: section.chapter };
  return {
    sheet_name: section.sheet,
    cell_ref: section.ref,
    row_index: section.row,
    col_index: section.col,
  };
}

export function findAllJumpHintsInSections(sections: TextSection[], keyword: string): SearchJumpHintMatch[] {
  const tokens = parseSearchTokens(keyword);
  if (!tokens.length || !sections.length) return [];

  const results: SearchJumpHintMatch[] = [];
  for (const token of tokens) {
    const q = token.toLowerCase();
    for (const section of sections) {
      const text = section.text || '';
      if (!text.toLowerCase().includes(q)) continue;
      results.push({
        ...hintFromSection(section),
        matched_token: token,
        snippet_text: text,
      });
    }
  }
  return results;
}

export function findJumpHintInSections(sections: TextSection[], keyword: string): SearchJumpHint | null {
  const first = findAllJumpHintsInSections(sections, keyword)[0];
  if (!first) return null;
  const { matched_token: _t, snippet_text: _s, ...hint } = first;
  return hint;
}
