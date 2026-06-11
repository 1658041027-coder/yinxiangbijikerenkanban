const STORAGE_KEY = 'ledger-column-widths-v1';

const DEFAULT_WIDTH = 120;
const MIN_WIDTH = 56;
const MAX_WIDTH = 480;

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

export function loadLedgerColumnWidths(moduleId: string): Record<string, number> {
  if (!moduleId) return {};
  return { ...(readStore()[moduleId] || {}) };
}

export function saveLedgerColumnWidth(moduleId: string, columnId: string, width: number) {
  if (!moduleId || !columnId) return;
  const clamped = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)));
  const store = readStore();
  const moduleWidths = { ...(store[moduleId] || {}), [columnId]: clamped };
  store[moduleId] = moduleWidths;
  writeStore(store);
}

export function defaultLedgerColumnWidth() {
  return DEFAULT_WIDTH;
}

export { MIN_WIDTH as LEDGER_COL_MIN_WIDTH, MAX_WIDTH as LEDGER_COL_MAX_WIDTH };
