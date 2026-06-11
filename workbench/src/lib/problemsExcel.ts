import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { formatDate } from '@/lib/date';
import {
  isValidProblemImportRow,
  problemMediaColumnFromPath,
  processProblemRowForExport,
  restoreProblemRowMedia,
  type ProblemMediaFile,
} from '@/lib/problemHtmlMedia';
import { readProblemRowsFromXlsxBuffer } from '@/lib/problemsXlsxImport';
import { quizHtmlToExcelCellText } from '@/lib/quizHtml';
import * as XLSX from 'xlsx';

export type ProblemExportRow = Record<string, string>;

const HEADER_ALIASES: Record<string, string[]> = {
  occurred_at: ['问题产生时间', '产生时间', '日期'],
  project_name: ['问题所在项目', '所在项目', '项目'],
  category_name: ['问题分类', '分类'],
  problem_type: ['问题类型', '类型'],
  description: ['问题描述', '描述'],
  measures: ['处理措施', '整改措施', '措施'],
  remark: ['备注'],
};

const HEADERS = [
  '问题产生时间',
  '问题所在项目',
  '问题分类',
  '问题类型',
  '问题描述',
  '处理措施',
  '备注',
] as const;

function imageExtension(filePath: string): 'jpeg' | 'png' | 'gif' {
  const ext = filePath.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'png';
  if (ext === 'gif') return 'gif';
  return 'jpeg';
}

async function buildExcelWorkbook(
  exportRows: Array<{ row: ProblemExportRow; files: ProblemMediaFile[] }>,
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('问题库');
  ws.columns = [
    { width: 14 },
    { width: 18 },
    { width: 12 },
    { width: 10 },
    { width: 28 },
    { width: 24 },
    { width: 18 },
  ];
  ws.addRow([...HEADERS]);

  for (let i = 0; i < exportRows.length; i += 1) {
    const { row, files } = exportRows[i]!;
    const rowNum = i + 2;
    ws.addRow([
      row.occurred_at || '',
      row.project_name || '',
      row.category_name || '',
      row.problem_type || '',
      quizHtmlToExcelCellText(row.description || ''),
      quizHtmlToExcelCellText(row.measures || ''),
      quizHtmlToExcelCellText(row.remark || ''),
    ]);
    ws.getRow(rowNum).height = files.length > 0 ? Math.max(72, 24 + Math.ceil(files.length / 2) * 56) : 20;

    const imagesInCol = new Map<number, number>();
    files.forEach((file) => {
      const col = problemMediaColumnFromPath(file.path);
      const stack = imagesInCol.get(col) ?? 0;
      imagesInCol.set(col, stack + 1);
      const imageId = wb.addImage({
        buffer: file.bytes,
        extension: imageExtension(file.path),
      });
      ws.addImage(imageId, {
        tl: { col: col + 0.06, row: rowNum - 1 + stack * 0.48 },
        ext: { width: 110, height: 72 },
      });
    });
  }

  return wb;
}

function normalizeImportRow(row: Record<string, unknown>): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    for (const alias of aliases) {
      if (alias in row) {
        normalized[key] = stringifyCell(row[alias]);
        break;
      }
    }
  }
  return normalized;
}

function stringifyCell(value: unknown) {
  if (value == null) return '';
  if (value instanceof Date) return formatDate(value.toISOString());
  return String(value).trim();
}

function readRowsFromWorkbook(wb: XLSX.WorkBook) {
  const sheet = wb.Sheets[wb.SheetNames[0] || ''];
  if (!sheet) return [] as Array<Record<string, string>>;
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  return raw.map(normalizeImportRow).filter(isValidProblemImportRow);
}

async function loadMediaMap(zip: JSZip) {
  const mediaMap = new Map<string, Uint8Array>();
  await Promise.all(Object.keys(zip.files).map(async (name) => {
    if (!name.startsWith('media/') || zip.files[name]?.dir) return;
    mediaMap.set(name, await zip.file(name)!.async('uint8array'));
  }));
  return mediaMap;
}

async function readProblemRowsFromZipBuffer(buffer: ArrayBuffer) {
  const zip = await JSZip.loadAsync(buffer);
  const manifestEntry = zip.file('import_manifest.json');
  if (manifestEntry) {
    const rows = JSON.parse(await manifestEntry.async('string')) as ProblemExportRow[];
    const mediaMap = await loadMediaMap(zip);
    return rows
      .filter(isValidProblemImportRow)
      .map((row) => restoreProblemRowMedia(row, (path) => mediaMap.get(path) ?? null));
  }

  const xlsxEntry = Object.keys(zip.files).find((name) => /问题库\.xlsx$/i.test(name) || name.endsWith('.xlsx'));
  if (!xlsxEntry) return [];
  const xlsxBytes = await zip.file(xlsxEntry)!.async('arraybuffer');
  const wb = XLSX.read(xlsxBytes, { type: 'array', cellDates: true });
  const rows = readRowsFromWorkbook(wb);
  const mediaMap = await loadMediaMap(zip);
  if (mediaMap.size === 0) return rows;
  return rows.map((row) => restoreProblemRowMedia(row, (path) => mediaMap.get(path) ?? null));
}

function prepareExportRows(rows: ProblemExportRow[]) {
  return rows.map((row, index) => {
    const rowKey = `row${String(index + 1).padStart(4, '0')}`;
    return processProblemRowForExport(row, rowKey);
  });
}

/** 单文件 xlsx，图片已嵌入工作表 */
export async function buildProblemsExportXlsxBuffer(rows: ProblemExportRow[]) {
  const processed = prepareExportRows(rows);
  const wb = await buildExcelWorkbook(processed);
  return wb.xlsx.writeBuffer();
}

export async function downloadProblemsExcel(rows: ProblemExportRow[], filename?: string) {
  const buffer = await buildProblemsExportXlsxBuffer(rows);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || `问题库-${formatDate(new Date().toISOString())}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function readProblemRowsFromFile(file: File): Promise<Array<Record<string, string>>> {
  const buffer = await file.arrayBuffer();
  if (file.name.toLowerCase().endsWith('.zip')) {
    return readProblemRowsFromZipBuffer(buffer);
  }
  return readProblemRowsFromXlsxBuffer(buffer);
}

export function pickExcelFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx,.xls,.zip,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/zip';
    input.onchange = () => resolve(input.files?.[0] || null);
    input.click();
  });
}

