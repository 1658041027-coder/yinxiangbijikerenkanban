import { ipcMain, dialog, BrowserWindow, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import * as XLSX from 'xlsx';
import {
  getDb,
  ensureDbInit,
  nowIso,
  colKeyFromName,
  getDefaultExperimentColumns,
  getDefaultProblemLedgerColumns,
  shouldMigrateProblemLedgerColumns,
  problemLedgerStatsCategory,
  PROBLEM_LEDGER_COLUMNS,
} from './services/database.js';
import { ledgerExportFilename, normalizeHeader, parseLedgerRawRows, pickLedgerSheet, buildModuleExportSheet, detectWrongLedgerModuleHint } from './services/ledgerExcel.js';
import { nextModuleRowSortOrder, sortModuleRows } from './services/moduleRowOrder.js';
import { getFilesDir } from './services/paths.js';
import { extractTextFromFile, knowledgeIndexContent, stripHtml } from './services/extract.js';
import { buildFilePreviewHtml } from './services/knowledgePreview.js';
import { indexDocument, removeDocument, searchAll, isEsReady, initSearch } from './services/search.js';
import { localSearchAll, localSearchKnowledge } from './services/localSearch.js';
import { enrichSearchHitsWithJumpTarget } from './services/searchEnrich.js';
import { rebuildFtsIndex, getSearchIndexStatus } from './services/ftsIndex.js';
import { deleteKnowledgeFileText, extractAndCacheKnowledgeFileText, getKnowledgeFileText } from './services/knowledgeFileText.js';
import { buildExperimentPendingLists } from './services/experimentLedger.js';
import { readProblemRowsFromPath, writeProblemsExportXlsx } from './services/problemsExcel.js';
import { startEpubPythonService } from './services/epubPythonService.js';

function rowToObj(row: Record<string, unknown>) {
  return { ...row };
}

function pickDefaultModuleId(modules: Array<{ id: string; name: string }>) {
  const exp = modules.find((m) => m.name === '试验台账');
  const prob = modules.find((m) => m.name === '隐患台账');
  return exp?.id || prob?.id || modules[0]?.id || null;
}

function resolveActiveModuleId(
  modules: Array<{ id: string; name: string }>,
  options?: { preferModuleId?: string | null; keepModuleId?: string | null },
) {
  let nextModuleId = pickDefaultModuleId(modules);
  if (options?.preferModuleId && modules.some((m) => m.id === options.preferModuleId)) {
    nextModuleId = options.preferModuleId;
  } else if (options?.keepModuleId && modules.some((m) => m.id === options.keepModuleId)) {
    nextModuleId = options.keepModuleId;
  }
  return nextModuleId;
}

function migrateProblemLedgerColumnsIfNeeded(db: ReturnType<typeof getDb>, moduleId: string) {
  const mod = db.prepare('SELECT id, name FROM project_modules WHERE id = ?').get(moduleId) as
    | { id: string; name: string }
    | undefined;
  if (!mod || mod.name !== '隐患台账') return;

  const existing = db.prepare('SELECT name FROM module_columns WHERE module_id = ?').all(moduleId) as Array<{ name: string }>;
  const names = existing.map((c) => c.name);
  if (!shouldMigrateProblemLedgerColumns(names)) return;

  db.prepare('DELETE FROM module_columns WHERE module_id = ?').run(moduleId);
  const insert = db.prepare(
    'INSERT INTO module_columns (id, module_id, name, col_key, col_type, sort_order) VALUES (?,?,?,?,?,?)',
  );
  for (const col of PROBLEM_LEDGER_COLUMNS) {
    insert.run(uuidv4(), moduleId, col.name, col.col_key, col.col_type, col.sort_order);
  }
}

function fetchModuleData(db: ReturnType<typeof getDb>, moduleId: string, options?: { includeRows?: boolean }) {
  migrateProblemLedgerColumnsIfNeeded(db, moduleId);
  const module = db.prepare('SELECT * FROM project_modules WHERE id = ?').get(moduleId);
  const columns = db.prepare('SELECT * FROM module_columns WHERE module_id = ? ORDER BY sort_order').all(moduleId);
  if (options?.includeRows === false) {
    return { module, columns, rows: [] };
  }
  const rows = db.prepare('SELECT * FROM module_rows WHERE module_id = ? ORDER BY sort_order ASC, created_at ASC, id ASC').all(moduleId);
  return { module, columns, rows: sortModuleRows(rows.map((r) => rowToObj(r as Record<string, unknown>))) };
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function registerIpcHandlers() {
  const bindHandle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = ((channel: string, listener: (...args: unknown[]) => unknown) => {
    return bindHandle(channel, async (event, ...args) => {
      if (channel !== 'app:getStatus' && channel !== 'app:reconnectEs' && channel !== 'app:reindexSearch') {
        await ensureDbInit();
      }
      return listener(event, ...args);
    });
  }) as typeof ipcMain.handle;

  ipcMain.handle('app:getStatus', async () => {
    await ensureDbInit();
    const searchIndex = getSearchIndexStatus();
    return {
      esReady: isEsReady(),
      ftsCount: searchIndex.count,
      ftsReady: searchIndex.ready,
      ftsRebuilding: searchIndex.rebuilding,
    };
  });

  ipcMain.handle('app:reconnectEs', async () => initSearch());

  ipcMain.handle('app:reindexSearch', async () => {
    await ensureDbInit();
    const count = await rebuildFtsIndex();
    return { ok: true, count, message: `已重建本地搜索索引，共 ${count} 条` };
  });

  ipcMain.handle('epub:startService', async () => startEpubPythonService());

  ipcMain.handle('appSettings:get', async () => {
    const { loadAppSettings } = await import('./services/appSettings.js');
    return loadAppSettings();
  });

  ipcMain.handle('appSettings:save', async (_e, settings: Record<string, unknown>) => {
    const { saveAppSettings } = await import('./services/appSettings.js');
    saveAppSettings(settings || {});
    return true;
  });

  // ---- 看板 ----
  ipcMain.handle('dashboard:get', () => {
    const db = getDb();
    const pendingTasks = db.prepare(
      `SELECT * FROM task_records
       WHERE LOWER(TRIM(COALESCE(status, 'pending'))) NOT IN ('done', 'completed', '完成', '已完成')
       ORDER BY occurred_at DESC LIMIT 50`
    ).all();
    const pendingTodos = db.prepare(
      `SELECT * FROM todos
       WHERE LOWER(TRIM(COALESCE(status, 'pending'))) NOT IN ('done', 'completed', '完成', '已完成')
       ORDER BY due_date ASC LIMIT 50`
    ).all();
    const recentNotes = db.prepare(
      `SELECT * FROM important_notes ORDER BY occurred_at DESC LIMIT 10`
    ).all();
    const todayTodos = db.prepare(
      `SELECT * FROM todos WHERE date(due_date) = date('now','localtime') OR status = 'pending' ORDER BY due_date ASC LIMIT 20`
    ).all();

    const projects = db.prepare('SELECT id, name FROM projects ORDER BY updated_at DESC').all() as Array<{ id: string; name: string }>;
    const experimentPending = buildExperimentPendingLists(projects, (projectId) => {
      ensureProjectLedgerModules(db, projectId);
      const expMod = db.prepare('SELECT id FROM project_modules WHERE project_id = ? AND name = ?')
        .get(projectId, '试验台账') as { id: string } | undefined;
      if (!expMod) return null;
      const rows = db.prepare('SELECT id, data_json FROM module_rows WHERE module_id = ?').all(expMod.id) as Array<{ id: string; data_json: string }>;
      return {
        moduleId: expMod.id,
        rows: rows.map((r) => {
          try {
            return { id: r.id, data: JSON.parse(r.data_json) as Record<string, string> };
          } catch {
            return { id: r.id, data: {} };
          }
        }),
      };
    });

    return { pendingTasks, pendingTodos, recentNotes, todayTodos, ...experimentPending };
  });

  // ---- 任务分级 ----
  ipcMain.handle('levels:list', () => getDb().prepare('SELECT * FROM task_levels ORDER BY sort_order').all());
  ipcMain.handle('levels:create', (_e, name: string) => {
    const id = uuidv4();
    getDb().prepare('INSERT INTO task_levels (id, name, sort_order) VALUES (?, ?, ?)').run(
      id, name, Date.now()
    );
    return { id, name };
  });
  ipcMain.handle('levels:delete', (_e, id: string) => {
    getDb().prepare('DELETE FROM task_levels WHERE id = ?').run(id);
    return true;
  });

  // ---- 重要记事 ----
  ipcMain.handle('importantNotes:list', () =>
    getDb().prepare('SELECT * FROM important_notes ORDER BY occurred_at DESC').all()
  );
  ipcMain.handle('importantNotes:save', (_e, data: Record<string, string>) => {
    const db = getDb();
    const ts = nowIso();
    const id = data.id || uuidv4();
    const exists = db.prepare('SELECT id FROM important_notes WHERE id = ?').get(id);
    if (exists) {
      db.prepare(`UPDATE important_notes SET occurred_at=?, location=?, event=?, remark=?, memo=?, updated_at=? WHERE id=?`)
        .run(data.occurred_at, data.location, data.event, data.remark, data.memo || '', ts, id);
    } else {
      db.prepare(`INSERT INTO important_notes (id, occurred_at, location, event, remark, memo, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`)
        .run(id, data.occurred_at, data.location, data.event, data.remark, data.memo || '', ts, ts);
    }
    indexDocument({
      doc_id: id,
      doc_type: 'important_note',
      title: data.event,
      content: [data.location, data.event, data.remark, data.memo].filter(Boolean).join(' '),
    });
    return { id };
  });
  ipcMain.handle('importantNotes:delete', (_e, id: string) => {
    getDb().prepare('DELETE FROM important_notes WHERE id = ?').run(id);
    removeDocument('important_note', id);
    return true;
  });

  // ---- 任务记录 ----
  ipcMain.handle('tasks:list', () =>
    getDb().prepare('SELECT t.*, l.name as level_name FROM task_records t LEFT JOIN task_levels l ON t.level_id=l.id ORDER BY occurred_at DESC').all()
  );
  ipcMain.handle('tasks:save', (_e, data: Record<string, string>) => {
    const db = getDb();
    const ts = nowIso();
    const id = data.id || uuidv4();
    const exists = db.prepare('SELECT id FROM task_records WHERE id = ?').get(id);
    if (exists) {
      db.prepare(`UPDATE task_records SET occurred_at=?, description=?, level_id=?, status=?, due_date=?, result=?, remark=?, memo=?, updated_at=? WHERE id=?`)
        .run(data.occurred_at, data.description, data.level_id || null, data.status, data.due_date, data.result, data.remark, data.memo || '', ts, id);
    } else {
      db.prepare(`INSERT INTO task_records (id, occurred_at, description, level_id, status, due_date, result, remark, memo, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, data.occurred_at, data.description, data.level_id || null, data.status || 'pending', data.due_date, data.result, data.remark, data.memo || '', ts, ts);
    }
    indexDocument({
      doc_id: id,
      doc_type: 'task',
      title: data.description,
      content: [data.description, data.result, data.remark, data.memo].filter(Boolean).join(' '),
    });
    return { id };
  });
  ipcMain.handle('tasks:delete', (_e, id: string) => {
    getDb().prepare('DELETE FROM task_records WHERE id = ?').run(id);
    removeDocument('task', id);
    return true;
  });

  // ---- 待办 ----
  ipcMain.handle('todos:list', () => getDb().prepare('SELECT * FROM todos ORDER BY due_date ASC').all());
  ipcMain.handle('todos:save', (_e, data: Record<string, string>) => {
    const db = getDb();
    const ts = nowIso();
    const id = data.id || uuidv4();
    const exists = db.prepare('SELECT id FROM todos WHERE id = ?').get(id);
    if (exists) {
      db.prepare(`UPDATE todos SET title=?, occurred_at=?, due_date=?, status=?, remark=?, memo=?, updated_at=? WHERE id=?`)
        .run(data.title, data.occurred_at || data.due_date, data.due_date, data.status, data.remark, data.memo || '', ts, id);
    } else {
      db.prepare(`INSERT INTO todos (id, title, occurred_at, due_date, status, remark, memo, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(id, data.title, data.occurred_at || data.due_date, data.due_date, data.status || 'pending', data.remark, data.memo || '', ts, ts);
    }
    indexDocument({ doc_id: id, doc_type: 'todo', title: data.title, content: [data.title, data.remark, data.memo].filter(Boolean).join(' ') });
    return { id };
  });
  ipcMain.handle('todos:delete', (_e, id: string) => {
    getDb().prepare('DELETE FROM todos WHERE id = ?').run(id);
    removeDocument('todo', id);
    return true;
  });

  // ---- 会议 ----
  ipcMain.handle('meetings:list', () => getDb().prepare('SELECT * FROM meetings ORDER BY occurred_at DESC').all());
  ipcMain.handle('meetings:save', (_e, data: Record<string, string>) => {
    const db = getDb();
    const ts = nowIso();
    const id = data.id || uuidv4();
    const exists = db.prepare('SELECT id FROM meetings WHERE id = ?').get(id);
    if (exists) {
      db.prepare(`UPDATE meetings SET occurred_at=?, title=?, participants=?, summary=?, memo=?, updated_at=? WHERE id=?`)
        .run(data.occurred_at, data.title, data.participants, data.summary, data.memo || '', ts, id);
    } else {
      db.prepare(`INSERT INTO meetings (id, occurred_at, title, participants, summary, memo, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`)
        .run(id, data.occurred_at, data.title, data.participants, data.summary, data.memo || '', ts, ts);
    }
    indexDocument({
      doc_id: id,
      doc_type: 'meeting',
      title: data.title,
      content: [stripHtml(data.summary || ''), data.participants, data.memo].filter(Boolean).join(' '),
    });
    return { id };
  });
  ipcMain.handle('meetings:delete', (_e, id: string) => {
    getDb().prepare('DELETE FROM meetings WHERE id = ?').run(id);
    removeDocument('meeting', id);
    return true;
  });

  // ---- 项目 ----
  ipcMain.handle('projects:list', () => getDb().prepare('SELECT * FROM projects ORDER BY updated_at DESC').all());
  ipcMain.handle('projects:create', (_e, name: string, description?: string) => {
    const db = getDb();
    const ts = nowIso();
    const id = uuidv4();
    db.prepare('INSERT INTO projects (id, name, description, created_at, updated_at) VALUES (?,?,?,?,?)')
      .run(id, name, description || '', ts, ts);

    const expModId = uuidv4();
    const probModId = uuidv4();
    db.prepare('INSERT INTO project_modules (id, project_id, name, module_type, sort_order, created_at) VALUES (?,?,?,?,?,?)')
      .run(expModId, id, '试验台账', 'ledger', 0, ts);
    db.prepare('INSERT INTO project_modules (id, project_id, name, module_type, sort_order, created_at) VALUES (?,?,?,?,?,?)')
      .run(probModId, id, '隐患台账', 'ledger', 1, ts);

    for (const col of getDefaultExperimentColumns()) {
      db.prepare('INSERT INTO module_columns (id, module_id, name, col_key, col_type, sort_order) VALUES (?,?,?,?,?,?)')
        .run(uuidv4(), expModId, col.name, col.col_key, col.col_type, col.sort_order);
    }
    for (const col of getDefaultProblemLedgerColumns()) {
      db.prepare('INSERT INTO module_columns (id, module_id, name, col_key, col_type, sort_order) VALUES (?,?,?,?,?,?)')
        .run(uuidv4(), probModId, col.name, col.col_key, col.col_type, col.sort_order);
    }
    return { id };
  });
  ipcMain.handle('projects:update', (_e, id: string, data: Record<string, string>) => {
    getDb()
      .prepare(
        `UPDATE projects SET
          name=?,
          description=?,
          start_date=?,
          location=?,
          owner_name=?,
          general_contractor=?,
          design_party=?,
          supervision_party=?,
          construction_party=?,
          updated_at=?
        WHERE id=?`,
      )
      .run(
        data.name,
        data.description || '',
        data.start_date || '',
        data.location || '',
        data.owner_name || '',
        data.general_contractor || '',
        data.design_party || '',
        data.supervision_party || '',
        data.construction_party || '',
        nowIso(),
        id,
      );
    return true;
  });
  ipcMain.handle('projects:delete', (_e, id: string) => {
    getDb().prepare('DELETE FROM projects WHERE id = ?').run(id);
    return true;
  });
  ipcMain.handle('projects:getDetail', (_e, projectId: string) => {
    const db = getDb();
    ensureProjectLedgerModules(db, projectId);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    const modules = db.prepare('SELECT * FROM project_modules WHERE project_id = ? ORDER BY sort_order').all(projectId);
    const notes = db.prepare('SELECT * FROM project_notes WHERE project_id = ? ORDER BY updated_at DESC').all(projectId);
    return { project, modules, notes };
  });

  ipcMain.handle(
    'projects:loadWorkspace',
    (
      _e,
      projectId: string,
      options?: { preferModuleId?: string | null; keepModuleId?: string | null; skipModuleRows?: boolean },
    ) => {
      const db = getDb();
      ensureProjectLedgerModules(db, projectId);
      const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
      const modules = db.prepare('SELECT * FROM project_modules WHERE project_id = ? ORDER BY sort_order').all(projectId) as Array<{ id: string; name: string }>;
      const notes = db.prepare('SELECT * FROM project_notes WHERE project_id = ? ORDER BY updated_at DESC').all(projectId);
      const activeModuleId = resolveActiveModuleId(modules, options);
      const moduleData = activeModuleId
        ? fetchModuleData(db, activeModuleId, { includeRows: !options?.skipModuleRows })
        : null;
      return { project, modules, notes, activeModuleId, moduleData };
    },
  );

  ipcMain.handle('projects:stats', (_e, projectId: string) => {
    const db = getDb();
    const modules = db.prepare('SELECT * FROM project_modules WHERE project_id = ?').all(projectId) as Array<{ id: string; name: string }>;
    const expMod = modules.find((m) => m.name === '试验台账');
    const probMod = modules.find((m) => m.name === '隐患台账');

    let experiment = { byCategory: [] as Array<{ name: string; count: number }>, reported: 0, entrusted: 0, total: 0 };
    if (expMod) {
      const totalRow = db.prepare('SELECT COUNT(*) as c FROM module_rows WHERE module_id = ?').get(expMod.id) as { c: number };
      const rows = db.prepare('SELECT data_json FROM module_rows WHERE module_id = ?').all(expMod.id) as Array<{ data_json: string }>;
      const catMap = new Map<string, number>();
      let reported = 0;
      let entrusted = 0;
      for (const r of rows) {
        const d = JSON.parse(r.data_json) as Record<string, string>;
        const cat = d['实验类别'] || d[colKeyFromName('实验类别')] || '未分类';
        catMap.set(cat, (catMap.get(cat) || 0) + 1);
        const reportNo = d['试验报告编号'] || d[colKeyFromName('试验报告编号')] || '';
        const entrustNo = d['委托单编号'] || d[colKeyFromName('委托单编号')] || '';
        if (String(reportNo).trim() && String(reportNo).trim() !== '/') reported++;
        if (String(entrustNo).trim()) entrusted++;
      }
      experiment = {
        byCategory: [...catMap.entries()].map(([name, count]) => ({ name, count })),
        reported,
        entrusted,
        total: totalRow?.c ?? rows.length,
      };
    }

    let problem = { total: 0, byType: [] as Array<{ name: string; count: number }> };
    if (probMod) {
      const totalRow = db.prepare('SELECT COUNT(*) as c FROM module_rows WHERE module_id = ?').get(probMod.id) as { c: number };
      const rows = db.prepare('SELECT data_json FROM module_rows WHERE module_id = ?').all(probMod.id) as Array<{ data_json: string }>;
      const typeMap = new Map<string, number>();
      for (const r of rows) {
        const d = JSON.parse(r.data_json) as Record<string, string>;
        const t = problemLedgerStatsCategory(d);
        typeMap.set(t, (typeMap.get(t) || 0) + 1);
      }
      problem = { total: totalRow?.c ?? rows.length, byType: [...typeMap.entries()].map(([name, count]) => ({ name, count })) };
    }

    return { experiment, problem };
  });

  // ---- 项目模块/台账 ----
  ipcMain.handle('modules:get', (_e, moduleId: string) => fetchModuleData(getDb(), moduleId));

  ipcMain.handle('modules:create', (_e, projectId: string, name: string) => {
    const id = uuidv4();
    const ts = nowIso();
    getDb().prepare('INSERT INTO project_modules (id, project_id, name, module_type, sort_order, created_at) VALUES (?,?,?,?,?,?)')
      .run(id, projectId, name, 'ledger', Date.now(), ts);
    return { id };
  });

  ipcMain.handle('modules:delete', (_e, moduleId: string) => {
    getDb().prepare('DELETE FROM module_columns WHERE module_id = ?').run(moduleId);
    getDb().prepare('DELETE FROM module_rows WHERE module_id = ?').run(moduleId);
    getDb().prepare('DELETE FROM project_modules WHERE id = ?').run(moduleId);
    return true;
  });

  ipcMain.handle('modules:addColumn', (_e, moduleId: string, name: string, colType = 'text') => {
    const id = uuidv4();
    const key = colKeyFromName(name);
    const order = (getDb().prepare('SELECT COUNT(*) as c FROM module_columns WHERE module_id = ?').get(moduleId) as { c: number }).c;
    getDb().prepare('INSERT INTO module_columns (id, module_id, name, col_key, col_type, sort_order) VALUES (?,?,?,?,?,?)')
      .run(id, moduleId, name, key, colType, order);
    return { id, col_key: key };
  });

  ipcMain.handle('modules:deleteColumn', (_e, columnId: string) => {
    const db = getDb();
    const col = db.prepare('SELECT id, module_id, name, col_key FROM module_columns WHERE id = ?').get(columnId) as
      | { id: string; module_id: string; name: string; col_key: string }
      | undefined;
    if (!col) return false;

    const rows = db.prepare('SELECT id, data_json FROM module_rows WHERE module_id = ?').all(col.module_id) as Array<{ id: string; data_json: string }>;
    const updateRow = db.prepare('UPDATE module_rows SET data_json = ?, updated_at = ? WHERE id = ?');
    const ts = nowIso();
    for (const row of rows) {
      try {
        const data = JSON.parse(row.data_json || '{}') as Record<string, string>;
        delete data[col.col_key];
        delete data[col.name];
        updateRow.run(JSON.stringify(data), ts, row.id);
      } catch {
        /* ignore malformed row data */
      }
    }

    db.prepare('DELETE FROM module_columns WHERE id = ?').run(columnId);
    return true;
  });

  ipcMain.handle('modules:saveRow', (_e, moduleId: string, data: Record<string, string>, rowId?: string) => {
    const db = getDb();
    const ts = nowIso();
    const id = rowId || uuidv4();
    const json = JSON.stringify(data);
    const exists = db.prepare('SELECT id, created_at, sort_order FROM module_rows WHERE id = ?').get(id) as
      | { id: string; created_at: string; sort_order: number }
      | undefined;
    if (exists) {
      db.prepare('UPDATE module_rows SET data_json=?, updated_at=? WHERE id=?').run(json, ts, id);
    } else {
      const sortOrder = nextModuleRowSortOrder(db, moduleId);
      db.prepare('INSERT INTO module_rows (id, module_id, data_json, created_at, updated_at, sort_order) VALUES (?,?,?,?,?,?)')
        .run(id, moduleId, json, ts, ts, sortOrder);
    }
    const text = Object.values(data).join(' ');
    indexDocument({ doc_id: id, doc_type: 'ledger_row', title: data['材料名称'] || data['问题描述'] || '台账', content: text, project_id: moduleId });
    return { id };
  });

  ipcMain.handle('modules:deleteRow', (_e, rowId: string) => {
    getDb().prepare('DELETE FROM module_rows WHERE id = ?').run(rowId);
    removeDocument('ledger_row', rowId);
    return true;
  });

  ipcMain.handle('modules:deleteRows', (_e, rowIds: string[]) => {
    const db = getDb();
    const del = db.prepare('DELETE FROM module_rows WHERE id = ?');
    for (const rowId of rowIds) {
      del.run(rowId);
      removeDocument('ledger_row', rowId);
    }
    return true;
  });

  ipcMain.handle('modules:importLedgerData', (_e, moduleId: string, payload: {
    rows: Record<string, string>[];
    newColumnNames: string[];
    mode: 'append' | 'replace';
  }) => {
    const db = getDb();
    const { rows, newColumnNames, mode } = payload;

    if (mode === 'replace') {
      db.prepare('DELETE FROM module_rows WHERE module_id = ?').run(moduleId);
    }

    const existingCols = db.prepare('SELECT name FROM module_columns WHERE module_id = ?').all(moduleId) as Array<{ name: string }>;
    const existingNorm = new Set(existingCols.map((c) => normalizeHeader(c.name)));
    let columnsAdded = 0;

    for (const name of newColumnNames) {
      if (existingNorm.has(normalizeHeader(name))) continue;
      const order = (db.prepare('SELECT COUNT(*) as c FROM module_columns WHERE module_id = ?').get(moduleId) as { c: number }).c;
      db.prepare('INSERT INTO module_columns (id, module_id, name, col_key, col_type, sort_order) VALUES (?,?,?,?,?,?)')
        .run(uuidv4(), moduleId, name, colKeyFromName(name), name.includes('日期') || name.includes('时间') ? 'date' : 'text', order);
      existingNorm.add(normalizeHeader(name));
      columnsAdded++;
    }

    let sortIndex = mode === 'replace' ? 0 : nextModuleRowSortOrder(db, moduleId);
    const baseTime = Date.now();
    const insert = db.prepare('INSERT INTO module_rows (id, module_id, data_json, created_at, updated_at, sort_order) VALUES (?,?,?,?,?,?)');
    for (const row of rows) {
      const rowId = uuidv4();
      const rowTs = new Date(baseTime + sortIndex).toISOString();
      insert.run(rowId, moduleId, JSON.stringify(row), rowTs, rowTs, sortIndex);
      indexDocument({
        doc_id: rowId,
        doc_type: 'ledger_row',
        title: row['材料名称'] || row['问题描述'] || '台账',
        content: Object.values(row).join(' '),
        project_id: moduleId,
      });
      sortIndex++;
    }

    return { imported: rows.length, columnsAdded, mode };
  });

  ipcMain.handle('modules:importExcel', async (_e, moduleId: string) => {
    const win = BrowserWindow.getFocusedWindow();
    const result = await dialog.showOpenDialog(win!, {
      filters: [{ name: 'Excel', extensions: ['xlsx', 'xls'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return { imported: 0, columnsAdded: 0, skipped: 0 };

    const wb = XLSX.readFile(result.filePaths[0], { cellDates: true });
    const db = getDb();
    const module = db.prepare('SELECT name FROM project_modules WHERE id = ?').get(moduleId) as { name: string } | undefined;
    const columns = db.prepare('SELECT * FROM module_columns WHERE module_id = ? ORDER BY sort_order').all(moduleId) as Array<{ name: string; col_key: string }>;

    const sheetToJson = (sheet: unknown) =>
      XLSX.utils.sheet_to_json<unknown[]>(sheet as XLSX.WorkSheet, { header: 1, defval: '' });

    const picked = pickLedgerSheet(wb, columns, module?.name, sheetToJson);
    if (!picked) {
      const mismatch = detectWrongLedgerModuleHint(wb, module?.name, sheetToJson);
      return { imported: 0, columnsAdded: 0, skipped: 0, error: mismatch || '未找到可导入的工作表' };
    }

    const parsed = parseLedgerRawRows(picked.raw, columns, picked.headerIndex, module?.name);
    if ('error' in parsed) {
      return { imported: 0, columnsAdded: 0, skipped: 0, error: parsed.error };
    }

    for (const name of parsed.newColumnNames) {
      const order = (db.prepare('SELECT COUNT(*) as c FROM module_columns WHERE module_id = ?').get(moduleId) as { c: number }).c;
      db.prepare('INSERT INTO module_columns (id, module_id, name, col_key, col_type, sort_order) VALUES (?,?,?,?,?,?)')
        .run(uuidv4(), moduleId, name, colKeyFromName(name), name.includes('日期') || name.includes('时间') ? 'date' : 'text', order);
    }

    let sortIndex = nextModuleRowSortOrder(db, moduleId);
    const baseTime = Date.now();
    const insert = db.prepare('INSERT INTO module_rows (id, module_id, data_json, created_at, updated_at, sort_order) VALUES (?,?,?,?,?,?)');
    for (const row of parsed.rows) {
      const rowId = uuidv4();
      const rowTs = new Date(baseTime + sortIndex).toISOString();
      insert.run(rowId, moduleId, JSON.stringify(row), rowTs, rowTs, sortIndex);
      indexDocument({
        doc_id: rowId,
        doc_type: 'ledger_row',
        title: row['材料名称'] || row['问题描述'] || '台账',
        content: Object.values(row).join(' '),
        project_id: moduleId,
      });
      sortIndex++;
    }

    return { imported: parsed.rows.length, columnsAdded: parsed.newColumnNames.length, skipped: parsed.skipped };
  });

  ipcMain.handle('modules:exportExcel', async (_e, moduleId: string) => {
    const db = getDb();
    const module = db.prepare('SELECT * FROM project_modules WHERE id = ?').get(moduleId) as { name: string; project_id: string };
    const project = db.prepare('SELECT name FROM projects WHERE id = ?').get(module?.project_id) as { name: string } | undefined;
    const columns = db.prepare('SELECT * FROM module_columns WHERE module_id = ? ORDER BY sort_order').all(moduleId) as Array<{ name: string; col_key: string }>;
    const rows = db.prepare('SELECT data_json, sort_order, created_at, id FROM module_rows WHERE module_id = ?').all(moduleId) as Array<{ data_json: string; sort_order: number; created_at: string; id: string }>;
    const sortedRows = sortModuleRows(rows);
    const built = buildModuleExportSheet(columns, sortedRows, module?.name || '台账');

    let ws: XLSX.WorkSheet;
    if (built.sheet) {
      ws = XLSX.utils.aoa_to_sheet(built.sheet as unknown[][]);
    } else {
      ws = XLSX.utils.json_to_sheet(built.jsonData || [], { header: built.cols.map((c) => c.name) });
    }
    ws['!cols'] = built.cols.map((c) => ({ wch: Math.min(32, Math.max(10, c.name.length + 2)) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, built.sheetName);

    const win = BrowserWindow.getFocusedWindow();
    const save = await dialog.showSaveDialog(win!, {
      defaultPath: ledgerExportFilename(project?.name || '项目', module?.name || '台账'),
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    });
    if (save.canceled || !save.filePath) return false;
    XLSX.writeFile(wb, save.filePath);
    return true;
  });

  // ---- 项目笔记/日记 ----
  ipcMain.handle('projectNotes:list', (_e, projectId: string, noteType?: string) => {
    if (noteType) {
      return getDb().prepare('SELECT * FROM project_notes WHERE project_id = ? AND note_type = ? ORDER BY updated_at DESC').all(projectId, noteType);
    }
    return getDb().prepare('SELECT * FROM project_notes WHERE project_id = ? ORDER BY updated_at DESC').all(projectId);
  });
  ipcMain.handle('projectNotes:save', (_e, data: Record<string, string>) => {
    const db = getDb();
    const ts = nowIso();
    const id = data.id || uuidv4();
    const exists = db.prepare('SELECT id FROM project_notes WHERE id = ?').get(id);
    if (exists) {
      db.prepare('UPDATE project_notes SET title=?, content_html=?, note_type=?, updated_at=? WHERE id=?')
        .run(data.title, data.content_html, data.note_type || 'note', ts, id);
    } else {
      db.prepare('INSERT INTO project_notes (id, project_id, title, content_html, note_type, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
        .run(id, data.project_id, data.title, data.content_html, data.note_type || 'note', ts, ts);
    }
    indexDocument({
      doc_id: id,
      doc_type: 'project_note',
      title: data.title,
      content: stripHtml(data.content_html || ''),
      project_id: data.project_id,
    });
    return { id };
  });
  ipcMain.handle('projectNotes:delete', (_e, id: string) => {
    getDb().prepare('DELETE FROM project_notes WHERE id = ?').run(id);
    removeDocument('project_note', id);
    return true;
  });

  // ---- 问题库 ----
  ipcMain.handle('problemCategories:list', () => getDb().prepare('SELECT * FROM problem_categories ORDER BY name').all());
  ipcMain.handle('problemCategories:create', (_e, name: string) => {
    const id = uuidv4();
    getDb().prepare('INSERT INTO problem_categories (id, name) VALUES (?,?)').run(id, name);
    return { id };
  });
  ipcMain.handle('problemCategories:delete', (_e, categoryId: string) => {
    const db = getDb();
    db.prepare('UPDATE problem_library SET category_id = NULL WHERE category_id = ?').run(categoryId);
    db.prepare('DELETE FROM problem_categories WHERE id = ?').run(categoryId);
    return true;
  });
  ipcMain.handle('problems:list', () =>
    getDb().prepare(`SELECT p.*, c.name as category_name FROM problem_library p LEFT JOIN problem_categories c ON p.category_id=c.id ORDER BY occurred_at DESC`).all()
  );
  ipcMain.handle('problems:save', (_e, data: Record<string, string>) => {
    const db = getDb();
    const ts = nowIso();
    const id = data.id || uuidv4();
    const exists = db.prepare('SELECT id FROM problem_library WHERE id = ?').get(id);
    if (exists) {
      db.prepare(`UPDATE problem_library SET occurred_at=?, project_name=?, problem_type=?, category_id=?, description=?, measures=?, remark=?, updated_at=? WHERE id=?`)
        .run(data.occurred_at, data.project_name, data.problem_type, data.category_id || null, data.description, data.measures, data.remark, ts, id);
    } else {
      db.prepare(`INSERT INTO problem_library (id, occurred_at, project_name, problem_type, category_id, description, measures, remark, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(id, data.occurred_at, data.project_name, data.problem_type, data.category_id || null, data.description, data.measures, data.remark, ts, ts);
    }
    indexDocument({ doc_id: id, doc_type: 'problem', title: data.project_name || '问题', content: [data.description, data.measures].join(' ') });
    return { id };
  });
  ipcMain.handle('problems:delete', (_e, id: string) => {
    getDb().prepare('DELETE FROM problem_library WHERE id = ?').run(id);
    removeDocument('problem', id);
    return true;
  });
  ipcMain.handle('problems:importExcel', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const result = await dialog.showOpenDialog(win!, {
      filters: [{ name: '问题库', extensions: ['xlsx', 'xls', 'zip'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return { imported: 0 };
    const parsed = await readProblemRowsFromPath(result.filePaths[0]);
    if (parsed.length === 0) return { imported: 0 };
    const db = getDb();
    const ts = nowIso();
    let imported = 0;
    for (const row of parsed) {
      const categoryName = row.category_name?.trim();
      let categoryId: string | null = null;
      if (categoryName) {
        const existing = db.prepare('SELECT id FROM problem_categories WHERE name = ?').get(categoryName) as { id: string } | undefined;
        if (existing) {
          categoryId = existing.id;
        } else {
          categoryId = uuidv4();
          db.prepare('INSERT INTO problem_categories (id, name) VALUES (?, ?)').run(categoryId, categoryName);
        }
      }
      const id = uuidv4();
      db.prepare(`INSERT INTO problem_library (id, occurred_at, project_name, problem_type, category_id, description, measures, remark, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(
          id,
          row.occurred_at || '',
          row.project_name || '',
          row.problem_type || '',
          categoryId,
          row.description || '',
          row.measures || '',
          row.remark || '',
          ts,
          ts,
        );
      indexDocument({
        doc_id: id,
        doc_type: 'problem',
        title: row.project_name || '问题',
        content: [row.description, row.measures].filter(Boolean).join(' '),
      });
      imported += 1;
    }
    return { imported };
  });
  ipcMain.handle('problems:exportExcel', async (_e, rows?: Array<Record<string, string>>) => {
    const data = rows?.length ? rows : getDb().prepare(`
      SELECT p.*, c.name as category_name
      FROM problem_library p
      LEFT JOIN problem_categories c ON p.category_id = c.id
      ORDER BY occurred_at DESC
    `).all() as Array<Record<string, string>>;
    if (data.length === 0) return false;
    const win = BrowserWindow.getFocusedWindow();
    const save = await dialog.showSaveDialog(win!, {
      defaultPath: `问题库-${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    });
    if (save.canceled || !save.filePath) return false;
    await writeProblemsExportXlsx(save.filePath, data);
    return true;
  });

  // ---- 知识库 ----
  ipcMain.handle('knowledge:folders', () => getDb().prepare('SELECT * FROM knowledge_folders ORDER BY sort_order, name').all());
  ipcMain.handle('knowledge:createFolder', (_e, name: string, parentId?: string) => {
    const id = uuidv4();
    getDb().prepare('INSERT INTO knowledge_folders (id, parent_id, name, created_at) VALUES (?,?,?,?)')
      .run(id, parentId || null, name, nowIso());
    return { id };
  });
  ipcMain.handle('knowledge:updateFolder', (_e, id: string, data: Record<string, string>) => {
    getDb().prepare(`
      UPDATE knowledge_folders
      SET name=?, is_encrypted=?, recovery_hint=?, encryption_salt=?, password_hash=?, recovery_hash=?, encrypted_key=?, recovery_key=?
      WHERE id=?
    `).run(
      data.name,
      data.is_encrypted === '1' ? 1 : 0,
      data.recovery_hint || '',
      data.encryption_salt || '',
      data.password_hash || '',
      data.recovery_hash || '',
      data.encrypted_key || '',
      data.recovery_key || '',
      id,
    );
    return true;
  });
  ipcMain.handle('knowledge:deleteFolder', (_e, folderId: string) => {
    const db = getDb();
    const collectFolderIds = (id: string): string[] => {
      const rows = db.prepare(`SELECT id FROM knowledge_folders WHERE COALESCE(parent_id, '') = ?`).all(id) as Array<{ id: string }>;
      return [id, ...rows.flatMap((row) => collectFolderIds(row.id))];
    };
    const folderIds = collectFolderIds(folderId);
    const placeholders = folderIds.map(() => '?').join(',');
    const items = db.prepare(`SELECT id, file_path FROM knowledge_items WHERE folder_id IN (${placeholders})`).all(...folderIds) as Array<{ id: string; file_path?: string }>;
    for (const item of items) {
      if (item.file_path && fs.existsSync(item.file_path)) fs.unlinkSync(item.file_path);
      removeDocument('knowledge', item.id);
      removeDocument('knowledge_file', item.id);
    }
    db.prepare(`DELETE FROM knowledge_items WHERE folder_id IN (${placeholders})`).run(...folderIds);
    db.prepare(`DELETE FROM knowledge_folders WHERE id IN (${placeholders})`).run(...folderIds);
    return true;
  });
  ipcMain.handle('knowledge:items', (_e, folderId?: string) => {
    if (folderId) {
      return getDb().prepare('SELECT * FROM knowledge_items WHERE folder_id = ? ORDER BY updated_at DESC').all(folderId);
    }
    return getDb().prepare('SELECT * FROM knowledge_items ORDER BY updated_at DESC').all();
  });
  ipcMain.handle('knowledge:saveNote', (_e, data: Record<string, string>) => {
    const db = getDb();
    const ts = nowIso();
    const id = data.id || uuidv4();
    const existing = db.prepare('SELECT * FROM knowledge_items WHERE id = ?').get(id) as Record<string, string | null> | undefined;
    if (existing) {
      const hasField = (key: string) => Object.prototype.hasOwnProperty.call(data, key);
      const value = (key: string, fallback = '') => (
        hasField(key) ? data[key] : String(existing[key] ?? fallback)
      );
      const nullableValue = (key: string) => {
        const next = hasField(key) ? data[key] : String(existing[key] ?? '');
        return next || null;
      };
      const next = {
        title: value('title'),
        item_type: value('item_type', 'note') || 'note',
        content_html: value('content_html'),
        file_path: nullableValue('file_path'),
        file_ext: nullableValue('file_ext'),
        folder_id: nullableValue('folder_id'),
      };
      db.prepare('UPDATE knowledge_items SET title=?, item_type=?, content_html=?, file_path=?, file_ext=?, folder_id=?, updated_at=? WHERE id=?')
        .run(next.title, next.item_type, next.content_html, next.file_path, next.file_ext, next.folder_id, ts, id);
      indexDocument({
        doc_id: id,
        doc_type: 'knowledge',
        title: next.title,
        content: knowledgeIndexContent({ ...existing, ...data, ...next, id } as Record<string, string>),
        folder_id: next.folder_id || undefined,
      });
    } else {
      db.prepare('INSERT INTO knowledge_items (id, folder_id, title, item_type, content_html, file_path, file_ext, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(id, data.folder_id || null, data.title, data.item_type || 'note', data.content_html || '', data.file_path || null, data.file_ext || null, ts, ts);
      indexDocument({ doc_id: id, doc_type: 'knowledge', title: data.title, content: knowledgeIndexContent(data), folder_id: data.folder_id });
    }
    return { id };
  });
  ipcMain.handle('knowledge:importFiles', async (_e, folderId?: string) => {
    const win = BrowserWindow.getFocusedWindow();
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '文档与电子书',
          extensions: [
            'epub', 'mobi', 'azw3', 'azw', 'kf8',
            'pdf', 'docx', 'doc', 'pptx', 'ppt', 'xlsx', 'xls',
            'txt', 'md', 'json', 'csv', 'tsv',
            'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp',
            'mp4', 'webm', 'mov', 'm4v', 'mp3', 'wav', 'ogg', 'm4a',
          ],
        },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (result.canceled) return { imported: 0, ids: [] as string[] };
    const { importKnowledgeFilesFromPaths } = await import('./services/knowledgeImport.js');
    return importKnowledgeFilesFromPaths(result.filePaths, folderId);
  });
  ipcMain.handle('knowledge:importFilesFromPaths', async (_e, folderId: string | undefined, paths: string[]) => {
    const { importKnowledgeFilesFromPaths } = await import('./services/knowledgeImport.js');
    return importKnowledgeFilesFromPaths(Array.isArray(paths) ? paths : [], folderId);
  });
  ipcMain.handle('knowledge:replaceItemFile', async (_e, itemId: string, sourcePath: string) => {
    const { replaceKnowledgeItemFileFromPath } = await import('./services/knowledgeImport.js');
    return replaceKnowledgeItemFileFromPath(itemId, sourcePath);
  });
  ipcMain.handle('knowledge:pdfNeedsOcr', async (_e, itemId: string) => {
    const item = getDb().prepare('SELECT id, file_path FROM knowledge_items WHERE id = ?').get(itemId) as
      | { id: string; file_path?: string }
      | undefined;
    const fp = (item?.file_path || '').trim();
    if (!fp || !fs.existsSync(fp) || path.extname(fp).toLowerCase() !== '.pdf') {
      return { needsOcr: false };
    }
    if (getKnowledgeFileText(itemId, fp).replace(/\s+/g, '').length >= 40) {
      return { needsOcr: false };
    }
    const { pdfHasExtractableText } = await import('./services/pdfOcr.js');
    const hasText = await pdfHasExtractableText(fp);
    return { needsOcr: !hasText };
  });
  ipcMain.handle('knowledge:ocrItem', async (event, itemId: string) => {
    const item = getDb().prepare('SELECT * FROM knowledge_items WHERE id = ?').get(itemId) as
      | { id: string; title?: string; file_path?: string; folder_id?: string }
      | undefined;
    if (!item) return { ok: false as const, chars: 0, error: '条目不存在' };
    const fp = (item.file_path || '').trim();
    if (!fp || !fs.existsSync(fp) || path.extname(fp).toLowerCase() !== '.pdf') {
      return { ok: false as const, chars: 0, error: '仅支持已导入的 PDF 文件' };
    }
    const send = (p: { page: number; total: number; status: string }) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('knowledge:ocrProgress', { itemId, ...p });
      }
    };
    const text = await extractAndCacheKnowledgeFileText(itemId, fp, { forceOcr: true, onOcrProgress: send });
    if (!text.replace(/\s+/g, '').length) {
      return { ok: false as const, chars: 0, error: '未识别到文字，请确认扫描清晰或稍后重试' };
    }
    indexDocument({
      doc_id: itemId,
      doc_type: 'knowledge_file',
      title: item.title || path.basename(fp),
      content: text,
      folder_id: item.folder_id,
    });
    return {
      ok: true as const,
      chars: text.length,
      message: `OCR 完成，已识别 ${text.length} 字，可在全局搜索中检索内文`,
    };
  });
  ipcMain.handle('knowledge:previewFileHtml', async (_e, filePath: string) => {
    if (!filePath || !fs.existsSync(filePath)) return '';
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.ppt') {
      const { legacyPptFileToHtml } = await import('./services/legacyPptPreview.js');
      return legacyPptFileToHtml(filePath, path.basename(filePath));
    }
    return buildFilePreviewHtml(filePath);
  });
  ipcMain.handle('knowledge:exportOfficePdf', async (_e, filePath: string) => {
    const { exportOfficeFileToPdf } = await import('./services/officePdfConvert.js');
    return exportOfficeFileToPdf(filePath);
  });
  ipcMain.handle('knowledge:readItemFileBytes', async (_e, filePath: string) => {
    const { readKnowledgeFileBytes } = await import('./services/readKnowledgeFile.js');
    return readKnowledgeFileBytes(filePath);
  });
  ipcMain.handle('knowledge:readWordPreviewBytes', async (_e, filePath: string) => {
    const { readKnowledgeFileBytes, resolveKnowledgeFilePath } = await import('./services/readKnowledgeFile.js');
    const resolved = resolveKnowledgeFilePath(filePath);
    if (!resolved) return { ok: false as const, error: '原文件路径无效' };
    const ext = path.extname(resolved).toLowerCase();
    if (ext === '.docx') return readKnowledgeFileBytes(filePath);
    if (ext === '.doc') {
      const { convertDocToDocxBuffer } = await import('./services/docConvert.js');
      const data = await convertDocToDocxBuffer(resolved);
      if (!data?.length) {
        return {
          ok: false as const,
          error: '未能通过本机 Word/WPS 转换 .doc。请确认已安装并能正常打开该文件。',
        };
      }
      return {
        ok: true as const,
        data,
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: data.length,
      };
    }
    return { ok: false as const, error: '仅支持 .doc / .docx 预览' };
  });
  ipcMain.handle('knowledge:deleteItem', (_e, id: string) => {
    const item = getDb().prepare('SELECT * FROM knowledge_items WHERE id = ?').get(id) as { file_path?: string; item_type: string } | undefined;
    if (item?.file_path && fs.existsSync(item.file_path)) fs.unlinkSync(item.file_path);
    getDb().prepare('DELETE FROM knowledge_items WHERE id = ?').run(id);
    removeDocument('knowledge', id);
    removeDocument('knowledge_file', id);
    deleteKnowledgeFileText(id);
    return true;
  });
  /** 用系统默认程序打开原文件（只读启动，不修改 docx 内容） */
  ipcMain.handle('knowledge:openItemFile', async (_e, filePath: string) => {
    const normalized = (filePath || '').trim();
    if (!normalized || !fs.existsSync(normalized)) {
      return { ok: false as const, error: '原文件不存在，请尝试「替换文件」重新导入' };
    }
    const err = await shell.openPath(normalized);
    if (err) return { ok: false as const, error: err };
    return { ok: true as const };
  });
  ipcMain.handle('knowledge:showItemInFolder', (_e, filePath: string) => {
    const normalized = (filePath || '').trim();
    if (!normalized || !fs.existsSync(normalized)) {
      return { ok: false as const, error: '原文件不存在' };
    }
    shell.showItemInFolder(normalized);
    return { ok: true as const };
  });

  // ---- 搜索 ----
  ipcMain.handle('search:query', async (_e, q: string) => {
    const localRaw = await localSearchAll(q, 40);
    const hits = enrichSearchHitsWithJumpTarget(localRaw.hits, q);
    const local = { ...localRaw, hits, total: hits.length };
    if (local.hits.length > 0) {
      return { ...local, esReady: isEsReady() };
    }
    const es = await searchAll(q);
    if (es.esReady && es.hits.length > 0) return es;
    return { ...local, esReady: isEsReady() };
  });
  ipcMain.handle('search:queryKnowledge', async (_e, q: string) => {
    const localRaw = await localSearchKnowledge(q, 40);
    const hits = enrichSearchHitsWithJumpTarget(localRaw.hits, q);
    return {
      ...localRaw,
      hits,
      total: hits.length,
      esReady: false,
      local: true,
    };
  });
  ipcMain.handle('search:listModules', () =>
    getDb().prepare('SELECT id, project_id, name FROM project_modules').all() as Array<Record<string, string>>,
  );

  // ---- 题库 ----
  ipcMain.handle('quizCategories:list', () => getDb().prepare('SELECT * FROM quiz_categories ORDER BY name').all());
  ipcMain.handle('quizCategories:create', (_e, name: string, parentId?: string) => {
    const id = uuidv4();
    getDb().prepare('INSERT INTO quiz_categories (id, name, parent_id) VALUES (?,?,?)').run(id, name, parentId || null);
    return { id };
  });
  ipcMain.handle('quizCategories:delete', (_e, categoryId: string) => {
    const db = getDb();
    db.prepare('UPDATE quiz_questions SET category_id = NULL WHERE category_id = ?').run(categoryId);
    db.prepare('UPDATE quiz_categories SET parent_id = NULL WHERE parent_id = ?').run(categoryId);
    db.prepare('DELETE FROM quiz_categories WHERE id = ?').run(categoryId);
    return true;
  });
  ipcMain.handle('quiz:list', () =>
    getDb().prepare(`
      SELECT q.*, c.name as category_name
      FROM quiz_questions q
      LEFT JOIN quiz_categories c ON q.category_id = c.id
      ORDER BY q.created_at DESC
      LIMIT 500
    `).all()
  );
  ipcMain.handle('quiz:save', async (_e, data: Record<string, string>) => {
    const id = data.id || uuidv4();
    const existing = data.id
      ? getDb().prepare('SELECT created_at FROM quiz_questions WHERE id = ?').get(data.id) as { created_at?: string } | undefined
      : undefined;
    const createdAt = existing?.created_at || nowIso();
    getDb().prepare(`INSERT OR REPLACE INTO quiz_questions (id, category_id, q_type, stem, options_json, answer, created_at) VALUES (?,?,?,?,?,?,?)`)
      .run(id, data.category_id || null, data.q_type, data.stem, data.options_json || '[]', data.answer ?? '', createdAt);
    try {
      await indexDocument({
        doc_id: id,
        doc_type: 'quiz',
        title: data.stem,
        content: [data.stem, data.options_json, data.answer].filter(Boolean).join(' '),
      });
    } catch {
      /* 索引失败不影响题目保存 */
    }
    return { id };
  });
  ipcMain.handle('quiz:delete', (_e, id: string) => {
    getDb().prepare('DELETE FROM quiz_questions WHERE id = ?').run(id);
    removeDocument('quiz', id);
    return true;
  });
}

function ensureProjectLedgerModules(db: ReturnType<typeof getDb>, projectId: string) {
  const modules = db.prepare('SELECT id, name FROM project_modules WHERE project_id = ?').all(projectId) as Array<{ id: string; name: string }>;
  const ts = nowIso();

  if (!modules.some((m) => m.name === '试验台账')) {
    const expModId = uuidv4();
    db.prepare('INSERT INTO project_modules (id, project_id, name, module_type, sort_order, created_at) VALUES (?,?,?,?,?,?)')
      .run(expModId, projectId, '试验台账', 'ledger', 0, ts);
    for (const col of getDefaultExperimentColumns()) {
      db.prepare('INSERT INTO module_columns (id, module_id, name, col_key, col_type, sort_order) VALUES (?,?,?,?,?,?)')
        .run(uuidv4(), expModId, col.name, col.col_key, col.col_type, col.sort_order);
    }
  }

  if (!modules.some((m) => m.name === '隐患台账')) {
    const probModId = uuidv4();
    db.prepare('INSERT INTO project_modules (id, project_id, name, module_type, sort_order, created_at) VALUES (?,?,?,?,?,?)')
      .run(probModId, projectId, '隐患台账', 'ledger', 1, ts);
    for (const col of getDefaultProblemLedgerColumns()) {
      db.prepare('INSERT INTO module_columns (id, module_id, name, col_key, col_type, sort_order) VALUES (?,?,?,?,?,?)')
        .run(uuidv4(), probModId, col.name, col.col_key, col.col_type, col.sort_order);
    }
  }

  for (const mod of modules) {
    if (mod.name === '隐患台账') migrateProblemLedgerColumnsIfNeeded(db, mod.id);
  }
}
