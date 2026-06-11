import dayjs from 'dayjs';
import * as XLSX from 'xlsx';

export type LedgerStatsColumn = {
  id: string;
  name: string;
  col_key: string;
  col_type?: string;
};

export type LedgerStatsMeasure = 'count' | 'sum';

/** 单个分组维度（可自定义表头名） */
export type LedgerStatDimension = {
  id: string;
  columnId: string;
  /** 统计表列名，留空则用台账列名 */
  label: string;
};

export type LedgerStatsConfig = {
  dimensions: LedgerStatDimension[];
  dateColumnId: string;
  dateFrom: string;
  dateTo: string;
  measure: LedgerStatsMeasure;
  sumColumnId: string;
};

export type LedgerStatsResultRow = {
  /** 与当前启用的维度顺序一致 */
  cells: string[];
  value: number;
};

const STORAGE_PREFIX = 'ledger-stats-config-v2-';

export function newStatDimensionId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `stat-dim-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function emptyLedgerStatsConfig(): LedgerStatsConfig {
  return {
    dimensions: [],
    dateColumnId: '',
    dateFrom: '',
    dateTo: '',
    measure: 'count',
    sumColumnId: '',
  };
}

export function loadLedgerStatsConfig(
  moduleId: string,
  columns: LedgerStatsColumn[],
  moduleName?: string,
): LedgerStatsConfig {
  if (!moduleId) return suggestLedgerStatsConfig(columns, moduleName);
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${moduleId}`);
    if (!raw) return suggestLedgerStatsConfig(columns, moduleName);
    const parsed = JSON.parse(raw) as LedgerStatsConfig & Record<string, unknown>;
    const migrated = migrateLegacyConfig(parsed, columns);
    if (migrated) return sanitizeLedgerStatsConfig(migrated, columns, moduleName);
    return sanitizeLedgerStatsConfig(parsed, columns, moduleName);
  } catch {
    return suggestLedgerStatsConfig(columns, moduleName);
  }
}

export function saveLedgerStatsConfig(moduleId: string, config: LedgerStatsConfig) {
  if (!moduleId) return;
  localStorage.setItem(`${STORAGE_PREFIX}${moduleId}`, JSON.stringify(config));
}

function migrateLegacyConfig(
  legacy: Record<string, unknown>,
  columns: LedgerStatsColumn[],
): LedgerStatsConfig | null {
  const d1 = String(legacy.dim1ColumnId || '');
  const d2 = String(legacy.dim2ColumnId || '');
  if (!d1 && !d2) return null;
  const colIds = new Set(columns.map((c) => c.id));
  const dimensions: LedgerStatDimension[] = [];
  if (d1 && colIds.has(d1)) {
    dimensions.push({ id: newStatDimensionId(), columnId: d1, label: '' });
  }
  if (d2 && colIds.has(d2)) {
    dimensions.push({ id: newStatDimensionId(), columnId: d2, label: '' });
  }
  if (!dimensions.length) return null;
  return {
    dimensions,
    dateColumnId: String(legacy.dateColumnId || ''),
    dateFrom: String(legacy.dateFrom || ''),
    dateTo: String(legacy.dateTo || ''),
    measure: legacy.measure === 'sum' ? 'sum' : 'count',
    sumColumnId: String(legacy.sumColumnId || ''),
  };
}

function sanitizeLedgerStatsConfig(
  config: LedgerStatsConfig,
  columns: LedgerStatsColumn[],
  moduleName?: string,
): LedgerStatsConfig {
  const colIds = new Set(columns.map((c) => c.id));
  const dimensions = (config.dimensions || [])
    .filter((d) => d && d.columnId && colIds.has(d.columnId))
    .map((d) => ({
      id: d.id || newStatDimensionId(),
      columnId: d.columnId,
      label: (d.label || '').trim(),
    }));
  const fallback = suggestLedgerStatsConfig(columns, moduleName);
  return {
    dimensions: dimensions.length ? dimensions : fallback.dimensions,
    dateColumnId: config.dateColumnId && colIds.has(config.dateColumnId)
      ? config.dateColumnId
      : fallback.dateColumnId,
    dateFrom: config.dateFrom || '',
    dateTo: config.dateTo || '',
    measure: config.measure === 'sum' ? 'sum' : 'count',
    sumColumnId: config.sumColumnId && colIds.has(config.sumColumnId)
      ? config.sumColumnId
      : fallback.sumColumnId,
  };
}

export function parseLedgerRowData(dataJson: string): Record<string, string> {
  try {
    return JSON.parse(dataJson || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export function getLedgerCellValue(
  data: Record<string, string>,
  col: LedgerStatsColumn | undefined,
): string {
  if (!col) return '';
  return String(data[col.col_key] ?? data[col.name] ?? '').trim();
}

export function normalizeLedgerDateValue(raw: string): string | null {
  const text = (raw || '').trim();
  if (!text) return null;
  const normalized = text.replace(/\./g, '-').replace(/\//g, '-');
  const d = dayjs(normalized);
  if (d.isValid()) return d.format('YYYY-MM-DD');
  const m = text.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (m) {
    const parsed = dayjs(`${m[1]}-${m[2]}-${m[3]}`);
    if (parsed.isValid()) return parsed.format('YYYY-MM-DD');
  }
  return null;
}

export function parseLedgerNumber(raw: string): number {
  const text = (raw || '').trim();
  if (!text) return 0;
  const cleaned = text.replace(/[,，\s元￥¥]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function findColumnByNames(columns: LedgerStatsColumn[], names: string[]) {
  for (const name of names) {
    const hit = columns.find((c) => c.name === name || c.name.includes(name));
    if (hit) return hit;
  }
  return undefined;
}

function makeDimension(col: LedgerStatsColumn | undefined, label = ''): LedgerStatDimension | null {
  if (!col) return null;
  return { id: newStatDimensionId(), columnId: col.id, label };
}

/** 首次使用时的建议维度（可再自行增删） */
export function suggestLedgerStatsConfig(
  columns: LedgerStatsColumn[],
  moduleName?: string,
): LedgerStatsConfig {
  const base = emptyLedgerStatsConfig();
  if (!columns.length) return base;

  const isProblem = moduleName === '隐患台账' || moduleName === '问题台账';
  const dims: LedgerStatDimension[] = [];
  const d1 = makeDimension(findColumnByNames(columns, isProblem
    ? ['责任班组', '班组', '产生源类别', '责任单位']
    : ['厂家', '班组', '单位', '类别']), isProblem ? '筛选班组' : '');
  const d2 = makeDimension(findColumnByNames(columns, isProblem
    ? ['质量单类别', '类型', '问题类型']
    : ['类型', '类别', '状态']), isProblem ? '筛选类型' : '');
  if (d1) dims.push(d1);
  if (d2) dims.push(d2);

  const dateCol = columns.find((c) => c.col_type === 'date')
    || findColumnByNames(columns, isProblem
      ? ['产生时间日期', '产生时间', '浇筑/委托日期', '实验日期']
      : ['日期', '时间', '浇筑']);
  const sumCol = findColumnByNames(columns, ['考核金额', '金额', '取样数量', '数量']);

  return {
    dimensions: dims,
    dateColumnId: dateCol?.id || '',
    dateFrom: '',
    dateTo: '',
    measure: sumCol ? 'sum' : 'count',
    sumColumnId: sumCol?.id || '',
  };
}

export function activeDimensions(config: LedgerStatsConfig) {
  return config.dimensions.filter((d) => d.columnId);
}

export function dimensionHeaderLabels(
  config: LedgerStatsConfig,
  columns: LedgerStatsColumn[],
): string[] {
  return activeDimensions(config).map((d) => {
    if (d.label.trim()) return d.label.trim();
    return columns.find((c) => c.id === d.columnId)?.name || '维度';
  });
}

export function computeLedgerStats(
  rows: Array<{ data_json: string }>,
  columns: LedgerStatsColumn[],
  config: LedgerStatsConfig,
): LedgerStatsResultRow[] {
  const dims = activeDimensions(config);
  const dimCols = dims.map((d) => ({
    dim: d,
    col: columns.find((c) => c.id === d.columnId),
  }));
  const dateCol = columns.find((c) => c.id === config.dateColumnId);
  const sumCol = columns.find((c) => c.id === config.sumColumnId);

  const from = config.dateFrom.trim();
  const to = config.dateTo.trim();

  const bucket = new Map<string, { cells: string[]; value: number }>();

  for (const row of rows) {
    const data = parseLedgerRowData(row.data_json);

    if (dateCol && (from || to)) {
      const cellDate = normalizeLedgerDateValue(getLedgerCellValue(data, dateCol));
      if (!cellDate) continue;
      if (from && cellDate < from) continue;
      if (to && cellDate > to) continue;
    }

    const cells = dimCols.length
      ? dimCols.map(({ col }) => (col ? (getLedgerCellValue(data, col) || '（未填）') : '（未填）'))
      : ['全部'];

    const key = cells.join('\0');
    const add = config.measure === 'sum'
      ? (sumCol ? parseLedgerNumber(getLedgerCellValue(data, sumCol)) : 0)
      : 1;

    const prev = bucket.get(key);
    if (prev) {
      prev.value += add;
    } else {
      bucket.set(key, { cells, value: add });
    }
  }

  return [...bucket.values()].sort((a, b) => {
    for (let i = 0; i < Math.max(a.cells.length, b.cells.length); i += 1) {
      const c = (a.cells[i] || '').localeCompare(b.cells[i] || '', 'zh-CN');
      if (c !== 0) return c;
    }
    return 0;
  });
}

export function downloadLedgerStatsWorkbook(
  results: LedgerStatsResultRow[],
  config: LedgerStatsConfig,
  columns: LedgerStatsColumn[],
  filename: string,
) {
  const dimHeaders = dimensionHeaderLabels(config, columns);
  const measureLabel = config.measure === 'sum'
    ? (columns.find((c) => c.id === config.sumColumnId)?.name || '求和')
    : '份数或者金额';

  const header = [...dimHeaders, '筛选开始时间', '筛选截止时间', measureLabel];
  const rangeLabelFrom = config.dateFrom || '不限';
  const rangeLabelTo = config.dateTo || '不限';

  const aoa: (string | number)[][] = [header];
  for (const row of results) {
    aoa.push([
      ...row.cells,
      rangeLabelFrom,
      rangeLabelTo,
      row.value,
    ]);
  }
  if (results.length === 0) {
    aoa.push([...dimHeaders.map(() => ''), rangeLabelFrom, rangeLabelTo, 0]);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = header.map((h) => ({ wch: Math.min(24, Math.max(10, h.length + 4)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '统计');
  const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
