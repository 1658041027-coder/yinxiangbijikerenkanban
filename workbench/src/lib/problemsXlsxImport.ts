import ExcelJS from 'exceljs';
import { formatDate } from '@/lib/date';
import { isValidProblemImportRow } from '@/lib/problemHtmlMedia';

type RichField = 'description' | 'measures' | 'remark';

const COL_TO_FIELD: Record<number, RichField> = {
  4: 'description',
  5: 'measures',
  6: 'remark',
};

function stringifyCell(value: unknown) {
  if (value == null) return '';
  if (value instanceof Date) return formatDate(value.toISOString());
  return String(value).trim();
}

function bufferToDataUrl(buffer: ExcelJS.Buffer, extension?: string): string {
  const ext = (extension || 'jpeg').toLowerCase();
  const mime = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer as ArrayBuffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
  return `data:${mime};base64,${btoa(binary)}`;
}

function appendImageHtml(html: string, dataUrl: string) {
  const tag = `<img src="${dataUrl}" alt="" />`;
  return html ? `${html}${tag}` : tag;
}

function imageAnchorToExcelRow(tlRow: number) {
  return Math.floor(tlRow) + 1;
}

function readTextRow(ws: ExcelJS.Worksheet, rowNumber: number): Record<string, string> {
  const row = ws.getRow(rowNumber);
  return {
    occurred_at: stringifyCell(row.getCell(1).value),
    project_name: stringifyCell(row.getCell(2).value),
    category_name: stringifyCell(row.getCell(3).value),
    problem_type: stringifyCell(row.getCell(4).value),
    description: stringifyCell(row.getCell(5).value),
    measures: stringifyCell(row.getCell(6).value),
    remark: stringifyCell(row.getCell(7).value),
  };
}

/** 从 xlsx 读取文本 + 内嵌图片（导出后纯图片行也可导入） */
export async function readProblemRowsFromXlsxBuffer(buffer: ArrayBuffer | Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return [] as Array<Record<string, string>>;

  const rowNumbers = new Set<number>();
  ws.eachRow((_, rowNumber) => {
    if (rowNumber > 1) rowNumbers.add(rowNumber);
  });
  for (const img of ws.getImages()) {
    rowNumbers.add(imageAnchorToExcelRow(img.range.tl.row));
  }

  const rowMap = new Map<number, Record<string, string>>();
  for (const rowNumber of rowNumbers) {
    rowMap.set(rowNumber, readTextRow(ws, rowNumber));
  }

  for (const img of ws.getImages()) {
    const rowNumber = imageAnchorToExcelRow(img.range.tl.row);
    const record = rowMap.get(rowNumber);
    if (!record) continue;
    const col = Math.round(img.range.tl.col);
    const field = COL_TO_FIELD[col];
    if (!field) continue;
    const meta = wb.getImage(Number(img.imageId));
    if (!meta?.buffer) continue;
    record[field] = appendImageHtml(record[field] || '', bufferToDataUrl(meta.buffer, meta.extension));
  }

  return [...rowMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, row]) => row)
    .filter(isValidProblemImportRow);
}
