import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import fs from 'node:fs';
import path from 'node:path';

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

function mimeToExt(mime: string) {
  const normalized = mime.toLowerCase();
  if (normalized.includes('png')) return 'png';
  if (normalized.includes('webp')) return 'webp';
  if (normalized.includes('gif')) return 'gif';
  return 'jpg';
}

function mimeFromPath(filePath: string) {
  const ext = filePath.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  return 'image/jpeg';
}

function imageExtension(filePath: string): 'jpeg' | 'png' | 'gif' {
  const ext = filePath.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'png';
  if (ext === 'gif') return 'gif';
  return 'jpeg';
}

function parseDataUrl(dataUrl: string) {
  const match = dataUrl.match(/^data:image\/([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mime: match[1], b64: match[2] };
}

function extractDataUrlImagesFromHtml(html: string, namePrefix: string) {
  if (!html || !html.includes('data:image')) return { html, files: [] as Array<{ path: string; buffer: Buffer }> };
  const files: Array<{ path: string; buffer: Buffer }> = [];
  let index = 0;
  const nextHtml = html.replace(/<img\b([^>]*)>/gi, (full, attrs) => {
    const srcMatch = attrs.match(/\ssrc=(["'])(data:image\/[^"']+)\1/i);
    if (!srcMatch) return full;
    const parsed = parseDataUrl(srcMatch[2]);
    if (!parsed) return full;
    const mediaPath = `media/${namePrefix}_${index}.${mimeToExt(parsed.mime)}`;
    files.push({ path: mediaPath, buffer: Buffer.from(parsed.b64, 'base64') });
    index += 1;
    const newAttrs = attrs.replace(srcMatch[0], ` src="${mediaPath}"`);
    return `<img${newAttrs}>`;
  });
  return { html: nextHtml, files };
}

function inlineMediaPathsInHtml(html: string, mediaRoot: string) {
  if (!html || !html.includes('media/')) return html;
  return html.replace(/<img\b([^>]*)>/gi, (full, attrs) => {
    const srcMatch = attrs.match(/\ssrc=(["'])(media\/[^"']+)\1/i);
    if (!srcMatch) return full;
    const abs = path.join(mediaRoot, srcMatch[2].replace(/^media\//, ''));
    if (!fs.existsSync(abs)) return full;
    const buffer = fs.readFileSync(abs);
    const mime = mimeFromPath(abs);
    const newAttrs = attrs.replace(srcMatch[0], ` src="data:${mime};base64,${buffer.toString('base64')}"`);
    return `<img${newAttrs}>`;
  });
}

function processProblemRowForExport(row: ProblemExportRow, rowKey: string) {
  const next = { ...row };
  const files: Array<{ path: string; buffer: Buffer }> = [];
  for (const field of ['description', 'measures', 'remark'] as const) {
    const extracted = extractDataUrlImagesFromHtml(next[field] || '', `${rowKey}_${field}`);
    next[field] = extracted.html;
    files.push(...extracted.files);
  }
  return { row: next, files };
}

function restoreProblemRowMedia(row: Record<string, string>, mediaRoot: string) {
  const next = { ...row };
  for (const field of ['description', 'measures', 'remark'] as const) {
    next[field] = inlineMediaPathsInHtml(next[field] || '', mediaRoot);
  }
  return next;
}

function isValidProblemImportRow(row: Record<string, string>) {
  const joined = Object.values(row).join(' ');
  if (/序号/.test(joined) && !row.description && !row.project_name) return false;
  const hasText = Boolean(
    row.project_name?.trim()
    || row.description?.trim()
    || row.measures?.trim()
    || row.remark?.trim()
    || row.occurred_at?.trim()
    || row.category_name?.trim()
    || row.problem_type?.trim(),
  );
  if (hasText) return true;
  return /<img\b/i.test([row.description, row.measures, row.remark].join(' '));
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
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

function readRowsFromWorkbook(wb: XLSX.WorkBook) {
  const sheet = wb.Sheets[wb.SheetNames[0] || ''];
  if (!sheet) return [] as Array<Record<string, string>>;
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  return raw.map(normalizeImportRow).filter(isValidProblemImportRow);
}

type RichField = 'description' | 'measures' | 'remark';

const COL_TO_FIELD: Record<number, RichField> = {
  4: 'description',
  5: 'measures',
  6: 'remark',
};

function bufferToDataUrl(buffer: ExcelJS.Buffer, extension?: string): string {
  const ext = (extension || 'jpeg').toLowerCase();
  const mime = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer as ArrayBuffer);
  return `data:${mime};base64,${buf.toString('base64')}`;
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

async function readProblemRowsFromXlsxBuffer(buffer: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as never);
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

function problemMediaColumnFromPath(filePath: string): number {
  if (filePath.includes('_description')) return 4;
  if (filePath.includes('_measures')) return 5;
  if (filePath.includes('_remark')) return 6;
  return 4;
}

function htmlToExcelCellText(value: string) {
  if (!value) return '';
  if (!/[<&]/.test(value)) return value.trim();
  return value.replace(/<img\b[^>]*>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

async function buildExcelWorkbook(
  exportRows: Array<{ row: ProblemExportRow; files: Array<{ path: string; buffer: Buffer }> }>,
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('问题库');
  ws.columns = [
    { width: 14 }, { width: 18 }, { width: 12 }, { width: 10 }, { width: 28 }, { width: 24 }, { width: 18 },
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
      htmlToExcelCellText(row.description || ''),
      htmlToExcelCellText(row.measures || ''),
      htmlToExcelCellText(row.remark || ''),
    ]);
    ws.getRow(rowNum).height = files.length > 0 ? Math.max(72, 24 + Math.ceil(files.length / 2) * 56) : 20;
    const imagesInCol = new Map<number, number>();
    files.forEach((file) => {
      const col = problemMediaColumnFromPath(file.path);
      const stack = imagesInCol.get(col) ?? 0;
      imagesInCol.set(col, stack + 1);
      const imageId = wb.addImage({
        buffer: file.buffer as never,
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

export async function readProblemRowsFromPath(filePath: string) {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.zip')) return readProblemRowsFromZipPath(filePath);
  return readProblemRowsFromXlsxBuffer(fs.readFileSync(filePath));
}

async function readProblemRowsFromZipPath(filePath: string) {
  const buffer = fs.readFileSync(filePath);
  const zip = await JSZip.loadAsync(buffer);
  const manifestEntry = zip.file('import_manifest.json');
  const tempRoot = path.join(path.dirname(filePath), `.problem-import-${Date.now()}`);
  fs.mkdirSync(tempRoot, { recursive: true });
  try {
    await Promise.all(Object.keys(zip.files).map(async (name) => {
      if (!name.startsWith('media/') || zip.files[name]?.dir) return;
      const target = path.join(tempRoot, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, await zip.file(name)!.async('nodebuffer'));
    }));
    if (manifestEntry) {
      const rows = JSON.parse(await manifestEntry.async('string')) as ProblemExportRow[];
      return rows.filter(isValidProblemImportRow).map((row) => restoreProblemRowMedia(row, tempRoot));
    }
    const xlsxEntry = Object.keys(zip.files).find((name) => /问题库\.xlsx$/i.test(name) || name.endsWith('.xlsx'));
    if (!xlsxEntry) return [];
    const xlsxBytes = await zip.file(xlsxEntry)!.async('nodebuffer');
    const rows = await readProblemRowsFromXlsxBuffer(xlsxBytes);
    if (Object.keys(zip.files).some((n) => n.startsWith('media/'))) {
      return rows.map((row: Record<string, string>) => restoreProblemRowMedia(row, tempRoot));
    }
    return rows;
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

export async function writeProblemsExportXlsx(filePath: string, rows: ProblemExportRow[]) {
  const processed = rows.map((row, index) => {
    const rowKey = `row${String(index + 1).padStart(4, '0')}`;
    return processProblemRowForExport(row, rowKey);
  });
  const wb = await buildExcelWorkbook(processed);
  fs.writeFileSync(filePath, Buffer.from(await wb.xlsx.writeBuffer()));
}
