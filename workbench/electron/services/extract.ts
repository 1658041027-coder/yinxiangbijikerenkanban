import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';
import type { PdfPageText } from './pdfTextExtract.js';
import type { TextSection } from './textSections.js';
import { pagesToSections } from './textSections.js';

const MAX_EXCEL_CELL_SECTIONS = 20_000;

export type ExtractFileResult = {
  text: string;
  pages?: PdfPageText[];
  sections?: TextSection[];
};

function extractExcelSections(workbook: XLSX.WorkBook): { text: string; sections: TextSection[] } {
  const sections: TextSection[] = [];
  const textParts: string[] = [];
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const ref = sheet['!ref'];
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);
    for (let r = range.s.r; r <= range.e.r; r += 1) {
      for (let c = range.s.c; c <= range.e.c; c += 1) {
        if (sections.length >= MAX_EXCEL_CELL_SECTIONS) break;
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = sheet[addr];
        if (!cell) continue;
        const val = String(cell.w ?? cell.v ?? '').replace(/\s+/g, ' ').trim();
        if (!val) continue;
        sections.push({ kind: 'cell', sheet: name, row: r, col: c, ref: addr, text: val });
        textParts.push(val);
      }
      if (sections.length >= MAX_EXCEL_CELL_SECTIONS) break;
    }
    if (sections.length >= MAX_EXCEL_CELL_SECTIONS) break;
  }
  return { text: textParts.join(' '), sections };
}

export async function extractTextFromFile(filePath: string): Promise<ExtractFileResult> {
  const ext = path.extname(filePath).toLowerCase();
  const buf = fs.readFileSync(filePath);

  if (ext === '.pdf') {
    try {
      const { extractPdfTextResultFromBuffer } = await import('./pdfTextExtract.js');
      const fromPdfJs = await extractPdfTextResultFromBuffer(buf);
      if (fromPdfJs.text.replace(/\s+/g, '').length > 0) {
        return {
          text: fromPdfJs.text,
          pages: fromPdfJs.pages,
          sections: pagesToSections(fromPdfJs.pages),
        };
      }
    } catch (err) {
      console.warn('[extract] pdf.js text failed', filePath, err);
    }
    try {
      const data = await pdfParse(buf);
      const text = data.text || '';
      return { text };
    } catch (err) {
      console.warn('[extract] pdf-parse failed', filePath, err);
      return { text: '' };
    }
  }
  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer: buf });
    return { text: result.value || '' };
  }
  if (['.xlsx', '.xls'].includes(ext)) {
    const workbook = XLSX.read(buf, { type: 'buffer', cellDates: true });
    const { text, sections } = extractExcelSections(workbook);
    if (text) return { text, sections };
    const fallback = workbook.SheetNames.map((name) => {
      const sheet = workbook.Sheets[name];
      return XLSX.utils.sheet_to_csv(sheet, { FS: '\t', RS: '\n' });
    }).join('\n\n');
    return { text: fallback };
  }
  if (['.epub', '.mobi', '.azw', '.azw3'].includes(ext)) {
    const { extractEbookTextSections } = await import('./ebookTextExtract.js');
    const sections = await extractEbookTextSections(filePath);
    const text = sections.map((s) => s.text).join(' ');
    return { text, sections };
  }
  if (['.txt', '.md', '.json', '.csv', '.tsv'].includes(ext)) {
    return { text: buf.toString('utf-8') };
  }
  if (ext === '.doc') {
    return { text: '' };
  }
  return { text: '' };
}

export function stripHtml(html: string) {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function knowledgeIndexContent(data: { content_html?: string; file_path?: string; title?: string }) {
  const html = data.content_html || '';
  const preMatch = html.match(/<pre[^>]*excel-search-text[^>]*>([\s\S]*?)<\/pre>/i);
  if (preMatch?.[1]) {
    return stripHtml(`<span>${preMatch[1]}</span>`);
  }
  return stripHtml(html);
}
