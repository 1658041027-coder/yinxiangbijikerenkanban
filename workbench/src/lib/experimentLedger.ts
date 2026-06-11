import { colKeyFromName } from '@/lib/ledgerExcel';

export const EXP_COL_ENTRUST = '委托单编号';
export const EXP_COL_REPORT = '试验报告编号';
export const EXP_COL_APPROVAL = '报审编号';

export type ExperimentLedgerPendingItem = {
  id: string;
  projectId: string;
  projectName: string;
  moduleId: string;
  title: string;
  meta: string;
};

export function ledgerCell(data: Record<string, string>, colName: string): string {
  return String(data[colName] ?? data[colKeyFromName(colName)] ?? '').trim();
}

export function isLedgerFilled(value: string): boolean {
  const v = value.trim();
  return v.length > 0 && v !== '/';
}

export function experimentRowTitle(data: Record<string, string>): string {
  return (
    ledgerCell(data, '单位工程名称')
    || ledgerCell(data, '材料名称')
    || ledgerCell(data, '使用部位')
    || '（未命名）'
  );
}

export function experimentRowMeta(projectName: string, data: Record<string, string>): string {
  const date = ledgerCell(data, '浇筑/委托日期') || ledgerCell(data, '实验日期');
  return [projectName, ledgerCell(data, '实验类别') || undefined, date || undefined].filter(Boolean).join(' · ');
}

/** 看板摘要：主标题单位工程名称，副标题使用部位 · 实验类别 */
export function experimentLedgerBriefDisplay(data: Record<string, string>): { title: string; meta: string } {
  const title = ledgerCell(data, '单位工程名称') || '（无单位工程）';
  const meta = [ledgerCell(data, '使用部位'), ledgerCell(data, '实验类别')].filter(Boolean).join(' · ');
  return { title, meta: meta || '—' };
}

export const experimentEntrustDisplay = experimentLedgerBriefDisplay;
export const experimentReportDisplay = experimentLedgerBriefDisplay;
export const experimentApprovalDisplay = experimentLedgerBriefDisplay;

export function buildExperimentPendingLists(
  projects: Array<{ id: string; name: string }>,
  getPack: (projectId: string) => { moduleId: string; rows: Array<{ id: string; data: Record<string, string> }> } | null,
  limit = 50,
) {
  const pendingEntrust: ExperimentLedgerPendingItem[] = [];
  const pendingExperiment: ExperimentLedgerPendingItem[] = [];
  const pendingApproval: ExperimentLedgerPendingItem[] = [];

  for (const project of projects) {
    const pack = getPack(project.id);
    if (!pack) continue;
    for (const row of pack.rows) {
      const base = {
        id: row.id,
        projectId: project.id,
        projectName: project.name,
        moduleId: pack.moduleId,
      };
      if (!isLedgerFilled(ledgerCell(row.data, EXP_COL_ENTRUST))) {
        const display = experimentEntrustDisplay(row.data);
        pendingEntrust.push({ ...base, title: display.title, meta: display.meta });
      }
      if (!isLedgerFilled(ledgerCell(row.data, EXP_COL_REPORT))) {
        const display = experimentReportDisplay(row.data);
        pendingExperiment.push({ ...base, title: display.title, meta: display.meta });
      }
      if (!isLedgerFilled(ledgerCell(row.data, EXP_COL_APPROVAL))) {
        const display = experimentApprovalDisplay(row.data);
        pendingApproval.push({ ...base, title: display.title, meta: display.meta });
      }
    }
  }

  return {
    pendingEntrust: pendingEntrust.slice(0, limit),
    pendingExperiment: pendingExperiment.slice(0, limit),
    pendingApproval: pendingApproval.slice(0, limit),
  };
}
