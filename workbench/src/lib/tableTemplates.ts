export type TableTemplate = {
  id: string;
  name: string;
  rows: number;
  cols: number;
  withHeader: boolean;
  created_at: string;
};

const STORAGE_KEY = 'personal-workbench-table-templates-v1';

const DEFAULT_TEMPLATES: TableTemplate[] = [
  { id: 'tpl-3x3', name: '3×3 基础表格', rows: 3, cols: 3, withHeader: false, created_at: '' },
  { id: 'tpl-4x5-header', name: '4×5 带表头', rows: 4, cols: 5, withHeader: true, created_at: '' },
];

export function loadTableTemplates(): TableTemplate[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_TEMPLATES];
    const list = JSON.parse(raw) as TableTemplate[];
    return Array.isArray(list) && list.length > 0 ? list : [...DEFAULT_TEMPLATES];
  } catch {
    return [...DEFAULT_TEMPLATES];
  }
}

function persist(list: TableTemplate[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

export function saveTableTemplate(input: Omit<TableTemplate, 'id' | 'created_at'>): TableTemplate {
  const list = loadTableTemplates();
  const row: TableTemplate = {
    id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: input.name.trim(),
    rows: input.rows,
    cols: input.cols,
    withHeader: input.withHeader,
    created_at: new Date().toISOString(),
  };
  list.unshift(row);
  persist(list);
  return row;
}

export function deleteTableTemplate(id: string) {
  const list = loadTableTemplates().filter((t) => t.id !== id);
  persist(list);
  return list;
}

export function formatTableTemplateLabel(t: TableTemplate) {
  const header = t.withHeader ? ' · 表头' : '';
  return `${t.name}（${t.rows}×${t.cols}${header}）`;
}
