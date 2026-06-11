import * as XLSX from 'xlsx';
import type { Cell, CellMatrix, CellWithRowAndCol, Sheet } from '@fortune-sheet/core';
import {
  applyXlsxStyleToCell,
  extractAutofilter,
  extractSheetLayoutConfig,
  extractWorkbookStyleContext,
  getCellStyleIndex,
  toStyleBook,
} from '@/lib/excelStyles';

type MergeCell = { r: number; c: number; rs: number; cs: number };

function collectMergeMap(sheet: Sheet): Record<string, MergeCell> {
  const merge = sheet.config?.merge;
  if (!merge) return {};
  if (Array.isArray(merge)) {
    const map: Record<string, MergeCell> = {};
    for (const item of merge as MergeCell[]) {
      map[`${item.r}_${item.c}`] = item;
    }
    return map;
  }
  return merge as Record<string, MergeCell>;
}

function collectMergeList(sheet: Sheet): MergeCell[] {
  return Object.values(collectMergeMap(sheet));
}

function sanitizeMergeMap(mergeMap: Record<string, MergeCell>) {
  const out: Record<string, MergeCell> = {};
  for (const m of Object.values(mergeMap)) {
    const r = Number(m.r);
    const c = Number(m.c);
    const rs = Number(m.rs);
    const cs = Number(m.cs);
    if (!Number.isFinite(r) || !Number.isFinite(c) || rs < 1 || cs < 1) continue;
    if (rs > 800 || cs > 120) continue;
    out[`${r}_${c}`] = { r, c, rs, cs };
  }
  return out;
}

function ensureSheetMeta(sheets: Sheet[]): Sheet[] {
  const usedIds = new Set<string>();
  let hasActive = false;
  return sheets.map((sheet, idx) => {
    let id = String(sheet.id || sheet.index || `sheet-${idx}`);
    while (usedIds.has(id)) {
      id = `sheet-${crypto.randomUUID()}`;
    }
    usedIds.add(id);
    let status = sheet.status ?? 0;
    if (status === 1) {
      if (hasActive) status = 0;
      else hasActive = true;
    }
    return {
      ...sheet,
      id,
      status,
      order: sheet.order ?? idx,
    };
  }).map((sheet, idx, all) => {
    if (all.some((s) => s.status === 1)) return sheet;
    return { ...sheet, status: idx === 0 ? 1 : sheet.status };
  });
}

function padDataMatrix(data: CellMatrix): CellMatrix {
  const maxCols = data.reduce((max, row) => Math.max(max, row?.length ?? 0), 0);
  return data.map((row) => {
    const next = [...(row || [])];
    while (next.length < maxCols) next.push(null);
    return next;
  });
}

function emptyDataMatrix(rows = 36, cols = 18): CellMatrix {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => null));
}

function buildFortuneCell(raw: XLSX.CellObject, styleIndex?: number, styleBook?: ReturnType<typeof toStyleBook>, baseXfs?: Parameters<typeof applyXlsxStyleToCell>[3]) {
  const cell: Cell = {};
  if (raw.f) cell.f = raw.f.startsWith('=') ? raw.f : `=${raw.f}`;
  if (raw.v !== undefined && raw.v !== null) {
    if (raw.v instanceof Date) {
      cell.v = raw.v.toISOString().slice(0, 10);
      cell.m = cell.v as string;
    } else if (typeof raw.v === 'boolean') {
      cell.v = raw.v ? 'TRUE' : 'FALSE';
      cell.m = cell.v;
    } else {
      cell.v = raw.v as string | number;
      cell.m = raw.w ?? String(raw.v);
    }
  } else if (raw.w) {
    cell.m = raw.w;
    cell.v = raw.w;
  }
  if (raw.z) {
    cell.ct = { fa: raw.z, t: raw.t || 'g' };
  } else if (raw.t) {
    cell.ct = { fa: 'General', t: raw.t };
  }
  applyXlsxStyleToCell(cell, styleIndex, styleBook, baseXfs);
  return cell;
}

function isMergeSlave(r: number, c: number, mergeMap: Record<string, MergeCell>) {
  for (const m of Object.values(mergeMap)) {
    if (r >= m.r && r < m.r + m.rs && c >= m.c && c < m.c + m.cs) {
      if (r !== m.r || c !== m.c) return true;
    }
  }
  return false;
}

function mergeMapFromWorksheet(ws: XLSX.WorkSheet) {
  const mergeMap: Record<string, MergeCell> = {};
  for (const m of ws['!merges'] || []) {
    const r = m.s.r;
    const c = m.s.c;
    const rs = m.e.r - m.s.r + 1;
    const cs = m.e.c - m.s.c + 1;
    if (rs >= 1 && cs >= 1) mergeMap[`${r}_${c}`] = { r, c, rs, cs };
  }
  return sanitizeMergeMap(mergeMap);
}

/** 使用 SheetJS 解析 Excel，比 LuckyExcel 在 Vite 环境下更稳定 */
export async function xlsxToFortuneSheets(file: File): Promise<Sheet[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true, cellStyles: true, cellNF: true });
  const styleBook = toStyleBook(wb.Styles);
  let baseXfs: Awaited<ReturnType<typeof extractWorkbookStyleContext>>['baseXfs'] = [];
  let styleMaps: Awaited<ReturnType<typeof extractWorkbookStyleContext>>['styleMaps'] = wb.SheetNames.map(() => new Map());
  let frozenList: Awaited<ReturnType<typeof extractWorkbookStyleContext>>['frozenList'] = [];
  try {
    ({ baseXfs, styleMaps, frozenList } = await extractWorkbookStyleContext(buffer));
  } catch (err) {
    console.warn('[xlsxToFortuneSheets] style extraction skipped', err);
  }

  const sheets: Sheet[] = wb.SheetNames.map((name, order) => {
    const ws = wb.Sheets[name];
    if (!ws || !ws['!ref']) {
      return {
        name,
        order,
        celldata: [],
        config: {},
      } as Sheet;
    }

    const mergeMap = mergeMapFromWorksheet(ws);
    const range = XLSX.utils.decode_range(ws['!ref']);
    const celldata: CellWithRowAndCol[] = [];
    const layoutConfig = extractSheetLayoutConfig(ws);
    const filterMeta = extractAutofilter(ws);
    const frozen = frozenList[order];

    for (let r = range.s.r; r <= range.e.r; r += 1) {
      for (let c = range.s.c; c <= range.e.c; c += 1) {
        if (isMergeSlave(r, c, mergeMap)) continue;
        const addr = XLSX.utils.encode_cell({ r, c });
        const raw = ws[addr];
        if (!raw) continue;
        const styleIndex = getCellStyleIndex(styleMaps, order, r, c);
        const v = buildFortuneCell(raw, styleIndex, styleBook, baseXfs);
        if (
          v.v === undefined &&
          v.m === undefined &&
          !v.f &&
          v.ht == null &&
          v.vt == null &&
          !v.bg &&
          !v.fc &&
          !v.bl &&
          !v.it
        ) {
          continue;
        }
        celldata.push({ r, c, v });
      }
    }

    return {
      name,
      order,
      row: range.e.r + 1,
      column: range.e.c + 1,
      celldata,
      frozen,
      filter_select: filterMeta.filter_select,
      config: { merge: mergeMap, ...layoutConfig },
    } as Sheet;
  });

  if (sheets.length === 0) {
    throw new Error('empty workbook');
  }
  return normalizeFortuneSheets(sheets);
}

function formatSheetCell(value: string | number | Date) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '');
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** FortuneSheet 失败时的 HTML 表格备用预览 */
export async function buildExcelHtmlFromFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true, cellStyles: true, cellNF: true });
  const styleBook = toStyleBook(wb.Styles);
  const { baseXfs, styleMaps } = await extractWorkbookStyleContext(buffer);

  const sheets = wb.SheetNames.map((name, sheetIndex) => {
    const sheet = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<Array<string | number | Date>>(sheet, { header: 1, defval: '' });
    const visibleRows = rows.filter((row) => row.some((cell) => String(cell ?? '').trim()));
    if (visibleRows.length === 0) {
      return `<section class="excel-sheet"><h4>${escapeHtml(name)}</h4><p>空工作表</p></section>`;
    }
    const range = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : null;
    const tableRows = visibleRows.map((row, rowIndex) => {
      const cells = row.map((cell, colIndex) => {
        const tag = rowIndex === 0 ? 'th' : 'td';
        let styleAttr = '';
        if (range && styleBook) {
          const r = range.s.r + rowIndex;
          const c = range.s.c + colIndex;
          const styleIndex = getCellStyleIndex(styleMaps, sheetIndex, r, c);
          const probe: Cell = {};
          applyXlsxStyleToCell(probe, styleIndex, styleBook, baseXfs);
          const css: string[] = [];
          if (probe.ht === 0) css.push('text-align:center');
          else if (probe.ht === 2) css.push('text-align:right');
          if (probe.vt === 0) css.push('vertical-align:middle');
          else if (probe.vt === 2) css.push('vertical-align:bottom');
          if (probe.bg) css.push(`background:${probe.bg}`);
          if (probe.fc) css.push(`color:${probe.fc}`);
          if (probe.bl) css.push('font-weight:bold');
          if (probe.it) css.push('font-style:italic');
          if (css.length) styleAttr = ` style="${css.join(';')}"`;
        }
        return `<${tag}${styleAttr}>${escapeHtml(formatSheetCell(cell))}</${tag}>`;
      }).join('');
      return `<tr>${cells}</tr>`;
    }).join('');
    return `<section class="excel-sheet"><h4>${escapeHtml(name)}</h4><div class="excel-table-wrap"><table class="excel-preview-table">${tableRows}</table></div></section>`;
  });
  return `<div class="office-preview excel-preview">${sheets.join('') || '<p>未提取到表格内容。</p>'}</div>`;
}

function dataMatrixToCelldata(data: CellMatrix): CellWithRowAndCol[] {
  const celldata: CellWithRowAndCol[] = [];
  for (let r = 0; r < data.length; r += 1) {
    const row = data[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c += 1) {
      const cell = row[c];
      if (cell != null) celldata.push({ r, c, v: cell });
    }
  }
  return celldata;
}

function ensureCell(data: CellMatrix, r: number, c: number): Cell {
  if (!data[r]) data[r] = [];
  if (!data[r][c]) data[r][c] = {};
  return data[r][c] as Cell;
}

function celldataToDataMatrix(sheet: Sheet): CellMatrix {
  const mergeMap = collectMergeMap(sheet);
  let maxR = Math.max(0, (sheet.row || 1) - 1);
  let maxC = Math.max(0, (sheet.column || 1) - 1);

  for (const cell of sheet.celldata || []) {
    maxR = Math.max(maxR, cell.r);
    maxC = Math.max(maxC, cell.c);
  }
  for (const m of Object.values(mergeMap)) {
    maxR = Math.max(maxR, m.r + m.rs - 1);
    maxC = Math.max(maxC, m.c + m.cs - 1);
  }

  const rowCount = Math.max(maxR + 1, 36);
  const colCount = Math.max(maxC + 1, 18);
  const data: CellMatrix = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, () => null),
  );

  for (const cell of sheet.celldata || []) {
    if (cell.v != null) {
      data[cell.r][cell.c] = { ...cell.v };
    }
  }

  return data;
}

function applyMergeToData(data: CellMatrix, mergeMap: Record<string, MergeCell>) {
  for (const m of Object.values(mergeMap)) {
    const { r, c, rs, cs } = m;
    for (let i = r; i < r + rs; i += 1) {
      for (let j = c; j < c + cs; j += 1) {
        const cell = ensureCell(data, i, j);
        if (i === r && j === c) {
          cell.mc = { r, c, rs, cs };
        } else {
          cell.mc = { r, c };
        }
      }
    }
  }
}

/** 深拷贝表格数据，避免 Fortune Sheet 在只读/编辑实例切换时共享引用导致崩溃 */
export function cloneFortuneSheets(sheets: Sheet[]): Sheet[] {
  return normalizeFortuneSheets(JSON.parse(JSON.stringify(sheets)) as Sheet[]);
}

/** LuckyExcel 只写入 config.merge，FortuneSheet 渲染合并单元格还需要 data 矩阵里的 mc 标记 */
export function normalizeFortuneSheets(sheets: Sheet[]): Sheet[] {
  const normalized = sheets.map((sheet) => {
    const mergeMap = sanitizeMergeMap(collectMergeMap(sheet));
    const hasMerge = Object.keys(mergeMap).length > 0;

    let data: CellMatrix;
    if (sheet.data?.length) {
      data = sheet.data.map((row) => row?.map((cell) => (cell ? { ...cell } : null)) ?? []);
    } else if (sheet.celldata?.length || hasMerge) {
      data = celldataToDataMatrix(sheet);
    } else {
      const rows = Math.max(Number(sheet.row) || 0, 36);
      const cols = Math.max(Number(sheet.column) || 0, 18);
      const empty = emptyDataMatrix(rows, cols);
      return {
        ...sheet,
        data: empty,
        celldata: [],
        row: rows,
        column: cols,
        config: {
          ...sheet.config,
          merge: mergeMap,
        },
      };
    }

    if (hasMerge) {
      applyMergeToData(data, mergeMap);
    }

    const padded = padDataMatrix(data);

    return {
      ...sheet,
      data: padded,
      celldata: dataMatrixToCelldata(padded),
      row: padded.length,
      column: padded[0]?.length ?? 18,
      config: {
        ...sheet.config,
        merge: mergeMap,
      },
    };
  });
  return ensureSheetMeta(normalized);
}

function writeSheetCells(ws: XLSX.WorkSheet, sheet: Sheet) {
  let maxR = 0;
  let maxC = 0;

  const writeCell = (r: number, c: number, raw: unknown) => {
    if (raw == null || raw === '') return;
    const addr = XLSX.utils.encode_cell({ r, c });
    if (typeof raw === 'number') ws[addr] = { v: raw, t: 'n' };
    else ws[addr] = { v: String(raw), t: 's' };
    maxR = Math.max(maxR, r);
    maxC = Math.max(maxC, c);
  };

  for (const cell of sheet.celldata || []) {
    const raw = cell.v?.v ?? cell.v?.m ?? cell.v;
    writeCell(cell.r, cell.c, raw);
  }

  if (sheet.data) {
    sheet.data.forEach((row, r) => {
      row?.forEach((cell, c) => {
        if (!cell) return;
        writeCell(r, c, cell.v ?? cell.m);
      });
    });
  }

  if (maxR >= 0 && maxC >= 0) {
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } });
  }

  const merges = collectMergeList(sheet).map((m) => ({
    s: { r: m.r, c: m.c },
    e: { r: m.r + m.rs - 1, c: m.c + m.cs - 1 },
  }));
  if (merges.length > 0) ws['!merges'] = merges;
}

export function fortuneSheetsToWorkbook(sheets: Sheet[]) {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const ws: XLSX.WorkSheet = {};
    writeSheetCells(ws, sheet);
    const name = (sheet.name || 'Sheet1').replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Sheet1';
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return wb;
}

export async function fortuneSheetsToDataUrl(sheets: Sheet[], fileName: string) {
  const wb = fortuneSheetsToWorkbook(sheets);
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function extractExcelPlainText(file: File) {
  try {
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    return wb.SheetNames.map((name) => {
      const sheet = wb.Sheets[name];
      return XLSX.utils.sheet_to_csv(sheet, { FS: '\t', RS: '\n' });
    }).join('\n');
  } catch {
    return '';
  }
}

export function fortuneSheetsHaveCells(sheets: Sheet[]): boolean {
  return sheets.some((sheet) =>
    (sheet.data || []).some((row) =>
      row?.some((cell) => cell != null && (cell.m != null || cell.v != null || cell.f)),
    ),
  );
}

function cellHasDisplayContent(cell: Cell | null | undefined) {
  if (!cell) return false;
  return cell.m != null || cell.v != null || !!cell.f || cell.bg != null;
}

function sheetContentExtent(sheet: Sheet) {
  let maxR = -1;
  let maxC = -1;

  for (const cell of sheet.celldata || []) {
    if (!cellHasDisplayContent(cell.v)) continue;
    maxR = Math.max(maxR, cell.r);
    maxC = Math.max(maxC, cell.c);
  }

  for (let r = 0; r < (sheet.data?.length || 0); r += 1) {
    const row = sheet.data?.[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c += 1) {
      if (!cellHasDisplayContent(row[c])) continue;
      maxR = Math.max(maxR, r);
      maxC = Math.max(maxC, c);
    }
  }

  return { maxR, maxC };
}

/** 只读预览裁剪：去掉 xlsx 尾部大量空行/空列，避免 Fortune 画布下方留白 */
export function trimFortuneSheetsToContent(
  sheets: Sheet[],
  options?: { rowPad?: number; colPad?: number; minRows?: number; minCols?: number; maxRows?: number; maxCols?: number },
): Sheet[] {
  const rowPad = options?.rowPad ?? 2;
  const colPad = options?.colPad ?? 1;
  const minRows = options?.minRows ?? 8;
  const minCols = options?.minCols ?? 6;
  const maxRows = options?.maxRows ?? 120;
  const maxCols = options?.maxCols ?? 28;

  return sheets.map((sheet) => {
    const { maxR, maxC } = sheetContentExtent(sheet);
    if (maxR < 0) {
      return { ...sheet, row: minRows, column: minCols };
    }

    const rows = Math.min(Math.max(maxR + rowPad + 1, minRows), maxRows);
    const cols = Math.min(Math.max(maxC + colPad + 1, minCols), maxCols);

    let data = sheet.data;
    if (data?.length) {
      data = data.slice(0, rows).map((row) => (row ? row.slice(0, cols) : []));
    }

    const celldata = (sheet.celldata || []).filter((cell) => cell.r < rows && cell.c < cols);

    return {
      ...sheet,
      data,
      celldata,
      row: rows,
      column: cols,
    };
  });
}

/** 只读/编辑：按实际内容估算 Fortune 行列（勿用「铺满面板」虚增行数，否则画布错位） */
export function computeFortuneSheetViewport(sheets: Sheet[]) {
  if (!sheets.length) return { row: 12, column: 8 };

  let maxR = 0;
  let maxC = 0;
  for (const sheet of sheets) {
    const { maxR: r, maxC: c } = sheetContentExtent(sheet);
    maxR = Math.max(maxR, r);
    maxC = Math.max(maxC, c);
  }

  const row = Math.min(Math.max(maxR + 3, 12), 80);
  const column = Math.min(Math.max(maxC + 2, 8), 28);
  return { row, column };
}

export function computeFortunePreviewLayout(sheets: Sheet[]) {
  if (!sheets.length) return { row: 10, column: 8, height: 260 };
  const maxRow = Math.max(...sheets.map((sheet) => sheetContentExtent(sheet).maxR + 1), 1);
  const maxCol = Math.max(...sheets.map((sheet) => sheetContentExtent(sheet).maxC + 1), 1);
  const row = Math.min(Math.max(maxRow + 2, 12), 120);
  const column = Math.min(Math.max(maxCol + 1, 8), 40);
  const maxH = typeof window !== 'undefined' ? Math.round(window.innerHeight * 0.72) : 720;
  const height = Math.min(Math.max(28 + maxRow * 21 + 96, 280), maxH);
  return { row, column, height };
}
