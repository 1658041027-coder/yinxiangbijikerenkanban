import {
  PROBLEM_LEDGER_COLUMNS,
  PROBLEM_LEDGER_COLUMN_NAMES,
  PROBLEM_LEDGER_HEADER_ALIASES,
} from './problemLedgerColumns.js';

export function normalizeHeader(value: string) {
  return String(value || '')
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, '')
    .replace(/[()（）]/g, '')
    .trim();
}

export function colKeyFromName(name: string) {
  return name.replace(/\s+/g, '_').replace(/[()（）]/g, '');
}

export function excelCellValue(value: unknown) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'number' && value > 20000 && value < 60000) {
    const utc = Math.round((value - 25569) * 86400 * 1000);
    const date = new Date(utc);
    if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  }
  return String(value ?? '').trim();
}

export function isProblemLedgerModule(moduleName?: string) {
  const norm = normalizeHeader(moduleName || '');
  return norm.includes('隐患台账') || norm === '隐患台账' || norm.includes('问题库');
}

const PROBLEM_LEDGER_HEADER_ALIASES_LOCAL = PROBLEM_LEDGER_HEADER_ALIASES;

export function resolveLedgerHeaderNorm(norm: string, moduleName?: string) {
  if (!norm) return norm;
  if (isProblemLedgerModule(moduleName)) {
    return PROBLEM_LEDGER_HEADER_ALIASES_LOCAL[norm] || norm;
  }
  return norm;
}

const PROBLEM_LEDGER_COLUMN_ORDER = PROBLEM_LEDGER_COLUMN_NAMES;

export function orderExportColumns<T extends { name: string; col_key: string }>(columns: T[], moduleName?: string): T[] {
  if (!isProblemLedgerModule(moduleName)) return columns;
  const byNorm = new Map(columns.map((c) => [normalizeHeader(c.name), c]));
  const ordered: T[] = [];
  for (const name of PROBLEM_LEDGER_COLUMN_ORDER) {
    const col = byNorm.get(normalizeHeader(name));
    if (col) ordered.push(col);
  }
  for (const col of columns) {
    if (!ordered.includes(col)) ordered.push(col);
  }
  return ordered;
}

export function problemLedgerExportSheetName() {
  return 'Sheet1';
}

export function getProblemLedgerTemplateColumns() {
  return PROBLEM_LEDGER_COLUMNS.map((col) => ({
    name: col.name,
    col_key: col.col_key,
  }));
}

export function detectWrongLedgerModuleHint(
  workbook: { SheetNames: string[]; Sheets: Record<string, unknown> },
  moduleName: string | undefined,
  sheetToJson: (sheet: unknown) => unknown[][],
): string | null {
  const problemPick = pickLedgerSheet(workbook, getProblemLedgerTemplateColumns(), '隐患台账', sheetToJson);
  if (!problemPick || problemPick.headerIndex < 0) return null;

  const probHeaders = new Set(PROBLEM_LEDGER_COLUMN_ORDER.map((n) => normalizeHeader(n)));
  const headerRow = problemPick.raw[problemPick.headerIndex] as unknown[];
  const probMatch = headerRow.filter((cell) =>
    probHeaders.has(resolveLedgerHeaderNorm(normalizeHeader(String(cell || '')), '隐患台账')),
  ).length;

  if (probMatch < 4) return null;

  if (!isProblemLedgerModule(moduleName)) {
    return `检测到这是「隐患台账」格式的 Excel（表头已匹配 ${probMatch} 列），但您当前打开的是「${moduleName || '其他'}」台账。\n\n请先在页面上方点击「隐患台账」标签，再导入此文件。`;
  }

  return null;
}

export function emptyLedgerImportReason(
  sheetName: string,
  headerIndex: number,
  headerPairs: Array<{ raw: string; norm: string }>,
  moduleName?: string,
): string {
  const headerLine = headerPairs.map((h) => h.raw).join('、');
  const dataStartRow = headerIndex + 2;
  if (isProblemLedgerModule(moduleName)) {
    return (
      `已正确识别工作表「${sheetName}」的表头（${headerLine}），但第 ${dataStartRow} 行起没有数据。\n\n` +
      `您当前的 Excel 只有标题行和表头行（空模板），请从第 ${dataStartRow} 行开始填写问题记录后再导入。\n\n` +
      `这不是程序识别错误：模板文件本身不含数据行。`
    );
  }
  return `工作表「${sheetName}」未找到可导入的数据行（表头在第 ${headerIndex + 1} 行，请从第 ${dataStartRow} 行起填写数据）`;
}

export function buildProblemLedgerExportAoa(
  columns: Array<{ name: string; col_key: string }>,
  dataRows: Record<string, string>[],
) {
  const colCount = Math.max(columns.length, 8);
  const titleRow: string[] = ['问题库列表'];
  while (titleRow.length < colCount) titleRow.push('');
  const headerRow = columns.map((c) => c.name);
  const body = dataRows.map((d) => columns.map((c) => d[c.col_key] ?? d[c.name] ?? ''));
  return [titleRow, headerRow, ...body];
}

export function isLedgerTitleRow(cells: string[]) {
  const joined = cells.join('').replace(/\s+/g, '');
  if (!joined) return true;
  if (/台账|统计表|报表/.test(joined) && cells.length <= 2) return true;
  if (/^问题库(列表)?$/.test(joined) && cells.filter(Boolean).length <= 2) return true;
  if (cells.length === 1 && joined.length > 20) return true;
  return false;
}

export function isLedgerDataRow(cells: unknown[]) {
  return cells.some((cell) => String(cell ?? '').trim());
}

export function findLedgerHeaderRow(raw: unknown[][], columns: Array<{ name: string }>, moduleName?: string) {
  const known = new Set(
    columns.map((c) => resolveLedgerHeaderNorm(normalizeHeader(c.name), moduleName)),
  );
  let bestIndex = -1;
  let bestScore = 0;

  raw.forEach((row, index) => {
    if (!Array.isArray(row)) return;
    const score = row.filter((cell) =>
      known.has(resolveLedgerHeaderNorm(normalizeHeader(String(cell || '')), moduleName)),
    ).length;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });

  if (bestScore > 0) return { index: bestIndex, score: bestScore };

  for (let i = 0; i < Math.min(raw.length, 8); i++) {
    const row = raw[i];
    if (!Array.isArray(row)) continue;
    const cells = row.map((c) => String(c ?? '').trim()).filter(Boolean);
    if (cells.length >= 2 && !isLedgerTitleRow(cells)) return { index: i, score: 0 };
  }

  return { index: -1, score: 0 };
}

export function pickLedgerSheet(
  workbook: { SheetNames: string[]; Sheets: Record<string, unknown> },
  columns: Array<{ name: string }>,
  preferredName?: string,
  sheetToJson: (sheet: unknown) => unknown[][] = () => [],
) {
  const preferredNorm = preferredName ? normalizeHeader(preferredName) : '';
  const isProblem = isProblemLedgerModule(preferredName);
  const candidates: Array<{ sheetName: string; raw: unknown[][]; headerIndex: number; score: number }> = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const raw = sheetToJson(sheet);
    if (!raw.length) continue;

    const found = findLedgerHeaderRow(raw, columns, preferredName);
    if (found.index < 0) continue;

    const headerRow = raw[found.index] as unknown[];
    const known = new Set(
      columns.map((c) => resolveLedgerHeaderNorm(normalizeHeader(c.name), preferredName)),
    );
    const matchCount = headerRow.filter((cell) =>
      known.has(resolveLedgerHeaderNorm(normalizeHeader(String(cell || '')), preferredName)),
    ).length;
    let score = Math.max(matchCount, found.score);

    const sheetNorm = normalizeHeader(sheetName);
    if (preferredNorm && sheetNorm === preferredNorm) score += 100;
    else if (preferredNorm && (sheetNorm.includes(preferredNorm) || preferredNorm.includes(sheetNorm))) score += 50;
    else if (/试验台账|实验台账/.test(sheetName) && preferredNorm.includes('试验台账')) score += 40;
    else if (isProblem && (/隐患台账|问题库/.test(sheetName) || sheetNorm === 'sheet1')) score += 40;

    const dataRows = raw.slice(found.index + 1).filter((row) => Array.isArray(row) && isLedgerDataRow(row)).length;
    score += Math.min(dataRows, 20);

    candidates.push({ sheetName, raw, headerIndex: found.index, score });
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
}

export type ParsedLedgerSheet = {
  sheetName: string;
  rows: Record<string, string>[];
  newColumnNames: string[];
  skipped: number;
};

export type ParsedLedgerSheetResult = ParsedLedgerSheet | { error: string };

export function parseLedgerRawRows(
  raw: unknown[][],
  columns: Array<{ name: string; col_key: string }>,
  headerIndex: number,
  moduleName?: string,
): ParsedLedgerSheetResult {
  if (headerIndex < 0) return { error: '未识别到表头行' };

  const headerRow = raw[headerIndex] as unknown[];
  const headerPairs: Array<{ raw: string; norm: string }> = [];
  headerRow.forEach((cell) => {
    const rawName = String(cell ?? '').trim();
    const norm = resolveLedgerHeaderNorm(normalizeHeader(rawName), moduleName);
    if (rawName && norm && !headerPairs.some((h) => h.norm === norm)) {
      headerPairs.push({ raw: rawName, norm });
    }
  });
  if (headerPairs.length === 0) return { error: '表头行为空，无法导入' };

  const columnByName = new Map(
    columns.map((c) => [resolveLedgerHeaderNorm(normalizeHeader(c.name), moduleName), c]),
  );
  const newColumnNames = headerPairs
    .filter((h) => !columnByName.has(h.norm))
    .map((h) => {
      const col = PROBLEM_LEDGER_COLUMN_ORDER.find((n) => normalizeHeader(n) === h.norm);
      return col || h.raw;
    });
  const rows: Record<string, string>[] = [];
  let skipped = 0;

  for (const rawRow of raw.slice(headerIndex + 1)) {
    if (!Array.isArray(rawRow)) continue;
    if (!isLedgerDataRow(rawRow)) {
      skipped++;
      continue;
    }
    const cells = rawRow.map((c) => String(c ?? '').trim());
    if (isLedgerTitleRow(cells.filter(Boolean))) {
      skipped++;
      continue;
    }

    const data: Record<string, string> = {};
    headerPairs.forEach(({ raw: headerName, norm }, index) => {
      const col = columnByName.get(norm);
      const key = col?.col_key || colKeyFromName(headerName);
      data[key] = excelCellValue(rawRow[index]);
    });
    rows.push(data);
  }

  if (rows.length === 0) {
    return { error: emptyLedgerImportReason('Sheet1', headerIndex, headerPairs, moduleName) };
  }
  return { sheetName: '', rows, newColumnNames, skipped };
}

export function buildModuleExportSheet(
  columns: Array<{ name: string; col_key: string }>,
  sortedRows: Array<{ data_json: string }>,
  moduleName: string,
) {
  const exportCols = orderExportColumns(columns, moduleName);
  const data = sortedRows.map((r, index) => {
    const d = JSON.parse(r.data_json) as Record<string, string>;
    const out: Record<string, string> = {};
    for (const c of exportCols) {
      const norm = normalizeHeader(c.name);
      if (norm === '序号' && isProblemLedgerModule(moduleName)) {
        out[c.name] = d[c.col_key] ?? d[c.name] ?? String(index + 1);
      } else {
        out[c.name] = d[c.col_key] ?? d[c.name] ?? '';
      }
    }
    return out;
  });

  if (isProblemLedgerModule(moduleName)) {
    return {
      sheet: buildProblemLedgerExportAoa(exportCols, data),
      sheetName: problemLedgerExportSheetName(),
      cols: exportCols,
    };
  }

  return {
    sheet: null as unknown[][] | null,
    jsonData: data,
    sheetName: (moduleName || '台账').slice(0, 31),
    cols: exportCols,
  };
}

export function ledgerExportFilename(projectName: string, moduleName: string) {
  const date = new Date().toISOString().slice(0, 10);
  const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_').trim() || '台账';
  return `${safe(projectName)}-${safe(moduleName)}-${date}.xlsx`;
}
