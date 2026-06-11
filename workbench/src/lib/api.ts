export interface WorkbenchApi {
  getStatus: () => Promise<{ esReady: boolean; ftsCount?: number; ftsReady?: boolean; ftsRebuilding?: boolean }>;
  reconnectEs: () => Promise<{ ok: boolean; message: string }>;
  reindexSearch: () => Promise<{ ok: boolean; count: number; message: string }>;
  epub: {
    startService: () => Promise<boolean>;
  };
  appSettings: {
    get: () => Promise<Record<string, unknown> | null>;
    save: (settings: Record<string, unknown>) => Promise<boolean>;
  };
  dashboard: { get: () => Promise<Record<string, unknown[]>> };
  levels: {
    list: () => Promise<Array<{ id: string; name: string }>>;
    create: (name: string) => Promise<{ id: string; name: string }>;
    delete: (id: string) => Promise<boolean>;
  };
  importantNotes: CrudApi;
  tasks: CrudApi;
  todos: CrudApi;
  meetings: CrudApi;
  projects: {
    list: () => Promise<Array<Record<string, string>>>;
    create: (name: string, desc?: string) => Promise<{ id: string }>;
    update: (id: string, data: Record<string, string>) => Promise<boolean>;
    delete: (id: string) => Promise<boolean>;
    getDetail: (id: string) => Promise<Record<string, unknown>>;
    loadWorkspace: (
      id: string,
      options?: { preferModuleId?: string | null; keepModuleId?: string | null; skipModuleRows?: boolean },
    ) => Promise<Record<string, unknown>>;
    stats: (id: string) => Promise<Record<string, unknown>>;
  };
  modules: {
    get: (id: string) => Promise<Record<string, unknown>>;
    create: (projectId: string, name: string) => Promise<{ id: string }>;
    delete: (id: string) => Promise<boolean>;
    addColumn: (moduleId: string, name: string, colType?: string) => Promise<{ id: string; col_key: string }>;
    deleteColumn: (columnId: string) => Promise<boolean>;
    saveRow: (moduleId: string, data: Record<string, string>, rowId?: string) => Promise<{ id: string }>;
    deleteRow: (rowId: string) => Promise<boolean>;
    deleteRows: (rowIds: string[]) => Promise<boolean>;
    importLedgerData: (
      moduleId: string,
      payload: { rows: Record<string, string>[]; newColumnNames: string[]; mode: 'append' | 'replace' },
    ) => Promise<{ imported: number; columnsAdded: number; mode: 'append' | 'replace' }>;
    importExcel: (moduleId: string) => Promise<{ imported: number; columnsAdded?: number; skipped?: number }>;
    exportExcel: (moduleId: string) => Promise<boolean>;
  };
  projectNotes: {
    list: (projectId: string, noteType?: string) => Promise<Array<Record<string, string>>>;
    save: (data: Record<string, string>) => Promise<{ id: string }>;
    delete: (id: string) => Promise<boolean>;
  };
  problems: {
    listCategories: () => Promise<Array<{ id: string; name: string }>>;
    createCategory: (name: string) => Promise<{ id: string }>;
    deleteCategory: (categoryId: string) => Promise<boolean>;
    list: () => Promise<Array<Record<string, string>>>;
    save: (data: Record<string, string>) => Promise<{ id: string }>;
    delete: (id: string) => Promise<boolean>;
    importExcel: () => Promise<{ imported: number }>;
    exportExcel: (rows?: Array<Record<string, string>>) => Promise<boolean>;
  };
  knowledge: {
    folders: () => Promise<Array<Record<string, string>>>;
    createFolder: (name: string, parentId?: string) => Promise<{ id: string }>;
    updateFolder: (id: string, data: Record<string, string>) => Promise<boolean>;
    deleteFolder: (folderId: string) => Promise<boolean>;
    items: (folderId?: string) => Promise<Array<Record<string, string>>>;
    saveNote: (data: Record<string, string>) => Promise<{ id: string }>;
    importFiles: (folderId?: string) => Promise<{ imported: number; ids?: string[] }>;
    importFilesFromPaths: (folderId: string | undefined, paths: string[]) => Promise<{ imported: number; ids: string[] }>;
    replaceItemFile: (itemId: string, sourcePath: string) => Promise<{
      ok: boolean;
      id?: string;
      filePath?: string;
      fileExt?: string;
      title?: string;
      contentHtml?: string;
      updatedAt?: string;
      error?: string;
    }>;
    previewFileHtml: (filePath: string) => Promise<string>;
    exportOfficePdf: (filePath: string) => Promise<{ ok: boolean; pdfPath?: string; cached?: boolean; error?: string }>;
    readItemFileBytes: (filePath: string) => Promise<{ ok: boolean; data?: Uint8Array | number[]; mime?: string; size?: number; error?: string }>;
    readWordPreviewBytes: (filePath: string) => Promise<{ ok: boolean; data?: Uint8Array | number[]; mime?: string; size?: number; error?: string }>;
    openItemFile: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
    showItemInFolder: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
    deleteItem: (id: string) => Promise<boolean>;
    pdfNeedsOcr?: (itemId: string) => Promise<{ needsOcr: boolean }>;
    ocrItem?: (itemId: string) => Promise<{ ok: boolean; chars: number; message?: string; error?: string }>;
    onOcrProgress?: (cb: (p: { itemId: string; page: number; total: number; status: string }) => void) => () => void;
  };
  search: {
    query: (q: string) => Promise<{ hits: Array<Record<string, unknown>>; total: number; esReady: boolean; local?: boolean }>;
    queryKnowledge: (q: string) => Promise<{ hits: Array<Record<string, unknown>>; total: number; esReady: boolean; local?: boolean }>;
    listModules: () => Promise<Array<Record<string, string>>>;
  };
  quiz: {
    categories: () => Promise<Array<Record<string, string>>>;
    createCategory: (name: string, parentId?: string) => Promise<{ id: string }>;
    deleteCategory: (categoryId: string) => Promise<boolean>;
    list: () => Promise<Array<Record<string, string>>>;
    save: (data: Record<string, string>) => Promise<{ id: string }>;
    delete: (id: string) => Promise<boolean>;
  };
}

type CrudApi = {
  list: () => Promise<Array<Record<string, string>>>;
  save: (data: Record<string, string>) => Promise<{ id: string }>;
  delete: (id: string) => Promise<boolean>;
};

type PreviewState = {
  levels: Array<{ id: string; name: string }>;
  importantNotes: Array<Record<string, string>>;
  tasks: Array<Record<string, string>>;
  todos: Array<Record<string, string>>;
  meetings: Array<Record<string, string>>;
  projects: Array<Record<string, string>>;
  modules: Array<Record<string, string>>;
  moduleColumns: Array<Record<string, string>>;
  moduleRows: Array<Record<string, string>>;
  projectNotes: Array<Record<string, string>>;
  problemCategories: Array<{ id: string; name: string }>;
  problems: Array<Record<string, string>>;
  knowledgeFolders: Array<Record<string, string>>;
  knowledgeItems: Array<Record<string, string>>;
  quizCategories: Array<Record<string, string>>;
  quiz: Array<Record<string, string>>;
};

import { buildExperimentPendingLists } from '@/lib/experimentLedger';
import { buildSearchDocuments, normalizeSearchHit, searchDocuments, searchKnowledgeDocuments } from '@/lib/searchIndex';
import { colKeyFromName, normalizeHeader } from '@/lib/ledgerExcel';
import { notifyDataChanged } from '@/lib/dataRefresh';
import { isRecordPending } from '@/lib/recordStatus';
import { downloadProblemsExcel, pickExcelFile, readProblemRowsFromFile } from '@/lib/problemsExcel';
import { nextModuleRowSortOrder, sortModuleRows } from '@/lib/moduleRowOrder';
import { resolveActiveModuleId } from '@/lib/projectModules';
import {
  PROBLEM_LEDGER_COLUMNS,
  shouldMigrateProblemLedgerColumns,
  problemLedgerStatsCategory,
} from '@/lib/problemLedgerColumns';

import { EBOOK_PREVIEW_STUB, isEbookExt } from '@/lib/ebookPreview';
import { deleteKnowledgeBlob } from '@/lib/knowledgeBlobStore';
import { deleteEbookPreviewCacheForItem } from '@/lib/ebookPreviewCache';
import {
  deleteEbookSearchIndexForItem,
  loadEbookSearchTextMap,
} from '@/lib/ebookSearchIndex';

const STORAGE_KEY = 'personal-workbench-preview-v1';
const MAX_PERSISTED_CONTENT_HTML = 32 * 1024;

let previewApi: WorkbenchApi | null = null;
let notifiedApiSource: WorkbenchApi | null = null;
let notifiedApi: WorkbenchApi | null = null;
let pendingPreviewState: PreviewState | null = null;
let previewPersistHandle: number | null = null;
let previewPersistenceBound = false;

function compactKnowledgeItemsForPersistence(items: Array<Record<string, string>>) {
  return items.map((item) => {
    const ext = String(item.file_ext || '').toLowerCase();
    const html = item.content_html || '';
    if (isEbookExt(ext) && html.length > MAX_PERSISTED_CONTENT_HTML) {
      return { ...item, content_html: EBOOK_PREVIEW_STUB };
    }
    if (html.length > MAX_PERSISTED_CONTENT_HTML * 4) {
      return { ...item, content_html: html.slice(0, MAX_PERSISTED_CONTENT_HTML) };
    }
    return item;
  });
}

function compactPreviewStateForPersistence(state: PreviewState): PreviewState {
  return {
    ...state,
    knowledgeItems: compactKnowledgeItemsForPersistence(state.knowledgeItems),
  };
}

function persistPreviewStateNow() {
  if (!pendingPreviewState) return;
  const state = compactPreviewStateForPersistence(pendingPreviewState);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error('[preview-storage] save failed', err);
    try {
      const lean = {
        ...state,
        knowledgeItems: state.knowledgeItems.map((item) => ({
          ...item,
          content_html: isEbookExt(String(item.file_ext || '').toLowerCase())
            ? EBOOK_PREVIEW_STUB
            : (item.content_html || '').slice(0, 4096),
        })),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lean));
    } catch (retryErr) {
      console.error('[preview-storage] compact save failed', retryErr);
    }
  } finally {
    pendingPreviewState = null;
    previewPersistHandle = null;
  }
}

function schedulePreviewPersist(state: PreviewState) {
  pendingPreviewState = state;
  if (!previewPersistenceBound) {
    previewPersistenceBound = true;
    window.addEventListener('pagehide', persistPreviewStateNow);
    window.addEventListener('beforeunload', persistPreviewStateNow);
  }
  if (previewPersistHandle !== null) return;

  const persist = () => persistPreviewStateNow();
  if ('requestIdleCallback' in window) {
    previewPersistHandle = window.requestIdleCallback(persist, { timeout: 5000 });
  } else {
    previewPersistHandle = globalThis.setTimeout(persist, 1200);
  }
}

export function isDesktopRuntime() {
  return Boolean(window.workbench);
}

export const api = () => {
  const source = window.workbench || (previewApi ??= createPreviewApi());
  if (notifiedApiSource !== source) {
    notifiedApiSource = source;
    notifiedApi = withDataChangeNotifications(source);
  }
  return notifiedApi!;
};

type ApiGroup = Record<string, (...args: unknown[]) => Promise<unknown>>;

function wrapMutationGroup<T extends ApiGroup>(group: T, names: string[], scope: string): T {
  const wrapped = { ...group } as T;
  for (const name of names) {
    const original = group[name];
    if (typeof original !== 'function') continue;
    wrapped[name as keyof T] = (async (...args: unknown[]) => {
      const result = await original(...args);
      if (result !== false) notifyDataChanged(`${scope}.${name}`);
      return result;
    }) as T[keyof T];
  }
  return wrapped;
}

function withDataChangeNotifications(source: WorkbenchApi): WorkbenchApi {
  return {
    ...source,
    levels: wrapMutationGroup(source.levels as unknown as ApiGroup, ['create', 'delete'], 'levels') as unknown as WorkbenchApi['levels'],
    importantNotes: wrapMutationGroup(source.importantNotes as unknown as ApiGroup, ['save', 'delete'], 'importantNotes') as unknown as WorkbenchApi['importantNotes'],
    tasks: wrapMutationGroup(source.tasks as unknown as ApiGroup, ['save', 'delete'], 'tasks') as unknown as WorkbenchApi['tasks'],
    todos: wrapMutationGroup(source.todos as unknown as ApiGroup, ['save', 'delete'], 'todos') as unknown as WorkbenchApi['todos'],
    meetings: wrapMutationGroup(source.meetings as unknown as ApiGroup, ['save', 'delete'], 'meetings') as unknown as WorkbenchApi['meetings'],
    projects: wrapMutationGroup(source.projects as unknown as ApiGroup, ['create', 'update', 'delete'], 'projects') as unknown as WorkbenchApi['projects'],
    modules: wrapMutationGroup(
      source.modules as unknown as ApiGroup,
      ['create', 'delete', 'addColumn', 'deleteColumn', 'saveRow', 'deleteRow', 'deleteRows', 'importLedgerData', 'importExcel'],
      'modules',
    ) as unknown as WorkbenchApi['modules'],
    projectNotes: wrapMutationGroup(source.projectNotes as unknown as ApiGroup, ['save', 'delete'], 'projectNotes') as unknown as WorkbenchApi['projectNotes'],
    problems: wrapMutationGroup(
      source.problems as unknown as ApiGroup,
      ['createCategory', 'deleteCategory', 'save', 'delete', 'importExcel'],
      'problems',
    ) as unknown as WorkbenchApi['problems'],
    knowledge: wrapMutationGroup(
      source.knowledge as unknown as ApiGroup,
      ['createFolder', 'updateFolder', 'deleteFolder', 'saveNote', 'importFiles', 'deleteItem'],
      'knowledge',
    ) as unknown as WorkbenchApi['knowledge'],
    quiz: wrapMutationGroup(
      source.quiz as unknown as ApiGroup,
      ['createCategory', 'deleteCategory', 'save', 'delete'],
      'quiz',
    ) as unknown as WorkbenchApi['quiz'],
  };
}

function createPreviewApi(): WorkbenchApi {
  const state = loadState();

  const save = () => {
    schedulePreviewPersist(state);
  };

  const crud = (key: keyof Pick<PreviewState, 'importantNotes' | 'tasks' | 'todos' | 'meetings'>): CrudApi => ({
    list: async () => sortByDate(state[key]),
    save: async (data) => {
      const row = upsert(state[key], data);
      save();
      return { id: row.id };
    },
    delete: async (id) => {
      removeById(state[key], id);
      save();
      return true;
    },
  });

  return {
    getStatus: async () => ({ esReady: false }),
    reconnectEs: async () => ({ ok: false, message: '网页版使用浏览器本地存储；连接 Elasticsearch 需另行部署后端服务。' }),
    reindexSearch: async () => ({ ok: false, count: 0, message: '网页版请使用浏览器内建索引' }),
    appSettings: {
      get: async () => {
        try {
          const raw = localStorage.getItem('personal-workbench-settings');
          return raw ? JSON.parse(raw) as Record<string, unknown> : null;
        } catch {
          return null;
        }
      },
      save: async (settings) => {
        localStorage.setItem('personal-workbench-settings', JSON.stringify(settings));
        return true;
      },
    },
    dashboard: {
      get: async () => ({
        pendingTasks: state.tasks.filter((t) => isRecordPending(t.status)).map((t) => ({
          ...t,
          level_name: state.levels.find((l) => l.id === t.level_id)?.name || '',
        })),
        pendingTodos: state.todos.filter((t) => isRecordPending(t.status)),
        recentNotes: state.importantNotes.slice(0, 10),
        todayTodos: state.todos.filter((t) => isRecordPending(t.status)),
        ...getDashboardExperimentPending(state),
      }),
    },
    levels: {
      list: async () => state.levels,
      create: async (name) => {
        const row = { id: id(), name };
        state.levels.push(row);
        save();
        return row;
      },
      delete: async (levelId) => {
        removeById(state.levels, levelId);
        save();
        return true;
      },
    },
    importantNotes: crud('importantNotes'),
    tasks: {
      ...crud('tasks'),
      list: async () => sortByDate(state.tasks).map((t) => ({
        ...t,
        level_name: state.levels.find((l) => l.id === t.level_id)?.name || '',
      })),
    },
    todos: crud('todos'),
    meetings: crud('meetings'),
    projects: {
      list: async () => [...state.projects],
      create: async (name, desc = '') => {
        const projectId = id();
        state.projects.unshift({
          id: projectId,
          name,
          description: desc,
          start_date: '',
          location: '',
          owner_name: '',
          general_contractor: '',
          design_party: '',
          supervision_party: '',
          construction_party: '',
          created_at: now(),
          updated_at: now(),
        });
        createDefaultModule(state, projectId, '试验台账', getDefaultExperimentColumns(), 0);
        createDefaultProblemModule(state, projectId, 1);
        save();
        return { id: projectId };
      },
      update: async (projectId, data) => {
        const row = state.projects.find((project) => project.id === projectId);
        if (row) Object.assign(row, data, { updated_at: now() });
        save();
        return true;
      },
      delete: async (projectId) => {
        const moduleIds = state.modules.filter((m) => m.project_id === projectId).map((m) => m.id);
        removeById(state.projects, projectId);
        removeWhere(state.modules, (m) => m.project_id === projectId);
        removeWhere(state.moduleColumns, (c) => moduleIds.includes(c.module_id));
        removeWhere(state.moduleRows, (r) => moduleIds.includes(r.module_id));
        removeWhere(state.projectNotes, (n) => n.project_id === projectId);
        save();
        return true;
      },
      getDetail: async (projectId) => {
        if (ensureProjectLedgerModules(state, projectId)) save();
        return {
          project: state.projects.find((p) => p.id === projectId),
          modules: state.modules.filter((m) => m.project_id === projectId),
          notes: state.projectNotes.filter((n) => n.project_id === projectId),
        };
      },
      loadWorkspace: async (projectId, options) => {
        if (ensureProjectLedgerModules(state, projectId)) save();
        const modules = state.modules.filter((m) => m.project_id === projectId);
        const activeModuleId = resolveActiveModuleId(
          modules as Array<{ id: string; name: string }>,
          options,
        );
        if (activeModuleId && migrateProblemLedgerColumnsIfNeeded(state, activeModuleId)) save();
        const moduleData = activeModuleId
          ? getModuleSnapshot(state, activeModuleId, { includeRows: !options?.skipModuleRows })
          : null;
        return {
          project: state.projects.find((p) => p.id === projectId),
          modules,
          notes: state.projectNotes.filter((n) => n.project_id === projectId),
          activeModuleId,
          moduleData,
        };
      },
      stats: async (projectId) => projectStats(state, projectId),
    },
    modules: {
      get: async (moduleId) => {
        if (migrateProblemLedgerColumnsIfNeeded(state, moduleId)) save();
        return getModuleSnapshot(state, moduleId);
      },
      create: async (projectId, name) => {
        const moduleId = id();
        state.modules.push({ id: moduleId, project_id: projectId, name, module_type: 'ledger', sort_order: String(Date.now()), created_at: now() });
        save();
        return { id: moduleId };
      },
      delete: async (moduleId) => {
        removeById(state.modules, moduleId);
        removeWhere(state.moduleColumns, (c) => c.module_id === moduleId);
        removeWhere(state.moduleRows, (r) => r.module_id === moduleId);
        save();
        return true;
      },
      addColumn: async (moduleId, name, colType = 'text') => {
        const col = {
          id: id(),
          module_id: moduleId,
          name,
          col_key: colKeyFromName(name),
          col_type: colType,
          sort_order: String(state.moduleColumns.filter((c) => c.module_id === moduleId).length),
        };
        state.moduleColumns.push(col);
        save();
        return { id: col.id, col_key: col.col_key };
      },
      deleteColumn: async (columnId) => {
        const col = state.moduleColumns.find((c) => c.id === columnId);
        if (!col) return false;
        removeById(state.moduleColumns, columnId);
        for (const row of state.moduleRows.filter((r) => r.module_id === col.module_id)) {
          try {
            const data = JSON.parse(row.data_json || '{}') as Record<string, string>;
            delete data[col.col_key];
            delete data[col.name];
            row.data_json = JSON.stringify(data);
          } catch {
            /* ignore malformed row data */
          }
        }
        save();
        return true;
      },
      saveRow: async (moduleId, data, rowId) => {
        const idx = rowId ? state.moduleRows.findIndex((r) => r.id === rowId) : -1;
        const existing = idx >= 0 ? state.moduleRows[idx] : null;
        const ts = now();
        const row = {
          id: rowId || id(),
          module_id: moduleId,
          data_json: JSON.stringify(data),
          created_at: existing?.created_at || ts,
          updated_at: ts,
          sort_order: existing?.sort_order ?? String(nextModuleRowSortOrder(state.moduleRows, moduleId)),
        };
        if (idx >= 0) state.moduleRows[idx] = { ...state.moduleRows[idx], ...row };
        else state.moduleRows.push(row);
        save();
        return { id: row.id };
      },
      deleteRow: async (rowId) => {
        removeById(state.moduleRows, rowId);
        save();
        return true;
      },
      deleteRows: async (rowIds) => {
        const idSet = new Set(rowIds);
        removeWhere(state.moduleRows, (r) => idSet.has(r.id));
        save();
        return true;
      },
      importLedgerData: async (moduleId, { rows, newColumnNames, mode }) => {
        if (mode === 'replace') {
          removeWhere(state.moduleRows, (r) => r.module_id === moduleId);
        }
        let columnsAdded = 0;
        const existing = new Set(
          state.moduleColumns.filter((c) => c.module_id === moduleId).map((c) => normalizeHeader(c.name)),
        );
        for (const name of newColumnNames) {
          if (existing.has(normalizeHeader(name))) continue;
          const col = {
            id: id(),
            module_id: moduleId,
            name,
            col_key: colKeyFromName(name),
            col_type: name.includes('日期') || name.includes('时间') ? 'date' : 'text',
            sort_order: String(state.moduleColumns.filter((c) => c.module_id === moduleId).length),
          };
          state.moduleColumns.push(col);
          existing.add(normalizeHeader(name));
          columnsAdded++;
        }
        let sortIndex = mode === 'replace' ? 0 : nextModuleRowSortOrder(state.moduleRows, moduleId);
        const baseTime = Date.now();
        for (const data of rows) {
          const rowTs = new Date(baseTime + sortIndex).toISOString();
          state.moduleRows.push({
            id: id(),
            module_id: moduleId,
            data_json: JSON.stringify(data),
            created_at: rowTs,
            updated_at: rowTs,
            sort_order: String(sortIndex),
          });
          sortIndex++;
        }
        save();
        return { imported: rows.length, columnsAdded, mode };
      },
      importExcel: async () => ({ imported: 0, columnsAdded: 0, skipped: 0 }),
      exportExcel: async () => false,
    },
    projectNotes: {
      list: async (projectId, noteType) => state.projectNotes.filter((n) => n.project_id === projectId && (!noteType || n.note_type === noteType)),
      save: async (data) => {
        const row = upsert(state.projectNotes, data);
        save();
        return { id: row.id };
      },
      delete: async (noteId) => {
        removeById(state.projectNotes, noteId);
        save();
        return true;
      },
    },
    problems: {
      listCategories: async () => [...state.problemCategories],
      createCategory: async (name) => {
        const row = { id: id(), name };
        state.problemCategories.push(row);
        save();
        return { id: row.id };
      },
      deleteCategory: async (categoryId) => {
        removeById(state.problemCategories, categoryId);
        for (const problem of state.problems) {
          if (problem.category_id === categoryId) problem.category_id = '';
        }
        save();
        return true;
      },
      list: async () => sortByDate(state.problems).map((p) => ({
        ...p,
        category_name: state.problemCategories.find((c) => c.id === p.category_id)?.name || '',
      })),
      save: async (data) => {
        const row = upsert(state.problems, data);
        save();
        return { id: row.id };
      },
      delete: async (problemId) => {
        removeById(state.problems, problemId);
        save();
        return true;
      },
      importExcel: async () => importProblemsFromExcel(state, save),
      exportExcel: async (rows) => {
        const data = rows?.length
          ? rows
          : sortByDate(state.problems).map((p) => ({
            ...p,
            category_name: state.problemCategories.find((c) => c.id === p.category_id)?.name || '',
          }));
        if (data.length === 0) return false;
        await downloadProblemsExcel(data);
        return true;
      },
    },
    knowledge: {
      folders: async () => [...state.knowledgeFolders],
      createFolder: async (name, parentId) => {
        const row = { id: id(), parent_id: parentId || '', name, created_at: now() };
        state.knowledgeFolders.push(row);
        save();
        return { id: row.id };
      },
      updateFolder: async (folderId, data) => {
        const row = state.knowledgeFolders.find((folder) => folder.id === folderId);
        if (row) Object.assign(row, data);
        save();
        return true;
      },
      deleteFolder: async (folderId) => {
        const collectIds = (id: string): string[] => {
          const childIds = state.knowledgeFolders
            .filter((folder) => (folder.parent_id || '') === id)
            .map((folder) => folder.id as string);
          return [id, ...childIds.flatMap(collectIds)];
        };
        const folderIds = new Set(collectIds(folderId));
        removeWhere(state.knowledgeItems, (item) => folderIds.has(String(item.folder_id || '')));
        removeWhere(state.knowledgeFolders, (folder) => folderIds.has(folder.id as string));
        save();
        return true;
      },
      items: async (folderId) => [...state.knowledgeItems.filter((it) => !folderId || it.folder_id === folderId)],
      saveNote: async (data) => {
        const existing = data.id ? state.knowledgeItems.find((item) => item.id === data.id) : undefined;
        const payload = existing
          ? mergeKnowledgeItemPatch(existing, data)
          : { ...data, item_type: data.item_type || 'note' };
        const row = upsert(state.knowledgeItems, payload);
        save();
        return { id: row.id };
      },
      importFiles: async () => ({ imported: 0, ids: [] }),
      importFilesFromPaths: async () => ({ imported: 0, ids: [] }),
      replaceItemFile: async () => ({ ok: false, error: '网页版请使用浏览器导入文件' }),
      previewFileHtml: async () => '',
      exportOfficePdf: async () => ({
        ok: false,
        error: '网页版不支持 Office 转 PDF 预览，请使用桌面便携版',
      }),
      readItemFileBytes: async () => ({
        ok: false,
        error: '网页版请使用浏览器存储的文件；桌面版请通过「导入文件」写入本地磁盘',
      }),
      readWordPreviewBytes: async () => ({
        ok: false,
        error: '网页版不支持 .doc 高保真预览，请使用桌面便携版',
      }),
      openItemFile: async () => ({ ok: false, error: '请使用桌面便携版，在本地 Word / WPS 中打开原文件' }),
      showItemInFolder: async () => ({ ok: false, error: '请使用桌面便携版定位原文件' }),
      deleteItem: async (itemId) => {
        void deleteKnowledgeBlob(itemId).catch(() => undefined);
        void deleteEbookPreviewCacheForItem(itemId).catch(() => undefined);
        void deleteEbookSearchIndexForItem(itemId).catch(() => undefined);
        removeById(state.knowledgeItems, itemId);
        save();
        return true;
      },
    },
    search: {
      query: async (q) => {
        const ebookTexts = await loadEbookSearchTextMap(state.knowledgeItems);
        const hits = searchDocuments(buildSearchDocuments(state, ebookTexts), q);
        return { hits, total: hits.length, esReady: true, local: true };
      },
      queryKnowledge: async (q) => {
        const ebookTexts = await loadEbookSearchTextMap(state.knowledgeItems);
        const hits = searchKnowledgeDocuments(buildSearchDocuments(state, ebookTexts), q);
        return { hits, total: hits.length, esReady: false, local: true };
      },
      listModules: async () => state.modules.map((m) => ({ id: m.id, project_id: m.project_id, name: m.name })),
    },
    quiz: {
      categories: async () => state.quizCategories,
      createCategory: async (name, parentId) => {
        const row = { id: id(), parent_id: parentId || '', name };
        state.quizCategories.push(row);
        save();
        return { id: row.id };
      },
      deleteCategory: async (categoryId) => {
        for (const q of state.quiz) {
          if (q.category_id === categoryId) q.category_id = '';
        }
        for (const c of state.quizCategories) {
          if (c.parent_id === categoryId) c.parent_id = '';
        }
        removeById(state.quizCategories, categoryId);
        save();
        return true;
      },
      list: async () => state.quiz,
      save: async (data) => {
        const category = state.quizCategories.find((c) => c.id === data.category_id);
        const row = upsert(state.quiz, {
          ...data,
          category_name: category?.name || '',
        });
        save();
        return { id: row.id };
      },
      delete: async (questionId) => {
        removeById(state.quiz, questionId);
        save();
        return true;
      },
    },
  };
}

function loadState(): PreviewState {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    try {
      return { ...defaultState(), ...JSON.parse(raw) };
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }
  return defaultState();
}

function defaultState(): PreviewState {
  return {
    levels: [
      { id: 'level-high', name: '高' },
      { id: 'level-mid', name: '中' },
      { id: 'level-low', name: '低' },
    ],
    importantNotes: [],
    tasks: [],
    todos: [],
    meetings: [],
    projects: [],
    modules: [],
    moduleColumns: [],
    moduleRows: [],
    projectNotes: [],
    problemCategories: [],
    problems: [],
    knowledgeFolders: [],
    knowledgeItems: [],
    quizCategories: [],
    quiz: [],
  };
}

/** 部分更新时保留 item_type / content_html 等字段，避免「先建条目再补 file_path」把文件误存成笔记 */
function mergeKnowledgeItemPatch(
  existing: Record<string, string>,
  patch: Record<string, string>,
): Record<string, string> {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(patch, key);
  const merged: Record<string, string> = {
    ...existing,
    ...patch,
    id: existing.id,
    created_at: existing.created_at || patch.created_at,
  };
  if (!has('item_type')) merged.item_type = existing.item_type || 'file';
  if (!has('title')) merged.title = existing.title || '';
  if (!has('content_html')) merged.content_html = existing.content_html || '';
  if (!has('file_path')) merged.file_path = existing.file_path || '';
  if (!has('file_ext')) merged.file_ext = existing.file_ext || '';
  if (!has('folder_id')) merged.folder_id = existing.folder_id || '';
  return merged;
}

function upsert(rows: Array<Record<string, string>>, data: Record<string, string>) {
  const row = { ...data, id: data.id || id(), updated_at: now(), created_at: data.created_at || now() };
  const idx = rows.findIndex((r) => r.id === row.id);
  if (idx >= 0) {
    rows[idx] = { ...rows[idx], ...row };
    return rows[idx];
  }
  rows.unshift(row);
  return row;
}

function removeById<T extends { id?: string }>(rows: T[], rowId: string) {
  removeWhere(rows, (row) => row.id === rowId);
}

function removeWhere<T>(rows: T[], predicate: (row: T) => boolean) {
  let i = rows.length;
  while (i--) {
    if (predicate(rows[i])) rows.splice(i, 1);
  }
}

function sortByDate(rows: Array<Record<string, string>>) {
  return [...rows].sort((a, b) => String(b.occurred_at || b.updated_at || '').localeCompare(String(a.occurred_at || a.updated_at || '')));
}

function createDefaultModule(state: PreviewState, projectId: string, name: string, columns: string[], sortOrder: number) {
  const moduleId = id();
  state.modules.push({ id: moduleId, project_id: projectId, name, module_type: 'ledger', sort_order: String(sortOrder), created_at: now() });
  columns.forEach((col, index) => {
    state.moduleColumns.push({
      id: id(),
      module_id: moduleId,
      name: col,
      col_key: colKeyFromName(col),
      col_type: col.includes('日期') || col.includes('时间') ? 'date' : 'text',
      sort_order: String(index),
    });
  });
}

function createDefaultProblemModule(state: PreviewState, projectId: string, sortOrder: number) {
  const moduleId = id();
  state.modules.push({
    id: moduleId,
    project_id: projectId,
    name: '隐患台账',
    module_type: 'ledger',
    sort_order: String(sortOrder),
    created_at: now(),
  });
  for (const col of PROBLEM_LEDGER_COLUMNS) {
    state.moduleColumns.push({
      id: id(),
      module_id: moduleId,
      name: col.name,
      col_key: col.col_key,
      col_type: col.col_type,
      sort_order: String(col.sort_order),
    });
  }
}

function migrateProblemLedgerColumnsIfNeeded(state: PreviewState, moduleId: string): boolean {
  const mod = state.modules.find((m) => m.id === moduleId);
  if (!mod || mod.name !== '隐患台账') return false;
  const names = state.moduleColumns.filter((c) => c.module_id === moduleId).map((c) => c.name);
  if (!shouldMigrateProblemLedgerColumns(names)) return false;
  removeWhere(state.moduleColumns, (c) => c.module_id === moduleId);
  for (const col of PROBLEM_LEDGER_COLUMNS) {
    state.moduleColumns.push({
      id: id(),
      module_id: moduleId,
      name: col.name,
      col_key: col.col_key,
      col_type: col.col_type,
      sort_order: String(col.sort_order),
    });
  }
  return true;
}

function getModuleSnapshot(state: PreviewState, moduleId: string, options?: { includeRows?: boolean }) {
  return {
    module: state.modules.find((m) => m.id === moduleId),
    columns: state.moduleColumns.filter((c) => c.module_id === moduleId),
    rows: options?.includeRows === false
      ? []
      : sortModuleRows(state.moduleRows.filter((r) => r.module_id === moduleId)),
  };
}

function ensureProjectLedgerModules(state: PreviewState, projectId: string) {
  let changed = false;
  const modules = state.modules.filter((m) => m.project_id === projectId);
  if (!modules.some((m) => m.name === '试验台账')) {
    createDefaultModule(state, projectId, '试验台账', getDefaultExperimentColumns(), 0);
    changed = true;
  }
  if (!modules.some((m) => m.name === '隐患台账')) {
    createDefaultProblemModule(state, projectId, 1);
    changed = true;
  } else {
    const probMod = modules.find((m) => m.name === '隐患台账');
    if (probMod && migrateProblemLedgerColumnsIfNeeded(state, probMod.id)) changed = true;
  }
  return changed;
}

function importProblemsFromExcel(state: PreviewState, persist: () => void) {
  return pickExcelFile().then(async (file) => {
    if (!file) return { imported: 0 };
    const parsed = await readProblemRowsFromFile(file);
    if (parsed.length === 0) return { imported: 0 };
    let imported = 0;
    const ts = now();
    for (const row of parsed) {
      const categoryName = row.category_name?.trim();
      let categoryId = '';
      if (categoryName) {
        let cat = state.problemCategories.find((c) => c.name === categoryName);
        if (!cat) {
          cat = { id: id(), name: categoryName };
          state.problemCategories.push(cat);
        }
        categoryId = cat.id;
      }
      state.problems.push({
        id: id(),
        occurred_at: row.occurred_at || '',
        project_name: row.project_name || '',
        category_id: categoryId,
        problem_type: row.problem_type || '',
        description: row.description || '',
        measures: row.measures || '',
        remark: row.remark || '',
        created_at: ts,
        updated_at: ts,
      });
      imported += 1;
    }
    persist();
    return { imported };
  });
}

function getDashboardExperimentPending(state: PreviewState) {
  state.projects.forEach((p) => {
    ensureProjectLedgerModules(state, p.id);
  });
  return buildExperimentPendingLists(state.projects, (projectId) => {
    const expMod = state.modules.find((m) => m.project_id === projectId && m.name === '试验台账');
    if (!expMod) return null;
    return {
      moduleId: expMod.id,
      rows: state.moduleRows
        .filter((r) => r.module_id === expMod.id)
        .map((r) => ({ id: r.id, data: parseRow(r) })),
    };
  });
}

function projectStats(state: PreviewState, projectId: string) {
  const modules = state.modules.filter((m) => m.project_id === projectId);
  const expMod = modules.find((m) => m.name === '试验台账');
  const probMod = modules.find((m) => m.name === '隐患台账');

  const expRows = expMod ? state.moduleRows.filter((r) => r.module_id === expMod.id).map(parseRow) : [];
  const probRows = probMod ? state.moduleRows.filter((r) => r.module_id === probMod.id).map(parseRow) : [];

  return {
    experiment: {
      total: expRows.length,
      reported: expRows.filter((r) => String(r['试验报告编号'] || r[colKeyFromName('试验报告编号')] || '').trim()).length,
      entrusted: expRows.filter((r) => String(r['委托单编号'] || r[colKeyFromName('委托单编号')] || '').trim()).length,
      byCategory: countBy(expRows, (r) => r['实验类别'] || r[colKeyFromName('实验类别')] || '未分类'),
    },
    problem: {
      total: probRows.length,
      byType: countBy(probRows, (r) => problemLedgerStatsCategory(r)),
    },
  };
}

function parseRow(row: Record<string, string>) {
  try {
    return JSON.parse(row.data_json || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

function countBy(rows: Array<Record<string, string>>, selector: (row: Record<string, string>) => string) {
  const map = new Map<string, number>();
  rows.forEach((row) => {
    const key = selector(row) || '未分类';
    map.set(key, (map.get(key) || 0) + 1);
  });
  return [...map.entries()].map(([name, count]) => ({ name, count }));
}

function getDefaultExperimentColumns() {
  return [
    '单位工程名称', '使用部位', '材料名称', '实验类别', '牌号/材质', '规格直径(mm)',
    '代表数量/浇筑量', '生产厂家', '质保书编号', '批号/龄期', '取样数量',
    '浇筑/委托日期', '实验日期', '委托单编号', '试验报告编号', '报审编号', '备注',
  ];
}

function now() {
  return new Date().toISOString();
}

function id() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
