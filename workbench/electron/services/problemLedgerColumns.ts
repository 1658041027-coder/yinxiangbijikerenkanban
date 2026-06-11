import { colKeyFromName } from './database.js';

export type ProblemLedgerColumnDef = {
  name: string;
  col_key: string;
  col_type: 'text' | 'date';
  sort_order: number;
};

/** Keep in sync with src/lib/problemLedgerColumns.ts */
export const LEGACY_PROBLEM_LEDGER_COLUMN_NAMES = [
  '序号',
  '问题产生时间',
  '问题所在项目',
  '问题类型',
  '问题属性',
  '问题描述',
  '整改措施',
  '备注',
];

export const PROBLEM_LEDGER_COLUMNS: ProblemLedgerColumnDef[] = [
  { name: '质量单类别', col_key: colKeyFromName('质量单类别'), col_type: 'text', sort_order: 0 },
  { name: '产生源类别', col_key: colKeyFromName('产生源类别'), col_type: 'text', sort_order: 1 },
  { name: '产生时间日期', col_key: colKeyFromName('产生时间日期'), col_type: 'date', sort_order: 2 },
  { name: '排查人员', col_key: colKeyFromName('排查人员'), col_type: 'text', sort_order: 3 },
  { name: '整改单编号', col_key: colKeyFromName('整改单编号'), col_type: 'text', sort_order: 4 },
  { name: '隐患描述', col_key: colKeyFromName('隐患描述'), col_type: 'text', sort_order: 5 },
  { name: '施工区域', col_key: colKeyFromName('施工区域'), col_type: 'text', sort_order: 6 },
  { name: '责任单位', col_key: colKeyFromName('责任单位'), col_type: 'text', sort_order: 7 },
  { name: '整改期限', col_key: colKeyFromName('整改期限'), col_type: 'date', sort_order: 8 },
  { name: '责任班组/负责人', col_key: colKeyFromName('责任班组/负责人'), col_type: 'text', sort_order: 9 },
  { name: '工区负责人', col_key: colKeyFromName('工区负责人'), col_type: 'text', sort_order: 10 },
  { name: '考核金额', col_key: colKeyFromName('考核金额'), col_type: 'text', sort_order: 11 },
  { name: '闭环情况', col_key: colKeyFromName('闭环情况'), col_type: 'text', sort_order: 12 },
  { name: '验证人员', col_key: colKeyFromName('验证人员'), col_type: 'text', sort_order: 13 },
  { name: '备注', col_key: colKeyFromName('备注'), col_type: 'text', sort_order: 14 },
];

export function getDefaultProblemLedgerColumns() {
  return PROBLEM_LEDGER_COLUMNS.map((col) => ({ ...col }));
}

export function shouldMigrateProblemLedgerColumns(columnNames: string[]): boolean {
  return columnNames.some((name) => LEGACY_PROBLEM_LEDGER_COLUMN_NAMES.includes(name));
}

export function problemLedgerStatsCategory(data: Record<string, string>): string {
  return data['质量单类别'] || data[PROBLEM_LEDGER_COLUMNS[0].col_key] || '未分类';
}

/** Keep in sync with src/lib/problemLedgerColumns.ts */
export const PROBLEM_LEDGER_HEADER_ALIASES: Record<string, string> = {
  质量单: '质量单类别',
  产生源: '产生源类别',
  源类别: '产生源类别',
  产生时间: '产生时间日期',
  产生日期: '产生时间日期',
  时间日期: '产生时间日期',
  排查人: '排查人员',
  整改编号: '整改单编号',
  单编号: '整改单编号',
  描述: '隐患描述',
  隐患: '隐患描述',
  区域: '施工区域',
  施工区: '施工区域',
  责任单位名称: '责任单位',
  期限: '整改期限',
  整改期限日期: '整改期限',
  责任班组: '责任班组/负责人',
  负责人: '责任班组/负责人',
  班组负责人: '责任班组/负责人',
  工区负责: '工区负责人',
  考核: '考核金额',
  金额: '考核金额',
  闭环: '闭环情况',
  验证: '验证人员',
  验证人: '验证人员',
};

export const PROBLEM_LEDGER_COLUMN_NAMES = PROBLEM_LEDGER_COLUMNS.map((c) => c.name);
