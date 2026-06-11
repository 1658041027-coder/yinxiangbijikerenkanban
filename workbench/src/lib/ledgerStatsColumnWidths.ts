const STORAGE_KEY = 'ledger-stats-column-widths-v1';

const DEFAULT_WIDTH = 140;
const MIN_WIDTH = 72;
const LAYOUT_MIN_WIDTH = 112;
const MAX_WIDTH = 520;

type WidthStore = Record<string, Record<string, number>>;

function readStore(): WidthStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as WidthStore;
  } catch {
    return {};
  }
}

function writeStore(store: WidthStore) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

export function defaultStatsColumnWidth(label: string) {
  const len = (label || '').trim().length;
  const base = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, len * 14 + 56));
  if (/部位|描述|名称|工程/.test(label)) {
    return Math.min(MAX_WIDTH, Math.max(base, 180));
  }
  return Math.min(MAX_WIDTH, Math.max(base, 120));
}

export function loadStatsColumnWidths(moduleId: string): Record<string, number> {
  if (!moduleId) return {};
  return { ...(readStore()[moduleId] || {}) };
}

export function saveStatsColumnWidth(moduleId: string, columnKey: string, width: number) {
  if (!moduleId || !columnKey) return;
  const clamped = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)));
  const store = readStore();
  const moduleWidths = { ...(store[moduleId] || {}), [columnKey]: clamped };
  store[moduleId] = moduleWidths;
  writeStore(store);
}

export { MIN_WIDTH as STATS_COL_MIN_WIDTH, LAYOUT_MIN_WIDTH as STATS_COL_LAYOUT_MIN_WIDTH, MAX_WIDTH as STATS_COL_MAX_WIDTH };
