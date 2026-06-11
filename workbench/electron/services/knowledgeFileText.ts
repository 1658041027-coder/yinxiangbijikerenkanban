import fs from 'fs';
import path from 'path';
import { getDb } from './database.js';
import { extractTextFromFile, type ExtractFileResult } from './extract.js';
import type { PdfPageText } from './pdfTextExtract.js';
import {
  findAllJumpHintsInSections,
  findJumpHintInSections,
  pagesToSections,
  type SearchJumpHint,
  type SearchJumpHintMatch,
  type TextSection,
} from './textSections.js';

const MAX_TEXT = 500_000;

function fileMtimeMs(filePath: string) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

function ensureTextSectionColumns() {
  const db = getDb();
  for (const sql of [
    'ALTER TABLE knowledge_file_text ADD COLUMN text_pages_json TEXT',
    'ALTER TABLE knowledge_file_text ADD COLUMN text_sections_json TEXT',
  ]) {
    try {
      db.exec(sql);
    } catch {
      /* column exists */
    }
  }
}

function parseSectionsJson(raw?: string | null): TextSection[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as TextSection[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parsePagesJson(raw?: string | null): PdfPageText[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as PdfPageText[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mergeSections(pages?: PdfPageText[], sections?: TextSection[]): TextSection[] | undefined {
  if (sections?.length) return sections;
  if (pages?.length) return pagesToSections(pages);
  return undefined;
}

export function saveKnowledgeFileText(
  itemId: string,
  filePath: string,
  text: string,
  pages?: PdfPageText[],
  sections?: TextSection[],
) {
  ensureTextSectionColumns();
  const db = getDb();
  const trimmed = text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  const mergedSections = mergeSections(pages, sections);
  const pagesJson = pages?.length ? JSON.stringify(pages) : null;
  const sectionsJson = mergedSections?.length ? JSON.stringify(mergedSections) : null;
  const ts = new Date().toISOString();
  db.prepare(`
    INSERT INTO knowledge_file_text (item_id, file_path, file_mtime, text_content, text_pages_json, text_sections_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(item_id) DO UPDATE SET
      file_path = excluded.file_path,
      file_mtime = excluded.file_mtime,
      text_content = excluded.text_content,
      text_pages_json = excluded.text_pages_json,
      text_sections_json = excluded.text_sections_json,
      updated_at = excluded.updated_at
  `).run(itemId, filePath, fileMtimeMs(filePath), trimmed, pagesJson, sectionsJson, ts);
}

export function getKnowledgeFileText(itemId: string, filePath: string): string {
  const db = getDb();
  ensureTextSectionColumns();
  const row = db.prepare(
    'SELECT file_path, file_mtime, text_content FROM knowledge_file_text WHERE item_id = ?',
  ).get(itemId) as { file_path?: string; file_mtime?: number; text_content?: string } | undefined;
  if (!row?.text_content) return '';
  const currentPath = (filePath || '').trim();
  if (row.file_path !== currentPath) return '';
  if (!currentPath || !fs.existsSync(currentPath)) return '';
  const mtime = fileMtimeMs(currentPath);
  if (row.file_mtime && mtime && row.file_mtime !== mtime) return '';
  return row.text_content;
}

function loadTextSections(itemId: string, filePath: string): TextSection[] {
  ensureTextSectionColumns();
  const db = getDb();
  const row = db.prepare(
    'SELECT file_path, file_mtime, text_sections_json, text_pages_json FROM knowledge_file_text WHERE item_id = ?',
  ).get(itemId) as {
    file_path?: string;
    file_mtime?: number;
    text_sections_json?: string;
    text_pages_json?: string;
  } | undefined;
  if (!row) return [];
  const currentPath = (filePath || '').trim();
  if (row.file_path !== currentPath) return [];
  if (!currentPath || !fs.existsSync(currentPath)) return [];
  const mtime = fileMtimeMs(currentPath);
  if (row.file_mtime && mtime && row.file_mtime !== mtime) return [];

  const sections = parseSectionsJson(row.text_sections_json);
  if (sections.length) return sections;
  return pagesToSections(parsePagesJson(row.text_pages_json));
}

export function findKeywordPageInKnowledgeFile(
  itemId: string,
  filePath: string,
  keyword: string,
): number | null {
  const hint = findJumpHintInKnowledgeFile(itemId, filePath, keyword);
  return hint?.page_number ?? null;
}

export function findJumpHintInKnowledgeFile(
  itemId: string,
  filePath: string,
  keyword: string,
): SearchJumpHint | null {
  const sections = loadTextSections(itemId, filePath);
  return findJumpHintInSections(sections, keyword);
}

export function findAllJumpHintsInKnowledgeFile(
  itemId: string,
  filePath: string,
  keyword: string,
): SearchJumpHintMatch[] {
  const sections = loadTextSections(itemId, filePath);
  return findAllJumpHintsInSections(sections, keyword);
}

export async function extractAndCacheKnowledgeFileText(
  itemId: string,
  filePath: string,
  options?: {
    forceOcr?: boolean;
    onOcrProgress?: (p: { page: number; total: number; status: string }) => void;
  },
): Promise<string> {
  const normalized = (filePath || '').trim();
  if (!normalized || !fs.existsSync(normalized)) return '';

  const cached = getKnowledgeFileText(itemId, normalized);
  if (cached.length > 0 && !options?.forceOcr) return cached;

  const ext = path.extname(normalized).toLowerCase();

  try {
    let result: ExtractFileResult = await extractTextFromFile(normalized);
    let trimmed = result.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);

    if (ext === '.pdf' && options?.forceOcr && trimmed.length < 40) {
      const { extractPdfTextWithOcr } = await import('./pdfOcr.js');
      const ocr = await extractPdfTextWithOcr(normalized, options.onOcrProgress);
      result = { text: ocr.text, pages: ocr.pages, sections: pagesToSections(ocr.pages) };
      trimmed = result.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
    }

    if (trimmed) {
      saveKnowledgeFileText(itemId, normalized, trimmed, result.pages, result.sections);
    }
    return trimmed;
  } catch (err) {
    console.warn('[knowledge-file-text] extract failed', normalized, err);
    return '';
  }
}

export function deleteKnowledgeFileText(itemId: string) {
  getDb().prepare('DELETE FROM knowledge_file_text WHERE item_id = ?').run(itemId);
}
