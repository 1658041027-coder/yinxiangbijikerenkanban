import { contextBridge, ipcRenderer } from 'electron';

const api = {
  getStatus: () => ipcRenderer.invoke('app:getStatus'),
  reconnectEs: () => ipcRenderer.invoke('app:reconnectEs'),
  reindexSearch: () => ipcRenderer.invoke('app:reindexSearch') as Promise<{ ok: boolean; count: number; message: string }>,
  epub: {
    startService: () => ipcRenderer.invoke('epub:startService') as Promise<boolean>,
  },
  appSettings: {
    get: () => ipcRenderer.invoke('appSettings:get'),
    save: (settings: Record<string, unknown>) => ipcRenderer.invoke('appSettings:save', settings),
  },

  dashboard: {
    get: () => ipcRenderer.invoke('dashboard:get'),
  },
  levels: {
    list: () => ipcRenderer.invoke('levels:list'),
    create: (name: string) => ipcRenderer.invoke('levels:create', name),
    delete: (id: string) => ipcRenderer.invoke('levels:delete', id),
  },
  importantNotes: {
    list: () => ipcRenderer.invoke('importantNotes:list'),
    save: (data: Record<string, string>) => ipcRenderer.invoke('importantNotes:save', data),
    delete: (id: string) => ipcRenderer.invoke('importantNotes:delete', id),
  },
  tasks: {
    list: () => ipcRenderer.invoke('tasks:list'),
    save: (data: Record<string, string>) => ipcRenderer.invoke('tasks:save', data),
    delete: (id: string) => ipcRenderer.invoke('tasks:delete', id),
  },
  todos: {
    list: () => ipcRenderer.invoke('todos:list'),
    save: (data: Record<string, string>) => ipcRenderer.invoke('todos:save', data),
    delete: (id: string) => ipcRenderer.invoke('todos:delete', id),
  },
  meetings: {
    list: () => ipcRenderer.invoke('meetings:list'),
    save: (data: Record<string, string>) => ipcRenderer.invoke('meetings:save', data),
    delete: (id: string) => ipcRenderer.invoke('meetings:delete', id),
  },
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    create: (name: string, desc?: string) => ipcRenderer.invoke('projects:create', name, desc),
    update: (id: string, data: Record<string, string>) => ipcRenderer.invoke('projects:update', id, data),
    delete: (id: string) => ipcRenderer.invoke('projects:delete', id),
    getDetail: (id: string) => ipcRenderer.invoke('projects:getDetail', id),
    loadWorkspace: (
      id: string,
      options?: { preferModuleId?: string | null; keepModuleId?: string | null; skipModuleRows?: boolean },
    ) => ipcRenderer.invoke('projects:loadWorkspace', id, options),
    stats: (id: string) => ipcRenderer.invoke('projects:stats', id),
  },
  modules: {
    get: (id: string) => ipcRenderer.invoke('modules:get', id),
    create: (projectId: string, name: string) => ipcRenderer.invoke('modules:create', projectId, name),
    delete: (id: string) => ipcRenderer.invoke('modules:delete', id),
    addColumn: (moduleId: string, name: string, colType?: string) => ipcRenderer.invoke('modules:addColumn', moduleId, name, colType),
    deleteColumn: (columnId: string) => ipcRenderer.invoke('modules:deleteColumn', columnId),
    saveRow: (moduleId: string, data: Record<string, string>, rowId?: string) => ipcRenderer.invoke('modules:saveRow', moduleId, data, rowId),
    deleteRow: (rowId: string) => ipcRenderer.invoke('modules:deleteRow', rowId),
    deleteRows: (rowIds: string[]) => ipcRenderer.invoke('modules:deleteRows', rowIds),
    importLedgerData: (
      moduleId: string,
      payload: { rows: Record<string, string>[]; newColumnNames: string[]; mode: 'append' | 'replace' },
    ) => ipcRenderer.invoke('modules:importLedgerData', moduleId, payload),
    importExcel: (moduleId: string) => ipcRenderer.invoke('modules:importExcel', moduleId),
    exportExcel: (moduleId: string) => ipcRenderer.invoke('modules:exportExcel', moduleId),
  },
  projectNotes: {
    list: (projectId: string, noteType?: string) => ipcRenderer.invoke('projectNotes:list', projectId, noteType),
    save: (data: Record<string, string>) => ipcRenderer.invoke('projectNotes:save', data),
    delete: (id: string) => ipcRenderer.invoke('projectNotes:delete', id),
  },
  problems: {
    listCategories: () => ipcRenderer.invoke('problemCategories:list'),
    createCategory: (name: string) => ipcRenderer.invoke('problemCategories:create', name),
    deleteCategory: (categoryId: string) => ipcRenderer.invoke('problemCategories:delete', categoryId),
    list: () => ipcRenderer.invoke('problems:list'),
    save: (data: Record<string, string>) => ipcRenderer.invoke('problems:save', data),
    delete: (id: string) => ipcRenderer.invoke('problems:delete', id),
    importExcel: () => ipcRenderer.invoke('problems:importExcel'),
    exportExcel: (rows?: Array<Record<string, string>>) => ipcRenderer.invoke('problems:exportExcel', rows),
  },
  knowledge: {
    folders: () => ipcRenderer.invoke('knowledge:folders'),
    createFolder: (name: string, parentId?: string) => ipcRenderer.invoke('knowledge:createFolder', name, parentId),
    updateFolder: (id: string, data: Record<string, string>) => ipcRenderer.invoke('knowledge:updateFolder', id, data),
    deleteFolder: (id: string) => ipcRenderer.invoke('knowledge:deleteFolder', id),
    items: (folderId?: string) => ipcRenderer.invoke('knowledge:items', folderId),
    saveNote: (data: Record<string, string>) => ipcRenderer.invoke('knowledge:saveNote', data),
    importFiles: (folderId?: string) => ipcRenderer.invoke('knowledge:importFiles', folderId),
    importFilesFromPaths: (folderId: string | undefined, paths: string[]) =>
      ipcRenderer.invoke('knowledge:importFilesFromPaths', folderId, paths),
    replaceItemFile: (itemId: string, sourcePath: string) =>
      ipcRenderer.invoke('knowledge:replaceItemFile', itemId, sourcePath),
    previewFileHtml: (filePath: string) => ipcRenderer.invoke('knowledge:previewFileHtml', filePath),
    exportOfficePdf: (filePath: string) => ipcRenderer.invoke('knowledge:exportOfficePdf', filePath),
    readItemFileBytes: (filePath: string) => ipcRenderer.invoke('knowledge:readItemFileBytes', filePath),
    readWordPreviewBytes: (filePath: string) => ipcRenderer.invoke('knowledge:readWordPreviewBytes', filePath),
    openItemFile: (filePath: string) => ipcRenderer.invoke('knowledge:openItemFile', filePath),
    showItemInFolder: (filePath: string) => ipcRenderer.invoke('knowledge:showItemInFolder', filePath),
    deleteItem: (id: string) => ipcRenderer.invoke('knowledge:deleteItem', id),
    pdfNeedsOcr: (itemId: string) => ipcRenderer.invoke('knowledge:pdfNeedsOcr', itemId) as Promise<{ needsOcr: boolean }>,
    ocrItem: (itemId: string) => ipcRenderer.invoke('knowledge:ocrItem', itemId) as Promise<{ ok: boolean; chars: number; message?: string; error?: string }>,
    onOcrProgress: (cb: (p: { itemId: string; page: number; total: number; status: string }) => void) => {
      const listener = (_e: unknown, payload: { itemId: string; page: number; total: number; status: string }) => cb(payload);
      ipcRenderer.on('knowledge:ocrProgress', listener);
      return () => ipcRenderer.removeListener('knowledge:ocrProgress', listener);
    },
  },
  search: {
    query: (q: string) => ipcRenderer.invoke('search:query', q),
    queryKnowledge: (q: string) => ipcRenderer.invoke('search:queryKnowledge', q),
    listModules: () => ipcRenderer.invoke('search:listModules'),
  },
  quiz: {
    categories: () => ipcRenderer.invoke('quizCategories:list'),
    createCategory: (name: string, parentId?: string) => ipcRenderer.invoke('quizCategories:create', name, parentId),
    deleteCategory: (categoryId: string) => ipcRenderer.invoke('quizCategories:delete', categoryId),
    list: () => ipcRenderer.invoke('quiz:list'),
    save: (data: Record<string, string>) => ipcRenderer.invoke('quiz:save', data),
    delete: (id: string) => ipcRenderer.invoke('quiz:delete', id),
  },
};

contextBridge.exposeInMainWorld('workbench', api);

export type WorkbenchApi = typeof api;
