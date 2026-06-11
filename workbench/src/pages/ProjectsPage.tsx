import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LedgerEditableTable } from '@/components/LedgerEditableTable';
import { LedgerStatsModal } from '@/components/LedgerStatsPanel';
import { DatePicker } from '@/components/DatePicker';
import { api } from '@/lib/api';
import type { ProjectLedgerFocus } from '@/lib/projectsNav';
import { formatDate, formatDateTime } from '@/lib/date';
import { downloadLedgerWorkbook, ledgerExportFilename, parseLedgerWorkbook } from '@/lib/ledgerExcel';
import { DeferredRichEditor } from '@/components/DeferredRichEditor';
import type { RichEditorDialog } from '@/components/RichEditor';
import { useDialog } from '@/components/AppDialog';
import { stripHtml } from '@/lib/html';
import { buildProjectNoteTitle, resolveDashboardWeather } from '@/lib/projectNoteTitle';
import { pickDefaultModuleId } from '@/lib/projectModules';
import { ProjectInfoAutoScrollText } from '@/components/ProjectInfoAutoScrollText';

export function ProjectsPage({
  focus,
  onFocusHandled,
}: {
  focus: ProjectLedgerFocus | null;
  onFocusHandled: () => void;
}) {
  const [projects, setProjects] = useState<Array<Record<string, string>>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [stats, setStats] = useState<Record<string, unknown> | null>(null);
  const [activeModuleId, setActiveModuleId] = useState<string | null>(null);
  const [moduleData, setModuleData] = useState<Record<string, unknown> | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [projectSearchName, setProjectSearchName] = useState('');
  const [projectDateFrom, setProjectDateFrom] = useState('');
  const [projectDateTo, setProjectDateTo] = useState('');
  const skipNextSelectionEffect = useRef(false);
  const skipNextModuleReload = useRef(false);
  const [projectDraft, setProjectDraft] = useState<ProjectInfoDraft>(emptyProjectInfoDraft());
  const [newModuleName, setNewModuleName] = useState('');
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState<LedgerColType>('text');
  const [deleteColId, setDeleteColId] = useState('');
  const [rowKeyword, setRowKeyword] = useState('');
  const [ledgerSearchDraft, setLedgerSearchDraft] = useState('');
  const [ledgerColumnFilters, setLedgerColumnFilters] = useState<LedgerColumnFilter[]>([]);
  const [ledgerAddModalOpen, setLedgerAddModalOpen] = useState(false);
  const [ledgerStatsOpen, setLedgerStatsOpen] = useState(false);
  const [noteAutoHeader, setNoteAutoHeader] = useState('');
  const [noteHeaderLoading, setNoteHeaderLoading] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteHtml, setNoteHtml] = useState('');
  const [noteType, setNoteType] = useState<'note' | 'diary'>('note');
  const [expandedNoteIds, setExpandedNoteIds] = useState<string[]>([]);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [rowDraft, setRowDraft] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [highlightRowId, setHighlightRowId] = useState<string | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [projectInfoModalOpen, setProjectInfoModalOpen] = useState(false);
  const [deletingNoteIds, setDeletingNoteIds] = useState<string[]>([]);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const saveNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const detailRequestRef = useRef(0);
  const moduleRequestRef = useRef(0);
  const moduleCacheRef = useRef(new Map<string, Record<string, unknown>>());
  const dialog = useDialog();
  const [detailLoading, setDetailLoading] = useState(false);
  const [moduleRowsLoading, setModuleRowsLoading] = useState(false);
  const [projectsLoadError, setProjectsLoadError] = useState<string | null>(null);

  useEffect(() => () => {
    if (saveNoticeTimerRef.current) clearTimeout(saveNoticeTimerRef.current);
  }, []);

  const showSaveNotice = (message: string) => {
    if (saveNoticeTimerRef.current) clearTimeout(saveNoticeTimerRef.current);
    setSaveNotice(message);
    saveNoticeTimerRef.current = setTimeout(() => {
      setSaveNotice(null);
      saveNoticeTimerRef.current = null;
    }, 2400);
  };

  const reloadProjects = async () => {
    try {
      const list = await api().projects.list();
      setProjects([...list]);
      setProjectsLoadError(null);
      return list;
    } catch (err) {
      const message = err instanceof Error ? err.message : '未知错误';
      setProjectsLoadError(message);
      return [];
    }
  };

  const filterProjects = (list: Array<Record<string, string>>) =>
    list.filter((p) => matchesProjectSearch(p, projectSearchName, projectDateFrom, projectDateTo));

  const rememberModuleData = useCallback((projectId: string, moduleId: string, data: Record<string, unknown>) => {
    moduleCacheRef.current.set(`${projectId}:${moduleId}`, data);
  }, []);

  const fetchModuleRows = useCallback(async (projectId: string, moduleId: string, detailToken: number) => {
    const cacheKey = `${projectId}:${moduleId}`;
    const cached = moduleCacheRef.current.get(cacheKey);
    if (cached) {
      startTransition(() => setModuleData(cached));
    } else {
      setModuleRowsLoading(true);
    }

    const moduleToken = ++moduleRequestRef.current;
    try {
      const data = await api().modules.get(moduleId);
      if (detailToken !== detailRequestRef.current) return;
      if (moduleToken !== moduleRequestRef.current) return;
      const mod = data.module as { project_id?: string } | undefined;
      if (mod?.project_id && mod.project_id !== projectId) return;
      rememberModuleData(projectId, moduleId, data);
      startTransition(() => setModuleData(data));
    } finally {
      if (detailToken === detailRequestRef.current && moduleToken === moduleRequestRef.current) {
        setModuleRowsLoading(false);
      }
    }
  }, [rememberModuleData]);

  const reloadDetail = async (id: string, options?: { keepModule?: boolean; preferModuleId?: string | null }) => {
    const token = ++detailRequestRef.current;
    moduleRequestRef.current += 1;
    setDetailLoading(true);
    setModuleRowsLoading(false);
    setModuleData(null);

    try {
      const payload = await api().projects.loadWorkspace(id, {
        preferModuleId: options?.preferModuleId,
        keepModuleId: options?.keepModule ? activeModuleId : null,
        skipModuleRows: true,
      });
      if (token !== detailRequestRef.current) return null;

      const d = {
        project: payload.project,
        modules: payload.modules,
        notes: payload.notes,
      };
      setDetail(d);
      const project = d.project as Record<string, string> | undefined;
      setProjectDraft(projectToInfoDraft(project));

      const nextModuleId = (payload.activeModuleId as string | null) ?? null;
      if (nextModuleId !== activeModuleId) skipNextModuleReload.current = true;
      setActiveModuleId(nextModuleId);

      void api().projects.stats(id).then((s) => {
        if (token === detailRequestRef.current) setStats(s);
      });

      const meta = payload.moduleData as Record<string, unknown> | null;
      if (nextModuleId && meta) {
        const mod = meta.module as { project_id?: string } | undefined;
        if (mod?.project_id && mod.project_id !== id) {
          return d;
        }
        const cached = moduleCacheRef.current.get(`${id}:${nextModuleId}`);
        setModuleData(cached ?? meta);
        void fetchModuleRows(id, nextModuleId, token);
      } else {
        setModuleData(null);
      }
      return d;
    } finally {
      if (token === detailRequestRef.current) setDetailLoading(false);
    }
  };

  const reloadStats = async (id: string) => {
    const s = await api().projects.stats(id);
    setStats(s);
  };

  const selectProjectAfterListChange = async (list: Array<Record<string, string>>, nextId: string | null) => {
    const filtered = filterProjects(list);
    let id = nextId;
    if (id && !list.some((p) => p.id === id)) id = null;
    if (!id) id = filtered[0]?.id ?? null;

    if (!id) {
      setSelectedId(null);
      setDetail(null);
      setStats(null);
      setModuleData(null);
      setActiveModuleId(null);
      setProjectDraft(emptyProjectInfoDraft());
      return;
    }

    skipNextSelectionEffect.current = true;
    setSelectedId(id);
    await reloadDetail(id, { keepModule: true });
  };

  const saveProjectInfo = async (): Promise<boolean> => {
    if (!selectedId || !projectDraft.name.trim()) {
      await dialog.alert('请填写项目名称', '无法保存');
      return false;
    }
    const id = selectedId;
    const payload = {
      ...projectDraft,
      name: projectDraft.name.trim(),
    };
    try {
      await api().projects.update(id, payload);
      const updatedAt = new Date().toISOString();
      const nextProject = { ...payload, updated_at: updatedAt };
      setProjectDraft(projectToInfoDraft(nextProject));
      setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, ...nextProject } : p)));
      setDetail((prev) => {
        if (!prev) return prev;
        const project = (prev.project as Record<string, string> | undefined) || {};
        return { ...prev, project: { ...project, ...nextProject } };
      });
      showSaveNotice('项目信息已保存');
      return true;
    } catch (err) {
      await dialog.alert(`保存失败：${err instanceof Error ? err.message : '未知错误'}`, '保存失败');
      return false;
    }
  };

  const openProjectInfoModal = () => {
    setProjectDraft(projectToInfoDraft(selectedProject));
    setProjectInfoModalOpen(true);
  };

  const closeProjectInfoModal = () => {
    setProjectInfoModalOpen(false);
    setProjectDraft(projectToInfoDraft(selectedProject));
  };

  const saveProjectInfoFromModal = async () => {
    if (await saveProjectInfo()) setProjectInfoModalOpen(false);
  };

  const patchProjectDraft = (patch: Partial<ProjectInfoDraft>) => {
    setProjectDraft((prev) => ({ ...prev, ...patch }));
  };

  const deleteProject = async () => {
    if (!selectedId) return;
    if (!await dialog.confirm({
      title: '删除项目',
      message: '确定删除该项目？其台账、笔记等数据将一并删除。',
      confirmText: '删除',
      danger: true,
    })) return;
    const id = selectedId;
    await api().projects.delete(id);
    const list = projects.filter((p) => p.id !== id);
    setProjects(list);
    const filtered = filterProjects(list);
    const nextId = filtered[0]?.id ?? null;
    await selectProjectAfterListChange(list, nextId);
  };

  const reloadModule = async (moduleId: string, projectId: string | null) => {
    if (!projectId) return;
    await fetchModuleRows(projectId, moduleId, detailRequestRef.current);
  };

  useEffect(() => { reloadProjects(); }, []);

  useEffect(() => {
    if (!focus) return;
    const apply = async () => {
      skipNextSelectionEffect.current = true;
      setRowKeyword('');
      setLedgerSearchDraft('');
      setLedgerColumnFilters([]);
      setSelectedId(focus.projectId);
      const d = await reloadDetail(focus.projectId, focus.moduleId ? { preferModuleId: focus.moduleId } : undefined);
      if (focus.moduleId) setActiveModuleId(focus.moduleId);
      if (focus.rowId) setHighlightRowId(focus.rowId);
      if (focus.noteId && d) {
        const note = ((d.notes as Array<Record<string, string>>) || []).find((n) => n.id === focus.noteId);
        if (note) setExpandedNoteIds([note.id]);
      }
      onFocusHandled();
    };
    void apply();
  }, [focus?.projectId, focus?.moduleId, focus?.rowId, focus?.noteId]);

  useEffect(() => {
    if (!highlightRowId) return;
    const timer = window.setTimeout(() => setHighlightRowId(null), 10000);
    return () => window.clearTimeout(timer);
  }, [highlightRowId, activeModuleId]);

  const filteredProjects = useMemo(
    () => projects.filter((p) => matchesProjectSearch(p, projectSearchName, projectDateFrom, projectDateTo)),
    [projects, projects.length, projectSearchName, projectDateFrom, projectDateTo],
  );

  const selectedProject = projects.find((p) => p.id === selectedId);
  const hasProjectFilters = Boolean(projectSearchName.trim() || projectDateFrom || projectDateTo);

  useEffect(() => {
    if (projects.length === 0) return;
    if (filteredProjects.length === 0) {
      if (selectedId) {
        setSelectedId(null);
        setDetail(null);
        setStats(null);
        setModuleData(null);
        setActiveModuleId(null);
      }
      return;
    }
    if (selectedId && filteredProjects.some((p) => p.id === selectedId)) return;
    setSelectedId(filteredProjects[0].id);
  }, [projects.length, filteredProjects, projectSearchName, projectDateFrom, projectDateTo, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    if (skipNextSelectionEffect.current) {
      skipNextSelectionEffect.current = false;
      return;
    }

    setRowDraft({});
    setDeleteColId('');
    setRowKeyword('');
    setLedgerSearchDraft('');
    setLedgerColumnFilters([]);
    setExpandedNoteIds([]);
    setNoteModalOpen(false);
    setEditingNoteId(null);
    setNoteAutoHeader('');
    setNoteHeaderLoading(false);
    setNoteHtml('');

    void reloadDetail(selectedId);
  }, [selectedId]);

  useEffect(() => {
    if (!activeModuleId || !selectedId) return;
    if (skipNextModuleReload.current) {
      skipNextModuleReload.current = false;
      return;
    }
    const detailProjectId = (detail?.project as { id?: string } | undefined)?.id;
    if (detailProjectId && detailProjectId !== selectedId) return;
    reloadModule(activeModuleId, selectedId);
  }, [activeModuleId, selectedId, detail?.project]);
  useEffect(() => {
    setDeleteColId('');
    setRowKeyword('');
    setLedgerSearchDraft('');
    setLedgerColumnFilters([]);
    setSelectedRowIds([]);
    setLedgerStatsOpen(false);
  }, [activeModuleId]);

  const modules = (detail?.modules as Array<{ id: string; name: string }>) || [];
  const ledgerModules = [...modules].sort((a, b) => {
    const rank = (name: string) => (name === '试验台账' ? 0 : name === '隐患台账' ? 1 : 2);
    const diff = rank(a.name) - rank(b.name);
    return diff !== 0 ? diff : a.name.localeCompare(b.name, 'zh-CN');
  });
  const projectDisplayName = projectDraft.name || '当前项目';
  const activeModuleName = modules.find((m) => m.id === activeModuleId)?.name || '台账';
  const notes = (detail?.notes as Array<Record<string, string>>) || [];
  const columns = (moduleData?.columns as Array<{ id: string; name: string; col_key: string; col_type?: string }>) || [];
  const rows = (moduleData?.rows as Array<{ id: string; data_json: string }>) || [];
  const filteredRows = useMemo(() => {
    let result = rows;
    const kw = rowKeyword.trim().toLowerCase();
    if (kw) {
      result = result.filter((row) => matchesLedgerKeyword(safeParse(row.data_json), columns, kw));
    }
    const activeFilters = ledgerColumnFilters.filter((f) => f.columnId && f.value.trim());
    if (activeFilters.length) {
      result = result.filter((row) => matchesLedgerColumnFilters(safeParse(row.data_json), columns, activeFilters));
    }
    return result;
  }, [rows, columns, rowKeyword, ledgerColumnFilters]);

  const hasActiveColumnFilters = ledgerColumnFilters.some((f) => f.columnId && f.value.trim());
  const hasLedgerFilters = Boolean(rowKeyword.trim() || hasActiveColumnFilters);

  const addLedgerColumnFilter = () => {
    if (columns.length === 0) return;
    setLedgerColumnFilters((prev) => [
      ...prev,
      { id: newLedgerFilterId(), columnId: columns[0].id, value: '' },
    ]);
  };

  const patchLedgerColumnFilter = (id: string, patch: Partial<Pick<LedgerColumnFilter, 'columnId' | 'value'>>) => {
    setLedgerColumnFilters((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  };

  const removeLedgerColumnFilter = (id: string) => {
    setLedgerColumnFilters((prev) => prev.filter((f) => f.id !== id));
  };

  const applyLedgerSearch = () => {
    setRowKeyword(ledgerSearchDraft.trim());
  };

  const clearLedgerFilters = () => {
    setRowKeyword('');
    setLedgerSearchDraft('');
    setLedgerColumnFilters([]);
  };

  const experiment = stats?.experiment as { total?: number; reported?: number; entrusted?: number; byCategory?: Array<{ name: string; count: number }> } | undefined;
  const problem = stats?.problem as { total?: number; byType?: Array<{ name: string; count: number }> } | undefined;

  const handleImportExcel = async (file: File) => {
    if (!activeModuleId || !selectedId) return;
    if (activeModuleName !== '隐患台账' && /问题/.test(file.name)) {
      const proceed = await dialog.confirm({
        title: '确认导入台账',
        message: `文件名「${file.name}」像是隐患台账。\n\n请确认已在页面上方选中「隐患台账」标签。`,
        confirmText: '继续导入',
        cancelText: '先切换',
      });
      if (!proceed) return;
    }
    setImporting(true);
    try {
      const parsed = parseLedgerWorkbook(await file.arrayBuffer(), columns, { moduleName: activeModuleName });
      if (!parsed.ok) {
        await dialog.alert(parsed.reason, '导入失败');
        return;
      }

      const replace = await dialog.confirm({
        title: '选择导入方式',
        message: `已从工作表「${parsed.sheetName}」识别 ${parsed.rows.length} 行数据${parsed.newColumnNames.length ? `，将新增 ${parsed.newColumnNames.length} 列` : ''}。`,
        confirmText: '清空后导入',
        cancelText: '追加导入',
      });
      const mode = replace ? 'replace' : 'append';

      const result = await api().modules.importLedgerData(activeModuleId, {
        rows: parsed.rows,
        newColumnNames: parsed.newColumnNames,
        mode,
      });

      await reloadModule(activeModuleId, selectedId);
      void reloadStats(selectedId);
      setRowKeyword('');
      setLedgerSearchDraft('');
      setLedgerColumnFilters([]);

      await dialog.alert(
        `从「${parsed.sheetName}」导入完成：${result.imported} 行${result.columnsAdded ? `，新增 ${result.columnsAdded} 列` : ''}${parsed.skipped ? `，跳过 ${parsed.skipped} 行` : ''}${mode === 'replace' ? '（已替换原有数据）' : '（已追加）'}`,
        '导入完成',
      );
    } catch (err) {
      await dialog.alert(`导入失败：${err instanceof Error ? err.message : '未知错误'}`, '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const handleExportExcel = async () => {
    if (!activeModuleId) return;

    let exportRows = rows;
    if (hasLedgerFilters && filteredRows.length !== rows.length) {
      const useFiltered = await dialog.confirm({
        title: '选择导出范围',
        message: `当前筛选匹配 ${filteredRows.length} / ${rows.length} 条。`,
        confirmText: '导出筛选结果',
        cancelText: '导出全部',
      });
      if (useFiltered) exportRows = filteredRows;
    }

    if (exportRows.length === 0) {
      void dialog.alert('没有可导出的数据');
      return;
    }

    const filename = ledgerExportFilename(projectDisplayName, activeModuleName);
    downloadLedgerWorkbook(exportRows, columns, activeModuleName, filename, safeParse, activeModuleName);
  };

  const deleteActiveModule = async () => {
    if (!activeModuleId || !selectedId) return;
    const mod = modules.find((m) => m.id === activeModuleId);
    if (!await dialog.confirm({
      title: '删除模块',
      message: `确定删除模块「${mod?.name || ''}」？该模块下的列与数据将一并删除。`,
      confirmText: '删除',
      danger: true,
    })) return;
    const remaining = modules.filter((m) => m.id !== activeModuleId);
    const nextId = pickDefaultModuleId(remaining);
    await api().modules.delete(activeModuleId);
    setRowDraft({});
    setDetail((prev) => {
      if (!prev) return prev;
      return { ...prev, modules: remaining };
    });
    skipNextModuleReload.current = true;
    setActiveModuleId(nextId);
    if (nextId) await reloadModule(nextId, selectedId);
    else setModuleData(null);
  };

  const saveInlineRow = async (rowId: string, data: Record<string, string>) => {
    if (!activeModuleId || !selectedId) return;
    await api().modules.saveRow(activeModuleId, data, rowId);
    setModuleData((prev) => {
      if (!prev) return prev;
      const prevRows = ((prev.rows as Array<{ id: string; data_json: string }>) || []);
      return {
        ...prev,
        rows: prevRows.map((row) => (row.id === rowId ? { ...row, data_json: JSON.stringify(data) } : row)),
      };
    });
    void reloadStats(selectedId);
  };

  const handleDeleteRow = async (rowId: string) => {
    if (!activeModuleId || !selectedId) return;
    await api().modules.deleteRow(rowId);
    setSelectedRowIds((ids) => ids.filter((id) => id !== rowId));
    setModuleData((prev) => {
      if (!prev) return prev;
      const prevRows = ((prev.rows as Array<{ id: string; data_json: string }>) || []);
      return { ...prev, rows: prevRows.filter((row) => row.id !== rowId) };
    });
    void reloadStats(selectedId);
  };

  const handleBatchDelete = async () => {
    if (!activeModuleId || !selectedId || selectedRowIds.length === 0) return;
    if (!await dialog.confirm({
      title: '批量删除',
      message: `确定删除选中的 ${selectedRowIds.length} 行数据？`,
      confirmText: '删除',
      danger: true,
    })) return;
    setBatchDeleting(true);
    try {
      await api().modules.deleteRows(selectedRowIds);
      const deleted = new Set(selectedRowIds);
      setSelectedRowIds([]);
      setModuleData((prev) => {
        if (!prev) return prev;
        const prevRows = ((prev.rows as Array<{ id: string; data_json: string }>) || []);
        return { ...prev, rows: prevRows.filter((row) => !deleted.has(row.id)) };
      });
      void reloadStats(selectedId);
    } finally {
      setBatchDeleting(false);
    }
  };

  const refreshNoteAutoHeader = useCallback(async () => {
    setNoteHeaderLoading(true);
    try {
      const weather = await resolveDashboardWeather();
      setNoteAutoHeader(buildProjectNoteTitle(weather));
    } finally {
      setNoteHeaderLoading(false);
    }
  }, []);

  const closeNoteModal = () => {
    setNoteModalOpen(false);
    setEditingNoteId(null);
    setNoteAutoHeader('');
    setNoteHtml('');
    setNoteType('note');
    setNoteHeaderLoading(false);
    setNoteSaving(false);
  };

  const openNewNoteModal = () => {
    setEditingNoteId(null);
    setNoteAutoHeader('');
    setNoteHtml('');
    setNoteType('note');
    setNoteModalOpen(true);
    void refreshNoteAutoHeader();
  };

  const toggleNoteExpanded = (id: string) => {
    setExpandedNoteIds((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]));
  };

  const startEditNote = (note: Record<string, string>) => {
    setEditingNoteId(note.id);
    setNoteAutoHeader(note.title || '');
    setNoteHtml(note.content_html || '');
    setNoteType(note.note_type === 'diary' ? 'diary' : 'note');
    setNoteModalOpen(true);
    setNoteHeaderLoading(false);
  };

  const saveProjectNote = async () => {
    if (!selectedId || noteSaving) return;
    setNoteSaving(true);
    try {
      let title = '';
      if (editingNoteId) {
        title = notes.find((n) => n.id === editingNoteId)?.title?.trim() || '';
      }
      if (!title) {
        const weather = await resolveDashboardWeather();
        title = buildProjectNoteTitle(weather);
        if (!weather) {
          await dialog.alert('无法获取天气，请先在首页看板设置城市并点击「查询」。', '无法保存');
          return;
        }
      }
      const payload: Record<string, string> = {
        project_id: selectedId,
        title,
        content_html: noteHtml,
        note_type: noteType,
      };
      if (editingNoteId) payload.id = editingNoteId;
      const saved = await api().projectNotes.save(payload);
      const noteId = saved.id || editingNoteId || '';
      const savedAt = new Date().toISOString();
      setDetail((prev) => {
        if (!prev) return prev;
        const prevNotes = ((prev.notes as Array<Record<string, string>>) || []);
        const existing = prevNotes.find((note) => note.id === noteId);
        const nextNote = {
          ...existing,
          ...payload,
          id: noteId,
          created_at: existing?.created_at || savedAt,
          updated_at: savedAt,
        };
        const nextNotes = existing
          ? prevNotes.map((note) => (note.id === noteId ? nextNote : note))
          : [nextNote, ...prevNotes];
        return { ...prev, notes: nextNotes };
      });
      closeNoteModal();
    } catch (err) {
      await dialog.alert(`保存失败：${err instanceof Error ? err.message : '未知错误'}`, '保存失败');
    } finally {
      setNoteSaving(false);
    }
  };

  const deleteProjectNote = async (note: Record<string, string>) => {
    if (!selectedId || deletingNoteIds.includes(note.id)) return;
    if (!await dialog.confirm({
      title: '删除笔记',
      message: '确定删除这条笔记？',
      confirmText: '删除',
      danger: true,
    })) return;
    const id = note.id;
    const shouldClearEditor = editingNoteId === id;
    setDeletingNoteIds((ids) => [...ids, id]);
    setExpandedNoteIds((ids) => ids.filter((item) => item !== id));
    if (shouldClearEditor) closeNoteModal();
    setDetail((prev) => {
      if (!prev) return prev;
      const prevNotes = ((prev.notes as Array<Record<string, string>>) || []);
      return { ...prev, notes: prevNotes.filter((item) => item.id !== id) };
    });
    try {
      await api().projectNotes.delete(id);
    } catch (err) {
      await dialog.alert(`删除失败：${err instanceof Error ? err.message : '未知错误'}`, '删除失败');
      await reloadDetail(selectedId, { keepModule: true });
    } finally {
      setDeletingNoteIds((ids) => ids.filter((item) => item !== id));
    }
  };

  const deleteActiveColumn = async () => {
    if (!deleteColId || !activeModuleId) return;
    const col = columns.find((c) => c.id === deleteColId);
    if (!col) return;
    if (!await dialog.confirm({
      title: '删除列',
      message: `确定删除列「${col.name}」？该列在所有行中的数据将一并清除。`,
      confirmText: '删除',
      danger: true,
    })) return;
    await api().modules.deleteColumn(deleteColId);
    setDeleteColId('');
    setRowDraft((draft) => {
      const next = { ...draft };
      delete next[col.col_key];
      delete next[col.name];
      return next;
    });
    setModuleData((prev) => {
      if (!prev) return prev;
      const prevColumns = ((prev.columns as Array<{ id: string; name: string; col_key: string; col_type?: string }>) || []);
      const prevRows = ((prev.rows as Array<{ id: string; data_json: string }>) || []);
      return {
        ...prev,
        columns: prevColumns.filter((item) => item.id !== deleteColId),
        rows: prevRows.map((row) => {
          const data = safeParse(row.data_json);
          delete data[col.col_key];
          delete data[col.name];
          return { ...row, data_json: JSON.stringify(data) };
        }),
      };
    });
  };

  const addActiveModule = async () => {
    if (!selectedId || !newModuleName.trim()) return;
    const name = newModuleName.trim();
    const created = await api().modules.create(selectedId, name);
    setNewModuleName('');
    const module = {
      id: created.id,
      project_id: selectedId,
      name,
      module_type: 'ledger',
      sort_order: String(Date.now()),
      created_at: new Date().toISOString(),
    };
    setDetail((prev) => {
      if (!prev) return prev;
      const prevModules = ((prev.modules as Array<Record<string, string>>) || []);
      return { ...prev, modules: [...prevModules, module] };
    });
    skipNextModuleReload.current = true;
    setActiveModuleId(created.id);
    setModuleData({ module, columns: [], rows: [] });
  };

  const addActiveColumn = async () => {
    if (!activeModuleId || !newColName.trim()) return;
    const name = newColName.trim();
    const created = await api().modules.addColumn(activeModuleId, name, newColType);
    setNewColName('');
    setModuleData((prev) => {
      if (!prev) return prev;
      const prevColumns = ((prev.columns as Array<{ id: string; name: string; col_key: string; col_type?: string }>) || []);
      return {
        ...prev,
        columns: [
          ...prevColumns,
          {
            id: created.id,
            name,
            col_key: created.col_key,
            col_type: newColType,
            sort_order: String(prevColumns.length),
          },
        ],
      };
    });
  };

  const openLedgerAddModal = () => {
    setRowDraft({});
    setLedgerAddModalOpen(true);
  };

  const addLedgerRow = async () => {
    if (!activeModuleId || !selectedId) return;
    const payload = { ...rowDraft };
    const created = await api().modules.saveRow(activeModuleId, payload);
    const ts = new Date().toISOString();
    setRowDraft({});
    setLedgerAddModalOpen(false);
    setModuleData((prev) => {
      if (!prev) return prev;
      const prevRows = ((prev.rows as Array<{ id: string; data_json: string }>) || []);
      return {
        ...prev,
        rows: [
          ...prevRows,
          {
            id: created.id,
            module_id: activeModuleId,
            data_json: JSON.stringify(payload),
            created_at: ts,
            updated_at: ts,
          },
        ],
      };
    });
    void reloadStats(selectedId);
  };

  const clearProjectFilters = () => {
    setProjectSearchName('');
    setProjectDateFrom('');
    setProjectDateTo('');
  };

  const createProject = async () => {
    const name = newProjectName.trim() || '未命名项目';
    const created = await api().projects.create(name);
    setNewProjectName('');
    const list = await reloadProjects();
    await selectProjectAfterListChange(list, created.id);
  };

  return (
    <div className="projects-page">
      {saveNotice ? (
        <div className="app-toast" role="status" aria-live="polite">
          {saveNotice}
        </div>
      ) : null}
      <aside className="card project-list-card">
        <div className="card-header project-list-header">
          <span>项目列表</span>
          <span className="project-list-count">
            {hasProjectFilters ? `${filteredProjects.length} / ${projects.length}` : projects.length}
          </span>
        </div>
        <div className="card-body project-list-body">
          <div className="project-list-search">
            <input
              className="input input-compact"
              placeholder="搜索项目名称"
              value={projectSearchName}
              onChange={(e) => setProjectSearchName(e.target.value)}
            />
            <div className="project-list-date-filter">
              <label className="project-list-date-label">
                <span>录入自</span>
                <DatePicker className="date-field-compact" placement="bottom" value={projectDateFrom} onChange={setProjectDateFrom} placeholder="不限" />
              </label>
              <label className="project-list-date-label">
                <span>录入至</span>
                <DatePicker className="date-field-compact" placement="bottom" value={projectDateTo} onChange={setProjectDateTo} placeholder="不限" />
              </label>
            </div>
            {hasProjectFilters && (
              <button type="button" className="btn btn-sm project-list-reset" onClick={clearProjectFilters}>
                重置筛选
              </button>
            )}
          </div>

          <div className="project-list-create">
            <input
              className="input input-compact"
              placeholder="新项目名称"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
            />
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void createProject()}>
              新建
            </button>
          </div>

          <div className="project-list-scroll">
            {projects.length === 0 && <div className="empty">暂无项目，请在上方新建。</div>}
            {projects.length > 0 && filteredProjects.length === 0 && (
              <div className="empty">没有符合筛选条件的项目。</div>
            )}
            {filteredProjects.map((p) => (
              <button
                key={p.id}
                type="button"
                className={[
                  'project-list-item',
                  selectedId === p.id ? 'active' : '',
                  detailLoading && selectedId === p.id ? 'is-loading' : '',
                ].filter(Boolean).join(' ')}
                onClick={() => setSelectedId(p.id)}
              >
                <span className="project-list-item-name">{p.name}</span>
                <span className="project-list-item-meta">录入 {formatDate(p.created_at)}</span>
              </button>
            ))}
          </div>
        </div>
      </aside>

      {selectedId ? (
        <main className={`projects-page-main ${detailLoading ? 'is-loading' : ''}`}>
          <div className="card projects-section-card project-info-summary-card">
            <div className="card-header project-info-summary-header">
              <span>项目信息</span>
              <button type="button" className="btn btn-sm btn-primary" onClick={openProjectInfoModal}>
                编辑
              </button>
            </div>
            <div className="card-body project-info-summary-body">
              {selectedProject?.created_at && (
                <p className="project-info-meta">录入时间：{formatDateTime(selectedProject.created_at)}</p>
              )}
              <div className="project-info-summary-grid">
                <ProjectInfoSummaryItem label="项目名称" value={projectDraft.name} full emphasize />
                <ProjectInfoSummaryItem
                  label="开工时间"
                  value={projectDraft.start_date ? formatDate(projectDraft.start_date) : ''}
                />
                <ProjectInfoSummaryItem label="地点" value={projectDraft.location} />
                {projectDraft.description.trim() ? (
                  <ProjectInfoSummaryItem label="项目简介" value={projectDraft.description} full autoScroll />
                ) : null}
                <ProjectInfoSummaryItem label="建设方" value={projectDraft.owner_name} />
                <ProjectInfoSummaryItem label="总包方" value={projectDraft.general_contractor} />
                <ProjectInfoSummaryItem label="设计方" value={projectDraft.design_party} />
                <ProjectInfoSummaryItem label="监理方" value={projectDraft.supervision_party} />
                <ProjectInfoSummaryItem label="施工方" value={projectDraft.construction_party} full />
              </div>
            </div>
          </div>

          {projectInfoModalOpen && (
            <ProjectInfoModal
              createdAt={selectedProject?.created_at}
              draft={projectDraft}
              onPatch={patchProjectDraft}
              onClose={closeProjectInfoModal}
              onSave={() => void saveProjectInfoFromModal()}
              onDelete={() => void deleteProject()}
            />
          )}
          <div className="grid-2 projects-stats-grid">
            <div className="card projects-section-card">
              <div className="card-header">试验台账统计 · {projectDisplayName}</div>
              <div className="card-body stat-grid">
                <Stat label="总计" value={experiment?.total ?? 0} />
                <Stat label="已出报告" value={experiment?.reported ?? 0} />
                <Stat label="委托" value={experiment?.entrusted ?? 0} />
              </div>
            </div>
            <div className="card projects-section-card">
              <div className="card-header">隐患台账统计 · {projectDisplayName}</div>
              <div className="card-body stat-grid">
                <Stat label="总计" value={problem?.total ?? 0} />
                {(problem?.byType || []).map((c) => <Stat key={c.name} label={c.name} value={c.count} />)}
              </div>
            </div>
          </div>

          <div className="card projects-section-card">
            <div className="card-header project-notes-header">
              <span>工作笔记 / 日记</span>
              <button type="button" className="btn btn-primary btn-sm" onClick={openNewNoteModal}>
                + 新建
              </button>
            </div>
            <div className="card-body project-notes-card-body">
              <div className={`note-list ${notes.length > 5 ? 'note-list-scrollable' : ''}`}>
                {notes.length === 0 ? (
                  <div className="empty">暂无项目笔记或工作日记，点击「+ 新建」在独立窗口中编辑。</div>
                ) : (
                  notes.map((note) => {
                    const expanded = expandedNoteIds.includes(note.id);
                    const summary = projectNoteListSummary(note);
                    return (
                      <div key={note.id} className={`list-item note-row-accordion ${expanded ? 'is-expanded' : ''}`}>
                        <div className="note-row-head">
                          <button
                            type="button"
                            className="note-expand-toggle"
                            aria-expanded={expanded}
                            aria-label={expanded ? '收拢' : '展开'}
                            onClick={() => toggleNoteExpanded(note.id)}
                          >
                            {expanded ? '−' : '+'}
                          </button>
                          <button
                            type="button"
                            className="note-row-summary"
                            onClick={() => toggleNoteExpanded(note.id)}
                          >
                            <span className="note-type-tag">{note.note_type === 'diary' ? '工作日记' : '项目笔记'}</span>
                            <span className="note-summary-text" title={summary}>
                              {summary}
                            </span>
                            <span className="note-summary-date">{projectNoteListDate(note)}</span>
                          </button>
                          <div className="note-row-actions">
                            <button type="button" className="btn btn-sm" disabled={deletingNoteIds.includes(note.id)} onClick={() => startEditNote(note)}>编辑</button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              disabled={deletingNoteIds.includes(note.id)}
                              onClick={() => void deleteProjectNote(note)}
                            >
                              {deletingNoteIds.includes(note.id) ? '删除中...' : '删除'}
                            </button>
                          </div>
                        </div>
                        {expanded && (
                          <div className="note-row-detail">
                            {note.title ? <div className="note-row-detail-meta">{note.title}</div> : null}
                            {note.content_html ? (
                              <div className="note-row-detail-body preview-box-body" dangerouslySetInnerHTML={{ __html: note.content_html }} />
                            ) : (
                              <div className="empty note-row-detail-empty">暂无正文</div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {noteModalOpen && (
            <ProjectNoteModal
              title={editingNoteId ? '编辑工作笔记 / 日记' : '新建工作笔记 / 日记'}
              noteType={noteType}
              autoHeader={noteAutoHeader}
              headerLoading={noteHeaderLoading}
              noteHtml={noteHtml}
              saving={noteSaving}
              onNoteTypeChange={setNoteType}
              onNoteHtmlChange={setNoteHtml}
              onClose={closeNoteModal}
              onSave={() => void saveProjectNote()}
              dialog={dialog}
            />
          )}

          <div className="card projects-section-card">
            <div className="card-header ledger-card-header">
              <div className="ledger-card-title">
                <span>台账数据</span>
                <span className="ledger-project-badge">{projectDisplayName}</span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="input" style={{ width: 140 }} placeholder="新模块名" value={newModuleName} onChange={(e) => setNewModuleName(e.target.value)} />
                <button type="button" className="btn" onClick={() => void addActiveModule()}>添加模块</button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={!activeModuleId}
                  onClick={deleteActiveModule}
                >
                  删除模块
                </button>
              </div>
            </div>
            <div className="card-body">
              <p className="ledger-project-hint">试验台账与隐患台账为本项目专属数据；切换左侧项目后将显示对应项目的台账内容。</p>
              <div className="tabs">
                {ledgerModules.map((m) => (
                  <button key={m.id} type="button" className={`tab ${activeModuleId === m.id ? 'active' : ''}`} onClick={() => setActiveModuleId(m.id)}>{m.name}</button>
                ))}
              </div>

              {activeModuleId && (
                <>
                  <div className="ledger-toolbar">
                    <div className="ledger-toolbar-col-actions">
                      <input className="input ledger-col-input" placeholder="新列名" value={newColName} onChange={(e) => setNewColName(e.target.value)} />
                      <select
                        className="select ledger-col-type-select"
                        value={newColType}
                        onChange={(e) => setNewColType(e.target.value as LedgerColType)}
                        title="列格式"
                      >
                        {LEDGER_COL_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                      <button type="button" className="btn" onClick={() => void addActiveColumn()}>添加列</button>
                      <select
                        className="select ledger-col-select"
                        value={deleteColId}
                        onChange={(e) => setDeleteColId(e.target.value)}
                        title="选择要删除的列"
                      >
                        <option value="">删列</option>
                        {columns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}（{ledgerColTypeLabel(c.col_type)}）
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={!deleteColId}
                        onClick={deleteActiveColumn}
                      >
                        删除列
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn ledger-toolbar-add-filter"
                      disabled={columns.length === 0}
                      onClick={addLedgerColumnFilter}
                    >
                      + 添加筛选
                    </button>
                    <button type="button" className="btn btn-primary ledger-toolbar-add-row" onClick={openLedgerAddModal}>+ 添加行</button>
                  </div>

                  <div className="ledger-filter-panel">
                    <div className="ledger-filter-toolbar">
                      <div className="ledger-search-field">
                        <input
                          className="input ledger-search-input"
                          placeholder="搜索台账数据（各列关键词）"
                          value={ledgerSearchDraft}
                          onChange={(e) => setLedgerSearchDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') applyLedgerSearch();
                          }}
                        />
                        <button type="button" className="btn btn-primary ledger-search-btn" onClick={applyLedgerSearch}>
                          搜索
                        </button>
                      </div>
                      <div className="ledger-column-filters">
                        {ledgerColumnFilters.map((filter) => {
                          const col = columns.find((c) => c.id === filter.columnId);
                          return (
                            <div key={filter.id} className="ledger-filter-chip">
                              <select
                                className="select ledger-filter-select"
                                value={filter.columnId}
                                onChange={(e) => patchLedgerColumnFilter(filter.id, { columnId: e.target.value, value: '' })}
                              >
                                {columns.map((c) => (
                                  <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                              </select>
                              {col?.col_type === 'date' ? (
                                <DatePicker
                                  className="ledger-filter-date"
                                  value={filter.value}
                                  onChange={(value) => patchLedgerColumnFilter(filter.id, { value })}
                                  placeholder="选择日期"
                                />
                              ) : (
                                <input
                                  className="input ledger-filter-value"
                                  placeholder="筛选值"
                                  value={filter.value}
                                  onChange={(e) => patchLedgerColumnFilter(filter.id, { value: e.target.value })}
                                />
                              )}
                              <button
                                type="button"
                                className="ledger-filter-chip-remove"
                                aria-label="移除筛选"
                                onClick={() => removeLedgerColumnFilter(filter.id)}
                              >
                                ×
                              </button>
                            </div>
                          );
                        })}
                      </div>
                      {hasLedgerFilters ? (
                        <button type="button" className="btn ledger-filter-reset" onClick={clearLedgerFilters}>重置</button>
                      ) : null}
                    </div>
                  </div>

                  <div className="ledger-table-toolbar">
                    <input
                      ref={excelInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleImportExcel(file);
                        e.target.value = '';
                      }}
                    />
                    <div className="ledger-table-actions">
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={selectedRowIds.length === 0 || batchDeleting}
                        onClick={() => void handleBatchDelete()}
                      >
                        {batchDeleting ? '删除中…' : `批量删除${selectedRowIds.length > 0 ? ` (${selectedRowIds.length})` : ''}`}
                      </button>
                      <button type="button" className="btn" disabled={importing} onClick={() => excelInputRef.current?.click()}>
                        {importing ? '导入中…' : '导入 Excel'}
                      </button>
                      <button type="button" className="btn" disabled={rows.length === 0} onClick={() => void handleExportExcel()}>
                        导出 Excel
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={columns.length === 0}
                        onClick={() => setLedgerStatsOpen(true)}
                      >
                        数据统计
                      </button>
                    </div>
                  </div>

                  {ledgerStatsOpen && activeModuleId ? (
                    <LedgerStatsModal
                      open={ledgerStatsOpen}
                      onClose={() => setLedgerStatsOpen(false)}
                      moduleId={activeModuleId}
                      moduleName={activeModuleName}
                      projectName={projectDisplayName}
                      columns={columns}
                      sourceRows={filteredRows}
                      totalRows={rows.length}
                      hasActiveFilters={hasLedgerFilters}
                    />
                  ) : null}

                  <LedgerEditableTable
                    moduleId={activeModuleId}
                    columns={columns}
                    rows={filteredRows}
                    emptyMessage={
                      moduleRowsLoading
                        ? '台账数据加载中…'
                        : rows.length === 0
                          ? '暂无数据，请点击「+ 添加行」录入。'
                          : hasLedgerFilters
                            ? '没有符合当前筛选条件的台账数据'
                            : '暂无数据，请点击「+ 添加行」录入。'
                    }
                    selectedIds={selectedRowIds}
                    onSelectedChange={setSelectedRowIds}
                    parseRow={safeParse}
                    onSaveRow={saveInlineRow}
                    onDeleteRow={handleDeleteRow}
                    confirmDelete={(message) => dialog.confirm({ title: '删除台账行', message, confirmText: '删除', danger: true })}
                    showIndexColumn={!columns.some((c) => c.name.trim() === '序号')}
                    highlightRowId={highlightRowId}
                    loadingRows={moduleRowsLoading && rows.length === 0}
                  />
                </>
              )}

              {ledgerAddModalOpen && activeModuleId ? (
                <LedgerAddRowModal
                  moduleName={activeModuleName}
                  columns={columns}
                  draft={rowDraft}
                  onDraftChange={setRowDraft}
                  onSubmit={() => void addLedgerRow()}
                  onClose={() => setLedgerAddModalOpen(false)}
                />
              ) : null}
            </div>
          </div>
        </main>
      ) : (
        <main className="projects-page-main projects-page-empty">
          <div className="card projects-empty-card">
            <div className="card-body projects-empty-body">
              {projectsLoadError ? (
                <>
                  <h2 className="projects-empty-title">项目数据加载失败</h2>
                  <p className="projects-empty-hint">{projectsLoadError}</p>
                  <button type="button" className="btn btn-primary" onClick={() => void reloadProjects()}>
                    重试
                  </button>
                </>
              ) : projects.length === 0 ? (
                <>
                  <h2 className="projects-empty-title">还没有项目</h2>
                  <p className="projects-empty-hint">
                    请在左侧输入项目名称并点击「新建」，创建后即可在此查看台账、笔记与统计。
                  </p>
                  <p className="projects-empty-note">
                    桌面版数据保存在程序同级的 <code>data</code> 目录，与网页版 localStorage 不互通。
                  </p>
                </>
              ) : hasProjectFilters ? (
                <>
                  <h2 className="projects-empty-title">没有符合筛选条件的项目</h2>
                  <p className="projects-empty-hint">请调整左侧筛选条件，或点击「重置筛选」。</p>
                </>
              ) : (
                <>
                  <h2 className="projects-empty-title">请选择一个项目</h2>
                  <p className="projects-empty-hint">在左侧项目列表中点击项目，即可查看详情与台账。</p>
                </>
              )}
            </div>
          </div>
        </main>
      )}
    </div>
  );
}

type LedgerColType = 'text' | 'date';

type LedgerColumnFilter = {
  id: string;
  columnId: string;
  value: string;
};

const LEDGER_COL_TYPE_OPTIONS: Array<{ value: LedgerColType; label: string }> = [
  { value: 'text', label: '文本' },
  { value: 'date', label: '日期' },
];

function ledgerColTypeLabel(colType?: string) {
  return colType === 'date' ? '日期' : '文本';
}

type ProjectInfoDraft = {
  name: string;
  start_date: string;
  location: string;
  description: string;
  owner_name: string;
  general_contractor: string;
  design_party: string;
  supervision_party: string;
  construction_party: string;
};

function emptyProjectInfoDraft(): ProjectInfoDraft {
  return {
    name: '',
    start_date: '',
    location: '',
    description: '',
    owner_name: '',
    general_contractor: '',
    design_party: '',
    supervision_party: '',
    construction_party: '',
  };
}

function projectNoteListDate(note: Record<string, string>) {
  const raw = note.created_at || note.updated_at || '';
  return raw ? formatDate(raw) : '—';
}

function projectNoteListSummary(note: Record<string, string>) {
  const body = stripHtml(note.content_html || '');
  if (body) return body.length > 72 ? `${body.slice(0, 72)}…` : body;
  const title = (note.title || '').trim();
  if (title) return title.length > 72 ? `${title.slice(0, 72)}…` : title;
  return '（无内容）';
}

function projectToInfoDraft(project?: Record<string, string>): ProjectInfoDraft {
  return {
    name: project?.name || '',
    start_date: project?.start_date || '',
    location: project?.location || '',
    description: project?.description || '',
    owner_name: project?.owner_name || '',
    general_contractor: project?.general_contractor || '',
    design_party: project?.design_party || '',
    supervision_party: project?.supervision_party || '',
    construction_party: project?.construction_party || '',
  };
}

function isProblemLedgerModule(name: string) {
  return name === '隐患台账' || name === '问题台账';
}

function matchesLedgerKeyword(
  data: Record<string, string>,
  columns: Array<{ name: string; col_key: string }>,
  keyword: string,
) {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return true;
  return columns.some((c) => String(data[c.col_key] ?? data[c.name] ?? '').toLowerCase().includes(kw));
}

function matchesLedgerColumnFilters(
  data: Record<string, string>,
  columns: Array<{ id: string; name: string; col_key: string }>,
  filters: LedgerColumnFilter[],
) {
  return filters.every((filter) => {
    const col = columns.find((c) => c.id === filter.columnId);
    if (!col) return true;
    const cell = String(data[col.col_key] ?? data[col.name] ?? '');
    const value = filter.value.trim();
    if (!value) return true;
    return cell.toLowerCase().includes(value.toLowerCase());
  });
}

function newLedgerFilterId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `ledger-filter-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function matchesProjectSearch(
  project: Record<string, string>,
  nameKeyword: string,
  dateFrom: string,
  dateTo: string,
) {
  const kw = nameKeyword.trim().toLowerCase();
  if (kw && !String(project.name || '').toLowerCase().includes(kw)) return false;

  const created = String(project.created_at || '').slice(0, 10);
  if (created) {
    if (dateFrom && created < dateFrom) return false;
    if (dateTo && created > dateTo) return false;
  } else if (dateFrom || dateTo) {
    return false;
  }

  return true;
}

function safeParse(json: string) {
  try {
    return JSON.parse(json || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="stat-card">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
    </div>
  );
}

function projectInfoDisplayValue(value: string) {
  const trimmed = value.trim();
  return trimmed || '—';
}

function ProjectInfoSummaryItem({
  label,
  value,
  full,
  emphasize,
  clamp,
  autoScroll,
}: {
  label: string;
  value: string;
  full?: boolean;
  emphasize?: boolean;
  clamp?: boolean;
  autoScroll?: boolean;
}) {
  return (
    <div
      className={[
        'project-info-summary-item',
        full ? 'project-info-summary-item-full' : '',
        emphasize ? 'project-info-summary-item-emphasis' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="project-info-summary-label">{label}</div>
      {autoScroll ? (
        <ProjectInfoAutoScrollText value={value} />
      ) : (
        <div
          className={[
            'project-info-summary-value',
            clamp ? 'project-info-summary-value-clamp' : '',
            !value.trim() ? 'project-info-summary-value-empty' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {projectInfoDisplayValue(value)}
        </div>
      )}
    </div>
  );
}

function ProjectInfoModal({
  createdAt,
  draft,
  onPatch,
  onClose,
  onSave,
  onDelete,
}: {
  createdAt?: string;
  draft: ProjectInfoDraft;
  onPatch: (patch: Partial<ProjectInfoDraft>) => void;
  onClose: () => void;
  onSave: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="modal-overlay project-info-modal-overlay">
      <div
        className="modal-card modal-card-wide project-info-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-info-modal-title"
      >
        <div className="modal-header modal-header-with-close">
          <span id="project-info-modal-title">编辑项目信息</span>
          <button type="button" className="modal-close-btn" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body project-info-body">
          {createdAt && <p className="project-info-meta">录入时间：{formatDateTime(createdAt)}</p>}
          <div className="project-info-form">
            <label className="project-info-field project-info-field-full">
              <span>项目名称</span>
              <input className="input" value={draft.name} onChange={(e) => onPatch({ name: e.target.value })} />
            </label>
            <label className="project-info-field">
              <span>开工时间</span>
              <DatePicker
                className="project-info-date"
                placement="bottom"
                value={draft.start_date}
                onChange={(v) => onPatch({ start_date: v })}
                placeholder="选择日期"
              />
            </label>
            <label className="project-info-field">
              <span>地点</span>
              <input
                className="input"
                value={draft.location}
                onChange={(e) => onPatch({ location: e.target.value })}
                placeholder="项目地点"
              />
            </label>
            <label className="project-info-field project-info-field-full">
              <span>项目简介</span>
              <textarea
                className="input project-info-textarea"
                rows={3}
                value={draft.description}
                onChange={(e) => onPatch({ description: e.target.value })}
                placeholder="简要介绍项目背景、规模等"
              />
            </label>
            <label className="project-info-field">
              <span>建设方名称</span>
              <input
                className="input"
                value={draft.owner_name}
                onChange={(e) => onPatch({ owner_name: e.target.value })}
              />
            </label>
            <label className="project-info-field">
              <span>总包方名称</span>
              <input
                className="input"
                value={draft.general_contractor}
                onChange={(e) => onPatch({ general_contractor: e.target.value })}
              />
            </label>
            <label className="project-info-field">
              <span>设计方名称</span>
              <input
                className="input"
                value={draft.design_party}
                onChange={(e) => onPatch({ design_party: e.target.value })}
              />
            </label>
            <label className="project-info-field">
              <span>监理方名称</span>
              <input
                className="input"
                value={draft.supervision_party}
                onChange={(e) => onPatch({ supervision_party: e.target.value })}
              />
            </label>
            <label className="project-info-field project-info-field-full">
              <span>施工方名称</span>
              <input
                className="input"
                value={draft.construction_party}
                onChange={(e) => onPatch({ construction_party: e.target.value })}
              />
            </label>
          </div>
        </div>
        <div className="modal-footer project-info-modal-footer">
          <button type="button" className="btn btn-danger" onClick={onDelete}>
            删除项目
          </button>
          <div className="project-info-modal-footer-actions">
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={onSave}>
              保存项目
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function LedgerAddRowModal({
  moduleName,
  columns,
  draft,
  onDraftChange,
  onSubmit,
  onClose,
}: {
  moduleName: string;
  columns: Array<{ id: string; name: string; col_key: string; col_type?: string }>;
  draft: Record<string, string>;
  onDraftChange: (draft: Record<string, string>) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  return (
    <div className="modal-overlay project-note-modal-overlay" onClick={onClose}>
      <div
        className="modal-card modal-card-wide modal-card-ledger-add"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ledger-add-modal-title"
      >
        <div className="modal-header modal-header-with-close">
          <span id="ledger-add-modal-title">添加台账行 · {moduleName}</span>
          <button type="button" className="modal-close-btn" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">
          {columns.length === 0 ? (
            <p className="empty-hint">当前模块还没有列，请先在主界面添加列后再录入。</p>
          ) : (
            <div className="ledger-form-grid">
              {columns.map((c) => (
                <label key={c.id} className="ledger-form-field">
                  <span title={c.name}>{c.name}</span>
                  {c.col_type === 'date' ? (
                    <DatePicker
                      className="ledger-date-field"
                      placement="bottom"
                      value={draft[c.col_key] || ''}
                      onChange={(v) => onDraftChange({ ...draft, [c.col_key]: v })}
                    />
                  ) : (
                    <input
                      className="input input-compact"
                      value={draft[c.col_key] || ''}
                      onChange={(e) => onDraftChange({ ...draft, [c.col_key]: e.target.value })}
                    />
                  )}
                </label>
              ))}
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={onSubmit} disabled={columns.length === 0}>
            添加行
          </button>
        </div>
      </div>
    </div>
  );
}

function ProjectNoteModal({
  title,
  noteType,
  autoHeader,
  headerLoading,
  noteHtml,
  saving,
  onNoteTypeChange,
  onNoteHtmlChange,
  onClose,
  onSave,
  dialog,
}: {
  title: string;
  noteType: 'note' | 'diary';
  autoHeader: string;
  headerLoading: boolean;
  noteHtml: string;
  saving: boolean;
  onNoteTypeChange: (type: 'note' | 'diary') => void;
  onNoteHtmlChange: (html: string) => void;
  onClose: () => void;
  onSave: () => void;
  dialog: RichEditorDialog;
}) {
  return (
    <div className="modal-overlay project-note-modal-overlay" onClick={onClose}>
      <div
        className="modal-card modal-card-wide modal-card-note-editor"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-note-modal-title"
      >
        <div className="modal-header modal-header-with-close">
          <span id="project-note-modal-title">{title}</span>
          <button type="button" className="modal-close-btn" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body project-note-modal-body">
          <div className="project-note-modal-fields">
            <label className="project-note-modal-field">
              <span>类型</span>
              <select
                className="select"
                value={noteType}
                onChange={(e) => onNoteTypeChange(e.target.value as 'note' | 'diary')}
              >
                <option value="note">项目笔记</option>
                <option value="diary">工作日记</option>
              </select>
            </label>
            <label className="project-note-modal-field project-note-modal-field-grow">
              <span>日期与天气</span>
              <input
                className="input project-note-auto-header-input"
                readOnly
                aria-live="polite"
                value={headerLoading ? '正在读取看板天气…' : autoHeader || '保存时将自动填入日期与天气'}
              />
            </label>
          </div>
          <DeferredRichEditor
            content={noteHtml}
            onChange={onNoteHtmlChange}
            placeholder="支持富文本、图片…"
            minHeight={360}
            enableFullscreen
            dialog={dialog}
          />
        </div>
        <div className="modal-footer project-note-modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={onSave} disabled={saving || headerLoading}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}
