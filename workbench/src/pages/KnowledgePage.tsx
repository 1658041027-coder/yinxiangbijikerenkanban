import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, ExternalLink, FilePlus2, FileText, Folder, FolderPlus, Lock, Pencil, ScanLine, Search, StickyNote, Trash2, Upload } from 'lucide-react';
import { api, isDesktopRuntime } from '@/lib/api';
import { EBOOK_PREVIEW_STUB, sniffImportEbookExt } from '@/lib/ebookPreview';
import {
  deleteEbookPreviewCacheForItem,
  warmEbookPreviewCache,
} from '@/lib/ebookPreviewCache';
import { warmEbookSearchIndex } from '@/lib/ebookSearchIndex';
import {
  KNOWLEDGE_BLOB_SIZE_THRESHOLD,
  KNOWLEDGE_BLOB_URL_PREFIX,
  putKnowledgeBlob,
} from '@/lib/knowledgeBlobStore';
import {
  buildFilePreviewFromFile,
  canEditItemContent,
  canOpenKnowledgeFileExternally,
  canUseExcelSpreadsheet,
  ensurePreviewHtml,
  getFileExt,
  isEbookExt,
  isEbookPreviewStubHtml,
  isKnowledgeFileItem,
  isLikelyEbookKnowledgeItem,
  isMobiFamilyExt,
  normalizeKnowledgeExt,
  resolveEbookPreviewRoute,
  shouldResolveEbookPreviewRoute,
  shouldUseEpubNativeViewer,
  shouldUseMobiFaithfulPreview,
  loadEbookFileForItem,
  isExcelFile,
  isPdfKnowledgeItem,
  isWordKnowledgeItem,
  resolveKnowledgePreviewMode,
  toKnowledgeFileUrl,
  usesHtmlPreview,
} from '@/lib/knowledgeFilePreview';
import { KnowledgeEpubViewer } from '@/components/KnowledgeEpubViewer';
import { fortuneSheetsToDataUrl } from '@/lib/excelFortune';
import { TableMarqueeCell } from '@/components/TableMarqueeCell';
import type { Sheet } from '@fortune-sheet/core';
import { EditorExcelPreview } from '@/components/EditorExcelPreview';
import { KnowledgeExcelViewer } from '@/components/KnowledgeExcelViewer';
import { KnowledgeFaithfulHtmlPreview } from '@/components/KnowledgeFaithfulHtmlPreview';
import { KnowledgeOfficePdfViewer } from '@/components/KnowledgeOfficePdfViewer';
import { KnowledgePdfViewerLazy } from '@/components/KnowledgePdfViewerLazy';
import { KnowledgeWordViewer } from '@/components/KnowledgeWordViewer';
import { shouldUseWebStyleEbookPreviewOnDesktop } from '@/lib/ebookDesktopPreview';
import { invalidateKnowledgePdfCache } from '@/lib/knowledgePdfLoad';
import { warmKnowledgePdfPreview, warmKnowledgePdfPreviewAsync } from '@/lib/knowledgePdfWarm';
import { warmPdfWorker, sniffPdfFromFile } from '@/lib/pdfJs';
import { shouldShowOfficeWebLimitHint, shouldUseOfficePdfPreview } from '@/lib/officePdfPreview';
import { KnowledgeOfficeWebLimitPreview } from '@/components/KnowledgeOfficeWebLimitPreview';
import { PreviewErrorBoundary } from '@/components/PreviewErrorBoundary';
import { DeferredRichEditor } from '@/components/DeferredRichEditor';
import { useDialog } from '@/components/AppDialog';
import { VisibleHeavy } from '@/contexts/PageVisibilityContext';
import { useDataRevision } from '@/lib/dataRefresh';
import type { KnowledgeFocus } from '@/lib/knowledgeNav';
import { highlightQueryInElement } from '@/lib/searchJumpHighlight';
import { searchJumpActionLabel } from '@/lib/searchJump';
import { normalizeSearchHit, type SearchHit } from '@/lib/searchIndex';
import { resolveKnowledgeSearchHit, searchDocTypeLabel } from '@/lib/searchNav';

type PreviewJump = {
  highlightQuery?: string;
  pdfPage?: number;
  chapterIndex?: number;
  sheetName?: string;
  cellRef?: string;
  rowIndex?: number;
  colIndex?: number;
};

type FolderRow = Record<string, string>;
type ItemRow = Record<string, string>;
type DesktopFile = File & { path?: string };

function desktopFilePaths(files: File[]) {
  return files
    .map((file) => (file as DesktopFile).path?.trim())
    .filter((path): path is string => Boolean(path));
}

function warmImportedEbookSideEffects(item: ItemRow, file?: File) {
  const ext = normalizeKnowledgeExt(item);
  const filePath = (item.file_path || '').trim();
  if (!filePath) return;
  if (isPdfKnowledgeItem(item)) {
    warmKnowledgePdfPreview(item, file);
    return;
  }
  if (isMobiFamilyExt(ext)) {
    warmEbookPreviewCache(item);
    warmEbookSearchIndex(item);
    return;
  }
  if (isEbookExt(ext)) {
    warmEbookSearchIndex(item);
  }
}

export function KnowledgePage({
  focus,
  onFocusHandled,
}: {
  focus?: KnowledgeFocus | null;
  onFocusHandled?: () => void;
}) {
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [allItemsRaw, setAllItemsRaw] = useState<ItemRow[]>([]);
  const [folderId, setFolderId] = useState<string>('');
  const [folderName, setFolderName] = useState('');
  const [knowledgeSearch, setKnowledgeSearch] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchQueried, setSearchQueried] = useState(false);
  const [searchTotal, setSearchTotal] = useState(0);
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [newFolderParentId, setNewFolderParentId] = useState('');
  const [title, setTitle] = useState('');
  const [html, setHtml] = useState('');
  const [preview, setPreview] = useState<ItemRow | null>(null);
  const [encryptPassword, setEncryptPassword] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [unlockSecret, setUnlockSecret] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [unlockedKeys, setUnlockedKeys] = useState<Record<string, string>>({});
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(() => new Set());
  const [folderContextMenu, setFolderContextMenu] = useState<{ folder: FolderRow; x: number; y: number } | null>(null);
  const [renameFolderTarget, setRenameFolderTarget] = useState<FolderRow | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameItemTarget, setRenameItemTarget] = useState<ItemRow | null>(null);
  const [renameItemDraft, setRenameItemDraft] = useState('');
  const [moveItemTarget, setMoveItemTarget] = useState<ItemRow | null>(null);
  const [moveTargetFolderId, setMoveTargetFolderId] = useState('');
  const [passwordFolderTarget, setPasswordFolderTarget] = useState<FolderRow | null>(null);
  const [disableEncryptSecret, setDisableEncryptSecret] = useState('');
  const [disableUseRecovery, setDisableUseRecovery] = useState(false);
  const [recoveryHintDraft, setRecoveryHintDraft] = useState('');
  const [editingItem, setEditingItem] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editHtml, setEditHtml] = useState('');
  const [itemContextMenu, setItemContextMenu] = useState<{ item: ItemRow; x: number; y: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);
  const excelSheetsRef = useRef<Sheet[] | null>(null);
  const [excelViewerKey, setExcelViewerKey] = useState(0);
  const [excelEditReady, setExcelEditReady] = useState(false);
  const [pdfNeedsOcr, setPdfNeedsOcr] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [previewJump, setPreviewJump] = useState<PreviewJump | null>(null);
  const [ocrHint, setOcrHint] = useState('');
  const desktopRuntime = isDesktopRuntime();
  const dialog = useDialog();
  const dataRevision = useDataRevision();

  useEffect(() => {
    if (!desktopRuntime || !preview || !isPdfKnowledgeItem(preview)) {
      setPdfNeedsOcr(false);
      return;
    }
    let alive = true;
    void api().knowledge.pdfNeedsOcr?.(preview.id).then((r) => {
      if (alive) setPdfNeedsOcr(!!r?.needsOcr);
    });
    return () => { alive = false; };
  }, [preview?.id, desktopRuntime]);

  const loadFolderItems = async (targetFolderId = folderId) => {
    const all = await api().knowledge.items();
    setAllItemsRaw([...all]);
    const it = targetFolderId ? all.filter((row) => row.folder_id === targetFolderId) : all;
    setItems([...it]);
    return it;
  };

  const reload = async () => {
    const [f, all] = await Promise.all([
      api().knowledge.folders(),
      api().knowledge.items(),
    ]);
    setFolders([...f]);
    setAllItemsRaw([...all]);
    const current = folderId ? all.filter((row) => row.folder_id === folderId) : [];
    setItems([...current]);
    return { folders: f, items: all };
  };

  const openItemPreview = async (
    item: ItemRow,
    folderList: FolderRow[] = folders,
    options?: { jump?: PreviewJump | null; pdfFile?: File; awaitPdfWarm?: boolean },
  ): Promise<ItemRow | null> => {
    const itemFolder = folderList.find((f) => f.id === item.folder_id);
    const encrypted = itemFolder && String(itemFolder.is_encrypted || '0') === '1';
    const key = item.folder_id ? unlockedKeys[item.folder_id] : '';
    if (encrypted && !key) {
      await dialog.alert('请先解锁该目录');
      return null;
    }
    let viewItem = item;
    if (encrypted && key) {
      viewItem = await decryptItemForView(item, key);
    }
    if (isPdfKnowledgeItem(viewItem) && (viewItem.file_path || '').trim()) {
      const pdfFile = options?.pdfFile;
      if (options?.awaitPdfWarm) {
        await warmKnowledgePdfPreviewAsync(viewItem, pdfFile);
      } else {
        warmKnowledgePdfPreview(viewItem, pdfFile);
      }
    }
    viewItem = await repairKnowledgeEbookItem(viewItem);
    setPreview(viewItem);
    setPreviewJump(options?.jump ?? null);
    setEditingItem(false);
    setEditTitle('');
    setEditHtml('');
    excelSheetsRef.current = null;
    setExcelViewerKey((key) => key + 1);
    return viewItem;
  };

  const focusImportedItem = async (
    item: ItemRow,
    folderList: FolderRow[] = folders,
    pdfFiles?: Map<string, File>,
  ) => {
    const fid = String(item.folder_id || '');
    if (fid) {
      setFolderId(fid);
      setExpandedFolderIds((prev) => {
        const next = new Set(prev);
        next.add(fid);
        for (const ancestorId of collectAncestorFolderIds(folderList, fid)) next.add(ancestorId);
        return next;
      });
    }
    setKnowledgeSearch('');
    setSearchHits([]);
    setSearchQueried(false);
    setSearchTotal(0);
    const pdfFile = pdfFiles?.get(item.id);
    const view = await openItemPreview(item, folderList, {
      pdfFile,
      awaitPdfWarm: false,
    });
    if (!view) return null;
    if (!isPdfKnowledgeItem(view)) {
      warmImportedEbookSideEffects(view, pdfFile);
    }
    return view;
  };

  const finishImportPreview = async (
    importedItems: ItemRow[],
    fallback: ItemRow | undefined,
    pdfFiles?: Map<string, File>,
    folderList: FolderRow[] = folders,
  ) => {
    const firstPdf = importedItems.find((it) => isPdfKnowledgeItem(it) && (it.file_path || '').trim());
    const first = firstPdf || importedItems[0] || fallback;
    if (!first) return;
    await focusImportedItem(first, folderList, pdfFiles);
  };

  useEffect(() => { reload(); }, [folderId]);

  useEffect(() => {
    if (!preview?.id) return undefined;
    const timer = window.setTimeout(() => {
      document.querySelector(`[data-knowledge-item-id="${preview.id}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [preview?.id]);

  useEffect(() => {
    void warmPdfWorker();
  }, []);

  useEffect(() => {
    if (!editingItem || !preview || !canUseExcelSpreadsheet(preview)) {
      setExcelEditReady(false);
      return undefined;
    }
    setExcelEditReady(false);
    let frame1 = 0;
    let frame2 = 0;
    frame1 = requestAnimationFrame(() => {
      frame2 = requestAnimationFrame(() => setExcelEditReady(true));
    });
    return () => {
      cancelAnimationFrame(frame1);
      cancelAnimationFrame(frame2);
      setExcelEditReady(false);
    };
  }, [editingItem, preview?.id]);

  useEffect(() => {
    if (!focus?.itemId) return;
    let alive = true;
    const apply = async () => {
      const [f, all] = await Promise.all([api().knowledge.folders(), api().knowledge.items()]);
      if (!alive) return;
      setFolders([...f]);
      setAllItemsRaw([...all]);
      const item = all.find((row) => row.id === focus.itemId);
      if (!item) {
        onFocusHandled?.();
        return;
      }
      const fid = String(item.folder_id || '');
      if (fid) setFolderId(fid);
      setItems(fid ? all.filter((row) => row.folder_id === fid) : [...all]);
      const jump: PreviewJump = {
        highlightQuery: focus.highlightQuery,
        pdfPage: focus.pdfPage ?? focus.page_number,
        chapterIndex: focus.chapter_index,
        sheetName: focus.sheet_name,
        cellRef: focus.cell_ref,
        rowIndex: focus.row_index,
        colIndex: focus.col_index,
      };
      for (const folder of f) {
        if (fid === folder.id || collectAncestorFolderIds(f, fid).includes(folder.id)) {
          setExpandedFolderIds((prev) => new Set([...prev, folder.id, fid].filter(Boolean)));
        }
      }
      await openItemPreview(item, f, { jump });
      onFocusHandled?.();
    };
    void apply();
    return () => { alive = false; };
  }, [
    focus?.itemId,
    focus?.pdfPage,
    focus?.page_number,
    focus?.chapter_index,
    focus?.sheet_name,
    focus?.cell_ref,
    focus?.row_index,
    focus?.col_index,
    focus?.highlightQuery,
  ]);

  const folderTreeNodes = useMemo(() => buildFolderTree(folders), [folders]);
  const searchKw = knowledgeSearch.trim();
  const searchHitIds = useMemo(
    () => (searchKw && searchHits.length > 0 ? new Set(searchHits.map((h) => h.doc_id)) : undefined),
    [searchKw, searchHits],
  );
  const itemsByFolder = useMemo(() => {
    const map = new Map<string, ItemRow[]>();
    for (const it of allItemsRaw) {
      const fid = String(it.folder_id || '');
      const list = map.get(fid) || [];
      list.push(it);
      map.set(fid, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh-CN'));
    }
    return map;
  }, [allItemsRaw]);
  const selectedFolder = folders.find((folder) => folder.id === folderId);

  useEffect(() => {
    const q = searchKw;
    if (!q) {
      setSearchHits([]);
      setSearchTotal(0);
      setSearchLoading(false);
      setSearchQueried(false);
      return undefined;
    }
    let alive = true;
    setSearchLoading(true);
    const timer = window.setTimeout(() => {
      void api().search.queryKnowledge(q).then((r) => {
        if (!alive) return;
        const hits = (r.hits as Array<Record<string, unknown>>).map((raw) => {
          if ('snippet' in raw && 'highlightHtml' in raw) return raw as SearchHit;
          return normalizeSearchHit(raw, q);
        });
        setSearchHits(hits);
        setSearchTotal(r.total);
        setSearchQueried(true);
      }).finally(() => {
        if (alive) setSearchLoading(false);
      });
    }, 280);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [searchKw, dataRevision]);

  useEffect(() => {
    if (!searchHits.length) return;
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      for (const hit of searchHits) {
        const fid = hit.folder_id || '';
        if (!fid) continue;
        next.add(fid);
        for (const ancestorId of collectAncestorFolderIds(folders, fid)) next.add(ancestorId);
      }
      return next;
    });
  }, [searchHits, folders]);

  const openKnowledgeSearchHit = async (hit: SearchHit) => {
    const item = allItemsRaw.find((row) => row.id === hit.doc_id);
    if (!item) {
      await dialog.alert('未找到该条目，可能已被删除');
      return;
    }
    const focusHit = resolveKnowledgeSearchHit(hit, searchKw);
    const fid = String(item.folder_id || '');
    if (fid) setFolderId(fid);
    setKnowledgeSearch('');
    setSearchHits([]);
    setSearchQueried(false);
    setSearchTotal(0);
    const jump: PreviewJump = {
      highlightQuery: focusHit.highlightQuery,
      pdfPage: focusHit.pdfPage ?? focusHit.page_number,
      chapterIndex: focusHit.chapter_index,
      sheetName: focusHit.sheet_name,
      cellRef: focusHit.cell_ref,
      rowIndex: focusHit.row_index,
      colIndex: focusHit.col_index,
    };
    await openItemPreview(item, folders, { jump });
  };

  const folderEncrypted = String(selectedFolder?.is_encrypted || '0') === '1';
  const folderKey = folderId ? unlockedKeys[folderId] : '';
  const folderLocked = Boolean(selectedFolder && folderEncrypted && !folderKey);

  const updateFolderById = async (targetId: string, data: Record<string, string>) => {
    const folder = folders.find((f) => f.id === targetId);
    if (!folder) return;
    await api().knowledge.updateFolder(targetId, {
      name: folder.name,
      is_encrypted: String(folder.is_encrypted || '0'),
      recovery_hint: folder.recovery_hint || '',
      encryption_salt: folder.encryption_salt || '',
      password_hash: folder.password_hash || '',
      recovery_hash: folder.recovery_hash || '',
      encrypted_key: folder.encrypted_key || '',
      recovery_key: folder.recovery_key || '',
      ...data,
    });
    await reload();
  };

  const openFolderContextMenu = (folder: FolderRow, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setFolderContextMenu({ folder, x: e.clientX, y: e.clientY });
  };

  const openRenameFolder = (folder: FolderRow) => {
    setFolderContextMenu(null);
    setRenameFolderTarget(folder);
    setRenameDraft(folder.name || '');
  };

  const closePasswordFolderModal = () => {
    setPasswordFolderTarget(null);
    setDisableEncryptSecret('');
    setDisableUseRecovery(false);
  };

  const openPasswordFolder = (folder: FolderRow) => {
    setFolderContextMenu(null);
    setPasswordFolderTarget(folder);
    setEncryptPassword('');
    setRecoveryKey('');
    setRecoveryHintDraft(folder.recovery_hint || '');
    setDisableEncryptSecret('');
    setDisableUseRecovery(false);
  };

  const saveRenameFolder = async () => {
    if (!renameFolderTarget) return;
    const name = renameDraft.trim();
    if (!name) return;
    await updateFolderById(renameFolderTarget.id, { name });
    setRenameFolderTarget(null);
  };

  const openRenameItem = (item: ItemRow) => {
    setItemContextMenu(null);
    setRenameItemTarget(item);
    setRenameItemDraft(item.title || '');
  };

  const saveRenameItem = async () => {
    if (!renameItemTarget) return;
    const title = normalizeRenamedItemTitle(renameItemTarget, renameItemDraft);
    if (!title) return;
    if (title === renameItemTarget.title) {
      setRenameItemTarget(null);
      return;
    }
    try {
      await persistKnowledgeItemUpdate(renameItemTarget, { title }, folders, unlockedKeys);
    } catch (err) {
      await dialog.alert(err instanceof Error ? err.message : '重命名失败');
      return;
    }
    setRenameItemTarget(null);
    const { items: all } = await reload();
    if (preview?.id === renameItemTarget.id) {
      const updated = all.find((it) => it.id === renameItemTarget.id);
      if (updated) await openItemPreview(updated);
    }
  };

  const folderMoveOptions = useMemo(
    () => flattenFolderMoveOptions(folders, unlockedKeys),
    [folders, unlockedKeys],
  );

  const openMoveItem = (item: ItemRow) => {
    setItemContextMenu(null);
    setMoveItemTarget(item);
    const currentFolderId = String(item.folder_id || '');
    const fallback = folderMoveOptions.find((opt) => opt.id !== currentFolderId && !opt.locked)?.id
      || folderMoveOptions.find((opt) => !opt.locked)?.id
      || '';
    setMoveTargetFolderId(fallback);
  };

  const saveMoveItem = async () => {
    if (!moveItemTarget || !moveTargetFolderId) return;
    const currentFolderId = String(moveItemTarget.folder_id || '');
    if (moveTargetFolderId === currentFolderId) {
      setMoveItemTarget(null);
      return;
    }
    const target = folderMoveOptions.find((opt) => opt.id === moveTargetFolderId);
    if (!target) return;
    if (target.locked) {
      await dialog.alert('请先解锁目标目录');
      return;
    }
    try {
      await persistKnowledgeItemUpdate(
        moveItemTarget,
        { folder_id: moveTargetFolderId },
        folders,
        unlockedKeys,
      );
    } catch (err) {
      await dialog.alert(err instanceof Error ? err.message : '移动失败');
      return;
    }
    setMoveItemTarget(null);
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      next.add(moveTargetFolderId);
      for (const ancestorId of collectAncestorFolderIds(folders, moveTargetFolderId)) next.add(ancestorId);
      return next;
    });
    const { items: all } = await reload();
    if (preview?.id === moveItemTarget.id) {
      const updated = all.find((it) => it.id === moveItemTarget.id);
      if (updated) await openItemPreview(updated);
    }
  };

  useEffect(() => {
    if (!folderContextMenu) return;
    const close = () => setFolderContextMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [folderContextMenu]);

  useEffect(() => {
    if (!itemContextMenu) return;
    const close = () => setItemContextMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [itemContextMenu]);

  const saveKnowledgeItem = async (data: Record<string, string>) => {
    if (folderEncrypted) {
      if (!folderKey) return { id: '' };
      return api().knowledge.saveNote(await encryptItemForStorage(data, folderKey));
    }
    return api().knowledge.saveNote(data);
  };

  const importSelectedFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0 || !folderId) return;
    if (desktopRuntime) {
      const paths = desktopFilePaths(list);
      if (paths.length === 0) {
        await dialog.alert('无法读取文件路径，请使用顶部「导入文件」按钮选择文件。');
        return;
      }
      const { imported, ids } = await api().knowledge.importFilesFromPaths(folderId, paths);
      if (imported === 0) {
        await dialog.alert('未能导入所选文件，请确认文件存在且未被其他程序占用。');
        return;
      }
      const { folders: f, items: allImported } = await reload();
      const importedItems = allImported.filter((it) => (ids || []).includes(it.id));
      const first = importedItems.find((it) => isPdfKnowledgeItem(it) && (it.file_path || '').trim())
        || importedItems[0]
        || allImported.find((it) => it.folder_id === folderId);
      await finishImportPreview(importedItems, first, undefined, f);
      return;
    }

    const importedIds: string[] = [];
    const pdfFiles = new Map<string, File>();
    for (const file of list) {
      const ext = await sniffImportEbookExt(file);
      const contentHtml = isEbookExt(ext)
        ? EBOOK_PREVIEW_STUB
        : await buildFilePreviewFromFile(file);

      const saved = await saveKnowledgeItem({
        title: file.name,
        folder_id: folderId,
        item_type: 'file',
        file_ext: ext,
        file_path: '',
        content_html: contentHtml,
      });
      if (!saved?.id) continue;

      let filePath = '';
      if (file.size > KNOWLEDGE_BLOB_SIZE_THRESHOLD) {
        await putKnowledgeBlob(saved.id, file);
        filePath = `${KNOWLEDGE_BLOB_URL_PREFIX}${saved.id}`;
      } else {
        filePath = await readFileAsDataUrl(file);
      }
      if (filePath) {
        await saveKnowledgeItem({
          id: saved.id,
          title: file.name,
          folder_id: folderId,
          item_type: 'file',
          file_ext: ext,
          file_path: filePath,
          content_html: contentHtml,
        });
      } else {
        await dialog.alert(`《${file.name}》未能写入浏览器存储，请检查磁盘空间后重试。`);
        continue;
      }
      importedIds.push(saved.id);
      const pdfLike = ext === '.pdf' || await sniffPdfFromFile(file);
      if (pdfLike && filePath) {
        pdfFiles.set(saved.id, file);
      }
      if (isMobiFamilyExt(ext) && filePath) {
        warmEbookPreviewCache({
          id: saved.id,
          folder_id: folderId,
          title: file.name,
          item_type: 'file',
          file_ext: ext,
          file_path: filePath,
          updated_at: new Date().toISOString(),
        });
        warmEbookSearchIndex({
          id: saved.id,
          folder_id: folderId,
          title: file.name,
          item_type: 'file',
          file_ext: ext,
          file_path: filePath,
          updated_at: new Date().toISOString(),
        });
      }
      if (isEbookExt(ext) && !isMobiFamilyExt(ext) && filePath) {
        warmEbookSearchIndex({
          id: saved.id,
          folder_id: folderId,
          title: file.name,
          item_type: 'file',
          file_ext: ext,
          file_path: filePath,
          updated_at: new Date().toISOString(),
        });
      }
    }
    const { folders: f, items: all } = await reload();
    const importedItems = all.filter((it) => importedIds.includes(it.id));
    const first = importedItems[0] || all.find((it) => it.folder_id === folderId);
    await finishImportPreview(importedItems, first, pdfFiles, f);
  };

  const enableEncryptionFor = async (target: FolderRow) => {
    if (!encryptPassword || !recoveryKey) {
      await dialog.alert('请填写主密码和恢复密钥');
      return;
    }
    const salt = randomB64(16);
    const dataKey = randomB64(32);
    const encryptedKey = await encryptWithSecret(dataKey, encryptPassword, salt);
    const recoveryEncryptedKey = await encryptWithSecret(dataKey, recoveryKey, salt);
    const folderItems = await api().knowledge.items(target.id);

    for (const item of folderItems) {
      await api().knowledge.saveNote(await encryptItemForStorage(item, dataKey));
    }

    await updateFolderById(target.id, {
      is_encrypted: '1',
      encryption_salt: salt,
      password_hash: await hashSecret(encryptPassword, salt),
      recovery_hash: await hashSecret(recoveryKey, salt),
      encrypted_key: encryptedKey,
      recovery_key: recoveryEncryptedKey,
      recovery_hint: recoveryHintDraft,
    });
    setUnlockedKeys((prev) => ({ ...prev, [target.id]: dataKey }));
    setEncryptPassword('');
    setRecoveryKey('');
    setRecoveryHintDraft('');
    closePasswordFolderModal();
  };

  const unlockFolder = async () => {
    if (!selectedFolder || !unlockSecret) return;
    try {
      const salt = selectedFolder.encryption_salt || '';
      const encryptedKey = useRecovery ? selectedFolder.recovery_key : selectedFolder.encrypted_key;
      const dataKey = await decryptWithSecret(String(encryptedKey || ''), unlockSecret, salt);
      setUnlockedKeys((prev) => ({ ...prev, [selectedFolder.id]: dataKey }));
      setUnlockSecret('');
    } catch {
      await dialog.alert('密码或恢复密钥不正确');
    }
  };

  const disableEncryptionFor = async (target: FolderRow) => {
    const secret = disableEncryptSecret.trim();
    if (!secret) {
      await dialog.alert('请输入主密码或恢复密钥后再解除加密');
      return;
    }
    let dataKey = '';
    try {
      const salt = target.encryption_salt || '';
      const encryptedKey = disableUseRecovery ? target.recovery_key : target.encrypted_key;
      dataKey = await decryptWithSecret(String(encryptedKey || ''), secret, salt);
    } catch {
      await dialog.alert('密码或恢复密钥不正确');
      return;
    }
    const folderItems = await api().knowledge.items(target.id);
    for (const item of folderItems) {
      await api().knowledge.saveNote(await decryptItemForView(item, dataKey));
    }
    await updateFolderById(target.id, {
      is_encrypted: '0',
      encryption_salt: '',
      password_hash: '',
      recovery_hash: '',
      encrypted_key: '',
      recovery_key: '',
    });
    setUnlockedKeys((prev) => {
      const next = { ...prev };
      delete next[target.id];
      return next;
    });
    setKnowledgeSearch('');
    if (folderId === target.id) setPreview(null);
    closePasswordFolderModal();
  };

  const lockFolder = (targetId: string) => {
    setUnlockedKeys((prev) => {
      const next = { ...prev };
      delete next[targetId];
      return next;
    });
    if (folderId === targetId) setPreview(null);
    closePasswordFolderModal();
  };

  const createFolder = async () => {
    const name = folderName.trim();
    if (!name) return;
    const parentId = newFolderParentId || undefined;
    const created = await api().knowledge.createFolder(name, parentId);
    setFolderName('');
    setShowNewFolderModal(false);
    setFolderId(created.id);
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      if (parentId) next.add(parentId);
      next.add(created.id);
      return next;
    });
    await reload();
  };

  const saveNote = async () => {
    if (!requireFolder() || !title.trim()) return;
    const saved = await saveKnowledgeItem({
      title: title.trim(),
      content_html: html,
      folder_id: folderId,
      item_type: 'note',
    });
    setTitle('');
    setHtml('');
    setShowNoteModal(false);
    const list = await loadFolderItems(folderId);
    const note = list.find((it) => it.id === saved?.id) || list[list.length - 1];
    if (note) await openItemPreview(note);
  };

  const triggerImport = () => {
    if (!requireFolder()) return;
    if (desktopRuntime) {
      void api().knowledge.importFiles(folderId).then(async ({ imported, ids }) => {
        if (!imported) return;
        const { folders: f, items: allImported } = await reload();
        const importedItems = allImported.filter((it) => (ids || []).includes(it.id));
        const first = importedItems[0] || allImported.find((it) => it.folder_id === folderId);
        await finishImportPreview(importedItems, first, undefined, f);
      });
      return;
    }
    fileInputRef.current?.click();
  };

  const toggleFolderExpand = (id: string) => {
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleFolderClick = (id: string, hasExpandableContent: boolean) => {
    if (folderId === id && hasExpandableContent && expandedFolderIds.has(id)) {
      toggleFolderExpand(id);
      return;
    }
    selectFolder(id);
  };

  const selectFolder = (id: string) => {
    setFolderId(id);
    setPreview(null);
    setEditingItem(false);
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      for (const ancestorId of collectAncestorFolderIds(folders, id)) next.add(ancestorId);
      next.add(id);
      return next;
    });
  };

  const deleteFolderById = async (folder: FolderRow) => {
    setFolderContextMenu(null);
    const subtreeIds = collectFolderSubtreeIds(folders, folder.id);
    const subFolderCount = subtreeIds.length - 1;
    const itemCount = allItemsRaw.filter((it) => subtreeIds.includes(String(it.folder_id || ''))).length;
    const parts: string[] = [];
    if (subFolderCount > 0) parts.push(`${subFolderCount} 个子目录（含多级子目录）`);
    if (itemCount > 0) parts.push(`${itemCount} 个文件/笔记`);
    const detail = parts.length > 0 ? `\n将一并删除：${parts.join('、')}。` : '\n该目录下暂无资料。';
    if (!await dialog.confirm({
      title: '删除目录',
      message: `确定删除目录「${folder.name}」？${detail}\n\n此操作不可恢复，是否继续？`,
      confirmText: '删除',
      danger: true,
    })) return;
    const parentId = normalizeParentId(folder.parent_id);
    await api().knowledge.deleteFolder(folder.id);
    if (folderId === folder.id) setFolderId(parentId);
    setPreview(null);
    setUnlockedKeys((prev) => {
      const next = { ...prev };
      delete next[folder.id];
      return next;
    });
    await reload();
  };

  const requireFolder = () => {
    if (folderId) return true;
    void dialog.alert('请先在左侧选择或新建一个目录，再添加文件或笔记。');
    return false;
  };

  const startEditItem = async (item: ItemRow) => {
    setItemContextMenu(null);
    setEditingItem(true);
    setEditTitle(item.title || '');
    if (!canUseExcelSpreadsheet(item)) {
      setEditHtml(item.content_html || (await ensurePreviewHtml(item)));
    }
  };

  const openPreviewFileExternally = async (item: ItemRow) => {
    if (!canOpenKnowledgeFileExternally(item)) {
      await dialog.alert('没有可打开的本地原文件。请使用桌面便携版导入，或在网页版中重新导入后使用桌面版打开。');
      return;
    }
    const res = await api().knowledge.openItemFile(item.file_path || '');
    if (!res.ok) {
      await dialog.alert(res.error || '无法用系统默认程序打开该文件');
    }
  };

  const runPdfOcr = async (item: ItemRow) => {
    if (!api().knowledge.ocrItem) {
      await dialog.alert('请使用桌面便携版进行 OCR');
      return;
    }
    setOcrBusy(true);
    setOcrHint('准备识别…');
    const stopListen = api().knowledge.onOcrProgress?.((p) => {
      if (p.itemId !== item.id) return;
      if (p.status === 'done') setOcrHint('正在写入索引…');
      else setOcrHint(`识别中 ${p.page}/${p.total} 页…`);
    });
    try {
      const res = await api().knowledge.ocrItem!(item.id);
      if (res.ok) await dialog.alert(res.message || '识别完成');
      else await dialog.alert(res.error || '识别失败');
    } finally {
      stopListen?.();
      setOcrBusy(false);
      setOcrHint('');
      if (desktopRuntime) {
        void api().knowledge.pdfNeedsOcr?.(item.id).then((r) => setPdfNeedsOcr(!!r?.needsOcr));
      }
    }
  };

  const externalOpenLabel = (item: ItemRow) => {
    const ext = normalizeKnowledgeExt(item);
    if (ext === '.docx' || ext === '.doc') return '用 Word 打开';
    if (ext === '.pdf') return '用 PDF 阅读器打开';
    if (ext === '.xlsx' || ext === '.xls') return '用 Excel 打开';
    if (ext === '.pptx' || ext === '.ppt') return '用 PowerPoint 打开';
    return '用系统程序打开';
  };

  const cancelEditItem = () => {
    setEditingItem(false);
    setEditTitle('');
    setEditHtml('');
    if (preview && canUseExcelSpreadsheet(preview)) {
      setExcelViewerKey((key) => key + 1);
    } else {
      excelSheetsRef.current = null;
    }
  };

  const saveItemEdit = async () => {
    if (!preview) return;
    const titleValue = canUseExcelSpreadsheet(preview)
      ? (preview.title || '').trim()
      : (editTitle.trim() || preview.title);
    if (!titleValue) return;

    let filePath = preview.file_path || '';
    let contentHtml = canEditItemContent(preview) ? editHtml : (preview.content_html || '');

    if (canUseExcelSpreadsheet(preview) && excelSheetsRef.current?.length) {
      filePath = await fortuneSheetsToDataUrl(excelSheetsRef.current, titleValue);
      contentHtml = preview.content_html?.includes('data-faithful-excel')
        ? preview.content_html
        : `<div class="office-preview excel-preview" data-faithful-excel="1"></div>`;
    }

    await saveKnowledgeItem({
      id: preview.id,
      title: titleValue,
      content_html: contentHtml,
      folder_id: preview.folder_id,
      item_type: preview.item_type || 'file',
      file_path: filePath,
      file_ext: preview.file_ext || getFileExt(preview.title || ''),
    });
    cancelEditItem();
    excelSheetsRef.current = null;
    const all = await loadFolderItems(folderId);
    const updated = all.find((it) => it.id === preview.id);
    if (updated) await openItemPreview(updated);
  };

  const deletePreviewItem = async (item = preview) => {
    if (!item) return;
    setItemContextMenu(null);
    if (!await dialog.confirm({
      title: '删除文件/笔记',
      message: `确定删除「${item.title}」？此操作不可恢复。`,
      confirmText: '删除',
      danger: true,
    })) return;
    await api().knowledge.deleteItem(item.id);
    if (isPdfKnowledgeItem(item)) invalidateKnowledgePdfCache(item);
    if (preview?.id === item.id) {
      setPreview(null);
      cancelEditItem();
    }
    await reload();
  };

  const replacePreviewFile = async (file: File) => {
    if (!preview) return;
    if (isPdfKnowledgeItem(preview)) invalidateKnowledgePdfCache(preview);
    await deleteEbookPreviewCacheForItem(preview.id);
    const { deleteEbookSearchIndexForItem } = await import('@/lib/ebookSearchIndex');
    await deleteEbookSearchIndexForItem(preview.id);
    const ext = getFileExt(file.name);

    if (desktopRuntime) {
      const srcPath = (file as DesktopFile).path?.trim();
      if (!srcPath) {
        await dialog.alert('无法读取本地文件路径，请使用顶部「导入文件」重新导入。');
        return;
      }
      const res = await api().knowledge.replaceItemFile(preview.id, srcPath);
      if (!res.ok) {
        await dialog.alert(res.error || '替换文件失败');
        return;
      }
      cancelEditItem();
      const all = await loadFolderItems(folderId);
      const updated = all.find((it) => it.id === preview.id);
      if (updated) {
        invalidateKnowledgePdfCache(updated);
        if (!isPdfKnowledgeItem(updated)) {
          warmImportedEbookSideEffects(updated);
        }
        await openItemPreview(updated);
      }
      return;
    }

    const content_html = isEbookExt(ext)
      ? EBOOK_PREVIEW_STUB
      : await buildFilePreviewFromFile(file);
    let filePath = '';
    if (file.size > KNOWLEDGE_BLOB_SIZE_THRESHOLD) {
      await putKnowledgeBlob(preview.id, file);
      filePath = `${KNOWLEDGE_BLOB_URL_PREFIX}${preview.id}`;
    } else {
      filePath = await readFileAsDataUrl(file);
    }
    const updatedAt = new Date().toISOString();
    await saveKnowledgeItem({
      id: preview.id,
      title: file.name,
      folder_id: preview.folder_id,
      item_type: 'file',
      file_ext: ext,
      file_path: filePath,
      content_html,
      updated_at: updatedAt,
    });
    cancelEditItem();
    const all = await loadFolderItems(folderId);
    const updated = all.find((it) => it.id === preview.id);
    if (updated) {
      invalidateKnowledgePdfCache(updated);
      const pdfLike = ext === '.pdf' || await sniffPdfFromFile(file);
      if (!pdfLike || !filePath) {
        warmImportedEbookSideEffects(updated, file);
      }
      await openItemPreview(updated, folders, { pdfFile: pdfLike ? file : undefined });
    }
  };

  const openItemContextMenu = (item: ItemRow, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setItemContextMenu({ item, x: e.clientX, y: e.clientY });
  };

  const newFolderParent = folders.find((f) => f.id === newFolderParentId);

  return (
    <div className="knowledge-page-layout">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="knowledge-file-input-hidden"
        onChange={(e) => {
          if (e.target.files) void importSelectedFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <input
        ref={replaceFileInputRef}
        type="file"
        className="knowledge-file-input-hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void replacePreviewFile(file);
          e.target.value = '';
        }}
      />

      <div className="knowledge-toolbar">
        <label className="knowledge-toolbar-search">
          <Search size={16} className="knowledge-toolbar-search-icon" />
          <input
            className="input knowledge-toolbar-search-input"
            placeholder="搜索知识库笔记与文件内文（Enter）"
            value={knowledgeSearch}
            onChange={(e) => setKnowledgeSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !knowledgeSearch.trim()) return;
              e.preventDefault();
              void api().search.queryKnowledge(knowledgeSearch.trim()).then((r) => {
                const q = knowledgeSearch.trim();
                const hits = (r.hits as Array<Record<string, unknown>>).map((raw) => {
                  if ('snippet' in raw && 'highlightHtml' in raw) return raw as SearchHit;
                  return normalizeSearchHit(raw, q);
                });
                setSearchHits(hits);
                setSearchTotal(r.total);
                setSearchQueried(true);
              });
            }}
          />
        </label>
        <button type="button" className="btn knowledge-toolbar-btn" onClick={triggerImport}>
          <Upload size={16} />
          导入文件
        </button>
        <button
          type="button"
          className="btn knowledge-toolbar-btn"
          onClick={() => {
            setFolderName('');
            setNewFolderParentId(folderId);
            setShowNewFolderModal(true);
          }}
        >
          <FolderPlus size={16} />
          新建目录
        </button>
        <button
          type="button"
          className="btn btn-primary knowledge-toolbar-btn-primary"
          onClick={() => {
            if (!requireFolder()) return;
            setTitle('');
            setHtml('');
            setShowNoteModal(true);
          }}
        >
          <FilePlus2 size={16} />
          新建笔记
        </button>
      </div>

      <div className="knowledge-page">
      <aside className="card knowledge-sidebar">
        <div className="card-header">知识库目录</div>
        <div className="card-body knowledge-sidebar-body">
          <div className="knowledge-folder-tree">
            <button
              type="button"
              className={`knowledge-tree-row knowledge-tree-root ${!folderId ? 'active' : ''}`}
              onClick={() => { setFolderId(''); setPreview(null); }}
            >
              <span className="knowledge-tree-toggle-placeholder" />
              <Folder size={15} className="knowledge-tree-folder-icon" />
              <span className="knowledge-tree-label-text">全部知识</span>
            </button>
            <FolderTree
              nodes={folderTreeNodes}
              folderId={folderId}
              expandedIds={expandedFolderIds}
              itemsByFolder={itemsByFolder}
              searchHitIds={searchHitIds}
              searchLoading={searchLoading}
              searchQueried={searchQueried}
              previewId={preview?.id}
              unlockedKeys={unlockedKeys}
              onToggleExpand={toggleFolderExpand}
              onFolderClick={handleFolderClick}
              onContextMenu={openFolderContextMenu}
              onSelectItem={(item) => void openItemPreview(item)}
              onItemContextMenu={openItemContextMenu}
            />
          </div>
        </div>
      </aside>

      {folderContextMenu && (
        <div
          className="knowledge-context-menu"
          style={{ left: folderContextMenu.x, top: folderContextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" onClick={() => openRenameFolder(folderContextMenu.folder)}>重命名</button>
          <button type="button" onClick={() => openPasswordFolder(folderContextMenu.folder)}>设置密码</button>
          <button type="button" className="danger" onClick={() => void deleteFolderById(folderContextMenu.folder)}>删除目录</button>
        </div>
      )}

      {showNewFolderModal && (
        <KnowledgeModal title="新建目录" onClose={() => setShowNewFolderModal(false)}>
          <p className="knowledge-modal-tip">
            {newFolderParent
              ? `将在「${newFolderParent.name}」下创建子目录`
              : '将创建一级目录（未选中目录时）'}
          </p>
          <label className="knowledge-modal-field">
            <span>目录名称</span>
            <input
              className="input"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void createFolder(); }}
              placeholder="输入目录名称"
              autoFocus
            />
          </label>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={() => setShowNewFolderModal(false)}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => void createFolder()}>创建</button>
          </div>
        </KnowledgeModal>
      )}

      {itemContextMenu && (
        <div
          className="knowledge-context-menu"
          style={{ left: itemContextMenu.x, top: itemContextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => openRenameItem(itemContextMenu.item)}
          >
            重命名
          </button>
          <button
            type="button"
            onClick={() => openMoveItem(itemContextMenu.item)}
          >
            移动到…
          </button>
          <button
            type="button"
            onClick={() => {
              const item = itemContextMenu.item;
              setItemContextMenu(null);
              void (async () => {
                const view = await openItemPreview(item);
                if (view) await startEditItem(view);
              })();
            }}
          >
            编辑
          </button>
          <button type="button" className="danger" onClick={() => void deletePreviewItem(itemContextMenu.item)}>删除</button>
        </div>
      )}

      {renameItemTarget && (
        <KnowledgeModal title="重命名" onClose={() => setRenameItemTarget(null)}>
          <p className="knowledge-modal-tip">
            {renameItemTarget.item_type === 'note'
              ? '修改笔记标题'
              : '修改显示名称（扩展名将自动保留）'}
          </p>
          <label className="knowledge-modal-field">
            <span>名称</span>
            <input
              className="input"
              value={renameItemDraft}
              onChange={(e) => setRenameItemDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void saveRenameItem(); }}
              autoFocus
            />
          </label>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={() => setRenameItemTarget(null)}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => void saveRenameItem()}>保存</button>
          </div>
        </KnowledgeModal>
      )}

      {moveItemTarget && (
        <KnowledgeModal title={`移动到… · ${moveItemTarget.title}`} onClose={() => setMoveItemTarget(null)}>
          <p className="knowledge-modal-tip">选择目标目录。加密目录需先解锁后才能移入。</p>
          <div className="knowledge-folder-picker">
            {folderMoveOptions.length === 0 ? (
              <p className="knowledge-modal-tip">暂无可用目录，请先创建目录。</p>
            ) : (
              folderMoveOptions.map((opt) => (
                <label
                  key={opt.id}
                  className={`knowledge-folder-picker-row ${opt.locked ? 'is-locked' : ''}`}
                  style={{ paddingLeft: 12 + opt.depth * 14 }}
                >
                  <input
                    type="radio"
                    name="knowledge-move-target"
                    value={opt.id}
                    checked={moveTargetFolderId === opt.id}
                    disabled={opt.locked}
                    onChange={() => setMoveTargetFolderId(opt.id)}
                  />
                  <span className="knowledge-folder-picker-label">
                    {opt.encrypted ? <Lock size={13} /> : <Folder size={14} />}
                    <span>{opt.name}</span>
                    {opt.locked ? <span className="knowledge-folder-picker-hint">未解锁</span> : null}
                    {opt.id === String(moveItemTarget.folder_id || '') ? (
                      <span className="knowledge-folder-picker-hint">当前</span>
                    ) : null}
                  </span>
                </label>
              ))
            )}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={() => setMoveItemTarget(null)}>取消</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!moveTargetFolderId || folderMoveOptions.find((o) => o.id === moveTargetFolderId)?.locked}
              onClick={() => void saveMoveItem()}
            >
              移动
            </button>
          </div>
        </KnowledgeModal>
      )}

      {renameFolderTarget && (
        <KnowledgeModal title="重命名目录" onClose={() => setRenameFolderTarget(null)}>
          <label className="knowledge-modal-field">
            <span>目录名称</span>
            <input
              className="input"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void saveRenameFolder(); }}
              autoFocus
            />
          </label>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={() => setRenameFolderTarget(null)}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => void saveRenameFolder()}>保存</button>
          </div>
        </KnowledgeModal>
      )}

      {passwordFolderTarget && (
        <KnowledgeModal title={`设置密码 · ${passwordFolderTarget.name}`} onClose={closePasswordFolderModal}>
          {String(passwordFolderTarget.is_encrypted || '0') === '1' ? (
            <div className="knowledge-modal-stack">
              <p className="knowledge-modal-tip">
                解除加密需验证主密码或恢复密钥，目录内文件将恢复为明文存储。
                {passwordFolderTarget.recovery_hint ? (
                  <> 恢复提示：{passwordFolderTarget.recovery_hint}</>
                ) : null}
              </p>
              <label className="knowledge-modal-field">
                <span>{disableUseRecovery ? '恢复密钥' : '主密码'}</span>
                <input
                  className="input"
                  type="password"
                  value={disableEncryptSecret}
                  onChange={(e) => setDisableEncryptSecret(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void disableEncryptionFor(passwordFolderTarget);
                  }}
                  autoFocus
                />
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={disableUseRecovery}
                  onChange={(e) => setDisableUseRecovery(e.target.checked)}
                />
                <span>使用恢复密钥</span>
              </label>
              <div className="modal-footer">
                {unlockedKeys[passwordFolderTarget.id] ? (
                  <button type="button" className="btn" onClick={() => lockFolder(passwordFolderTarget.id)}>锁定目录</button>
                ) : null}
                <button type="button" className="btn" onClick={closePasswordFolderModal}>取消</button>
                <button type="button" className="btn btn-danger" onClick={() => void disableEncryptionFor(passwordFolderTarget)}>解除加密</button>
              </div>
            </div>
          ) : (
            <div className="knowledge-modal-stack">
              <label className="knowledge-modal-field">
                <span>主密码</span>
                <input className="input" type="password" value={encryptPassword} onChange={(e) => setEncryptPassword(e.target.value)} />
              </label>
              <label className="knowledge-modal-field">
                <span>恢复密钥</span>
                <input className="input" type="password" value={recoveryKey} onChange={(e) => setRecoveryKey(e.target.value)} />
              </label>
              <label className="knowledge-modal-field">
                <span>恢复提示（可选）</span>
                <input className="input" value={recoveryHintDraft} onChange={(e) => setRecoveryHintDraft(e.target.value)} placeholder="忘记密码时的提示语" />
              </label>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={closePasswordFolderModal}>取消</button>
                <button type="button" className="btn btn-primary" onClick={() => void enableEncryptionFor(passwordFolderTarget)}>启用加密</button>
              </div>
            </div>
          )}
        </KnowledgeModal>
      )}

      <main
        className="knowledge-main"
        onDragOver={(e) => e.preventDefault()}
        onDrop={async (e) => {
          e.preventDefault();
          if (!requireFolder()) return;
          await importSelectedFiles(e.dataTransfer.files);
        }}
      >
        {!searchKw && !folderId && (
          <div className="card knowledge-hint-card">
            <div className="card-body">
              <p className="knowledge-hint-text">在左侧选择目录后，使用顶部工具栏导入文件或新建笔记；目录下的文件会显示在对应目录下方。</p>
            </div>
          </div>
        )}

        {searchKw ? (
          <div className="card knowledge-search-panel">
            <div className="card-header">知识库搜索结果</div>
            <div className="card-body">
              {searchLoading ? (
                <p className="knowledge-search-panel-meta">搜索中…</p>
              ) : (
                <p className="knowledge-search-panel-meta">
                  共 {searchTotal} 条结果
                  {desktopRuntime ? ' · 使用本地全文索引（含 PDF / Word / Excel / EPUB 等内文）' : ''}
                </p>
              )}
              {!searchLoading && searchQueried && searchHits.length === 0 ? (
                <div className="empty-cell">未找到匹配内容</div>
              ) : null}
              {searchHits.length > 0 ? (
                <div className="search-results knowledge-search-results">
                  {searchHits.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      className="search-hit search-hit-clickable"
                      onClick={() => void openKnowledgeSearchHit(hit)}
                    >
                      <div className="search-hit-head">
                        <strong>{hit.title || searchDocTypeLabel(hit.doc_type)}</strong>
                        <span className="search-hit-type">{searchDocTypeLabel(hit.doc_type)}</span>
                      </div>
                      <div
                        className="search-hit-snippet"
                        dangerouslySetInnerHTML={{ __html: hit.highlightHtml || hit.snippet }}
                      />
                      <div className="search-hit-action">{searchJumpActionLabel(hit)}</div>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : folderLocked ? (
          <div className="card">
            <div className="card-header">目录已加密 · {selectedFolder?.name}</div>
            <div className="card-body">
              <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>
                {selectedFolder?.recovery_hint
                  ? <>恢复提示：{selectedFolder.recovery_hint}</>
                  : '请输入主密码或恢复密钥解锁。'}
              </p>
              <div className="encrypt-unlock">
                <input className="input" type="password" placeholder={useRecovery ? '恢复密钥' : '主密码'} value={unlockSecret} onChange={(e) => setUnlockSecret(e.target.value)} />
                <label className="check-row">
                  <input type="checkbox" checked={useRecovery} onChange={(e) => setUseRecovery(e.target.checked)} />
                  <span>使用恢复密钥</span>
                </label>
                <button type="button" className="btn btn-primary" onClick={unlockFolder}>解锁</button>
              </div>
            </div>
          </div>
        ) : preview ? (
          <div
            className={`card knowledge-preview-card${
              preview && shouldUseEpubNativeViewer(preview) ? ' knowledge-preview-card-epub' : ''
            }${canUseExcelSpreadsheet(preview) ? ' knowledge-preview-card-excel' : ''}${canUseExcelSpreadsheet(preview) && editingItem ? ' knowledge-preview-card-excel--edit' : ''}`}
          >
            <div className="card-header knowledge-preview-header">
              <span className="knowledge-preview-title" title={preview.title}>{preview.title}</span>
              <div className="knowledge-preview-actions">
                {!editingItem && (
                  <>
                    {desktopRuntime && canOpenKnowledgeFileExternally(preview) ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void openPreviewFileExternally(preview)}
                        title="调用 Word/WPS 等系统默认程序打开原文件，不修改文档内容与排版"
                      >
                        <ExternalLink size={14} />
                        {externalOpenLabel(preview)}
                      </button>
                    ) : null}
                    {desktopRuntime && isPdfKnowledgeItem(preview) ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={ocrBusy}
                        title={pdfNeedsOcr ? '扫描版 PDF：识别文字后可搜索内文（免费离线 OCR）' : '重新识别 PDF 文字并更新搜索索引'}
                        onClick={() => void runPdfOcr(preview)}
                      >
                        <ScanLine size={14} />
                        {ocrBusy ? (ocrHint || '识别中…') : pdfNeedsOcr ? '识别文字(OCR)' : '重新识别'}
                      </button>
                    ) : null}
                    <button type="button" className="btn btn-sm" onClick={() => void startEditItem(preview)}>
                      <Pencil size={14} />
                      {isWordKnowledgeItem(preview) || isPdfKnowledgeItem(preview) ? '重命名' : '编辑'}
                    </button>
                    {(preview.item_type === 'file'
                      || shouldUseEpubNativeViewer(preview)
                      || shouldUseMobiFaithfulPreview(preview)) && (
                      <button type="button" className="btn btn-sm" onClick={() => replaceFileInputRef.current?.click()}>
                        <Upload size={14} />
                        替换文件
                      </button>
                    )}
                    <button type="button" className="btn btn-sm btn-danger-outline" onClick={() => void deletePreviewItem()}>
                      <Trash2 size={14} />
                      删除
                    </button>
                  </>
                )}
                <button type="button" className="modal-close-btn" onClick={() => { setPreview(null); cancelEditItem(); }} aria-label="关闭预览">×</button>
              </div>
            </div>
            <div className="card-body knowledge-preview-body">
              {canUseExcelSpreadsheet(preview) ? (
                <div className={`knowledge-excel-preview-shell${editingItem ? ' knowledge-excel-preview-shell--edit' : ''}`}>
                  {editingItem ? (
                    <p className="knowledge-excel-edit-hint">在下方表格中点击单元格修改内容，完成后点「保存表格」。</p>
                  ) : null}
                  <VisibleHeavy>
                    {editingItem ? (
                      excelEditReady ? (
                        <KnowledgeExcelViewer
                          key={`${preview.id}-edit`}
                          item={preview}
                          readOnly={false}
                          seedSheets={excelSheetsRef.current}
                          sheetsRef={excelSheetsRef}
                        />
                      ) : (
                        <div className="knowledge-excel-loading">正在准备编辑表格…</div>
                      )
                    ) : (
                      <KnowledgeExcelViewer
                        key={`${preview.id}-view-${excelViewerKey}`}
                        item={preview}
                        readOnly
                        sheetsRef={excelSheetsRef}
                      />
                    )}
                  </VisibleHeavy>
                  {editingItem ? (
                    <div className="knowledge-item-edit-footer">
                      <button type="button" className="btn" onClick={cancelEditItem}>取消</button>
                      <button type="button" className="btn btn-primary" onClick={() => void saveItemEdit()}>保存表格</button>
                    </div>
                  ) : null}
                </div>
              ) : editingItem ? (
                <div className="knowledge-item-edit">
                  <label className="knowledge-modal-field">
                    <span>{preview.item_type === 'note' ? '笔记标题' : '文件名称'}</span>
                    <input className="input" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                  </label>
                  {canEditItemContent(preview) ? (
                    <VisibleHeavy>
                      <DeferredRichEditor content={editHtml} onChange={setEditHtml} />
                    </VisibleHeavy>
                  ) : (
                    <p className="knowledge-modal-tip">
                      {isWordKnowledgeItem(preview)
                        ? 'Word 为只读预览，内容不可修改；可改文件名或点击「替换文件」更新源文件。'
                        : isPdfKnowledgeItem(preview)
                          ? 'PDF 为只读预览，内容不可修改；可改文件名或点击「替换文件」更新源文件。'
                          : '该文件类型不支持直接编辑内容，可修改名称或点击「替换文件」更新源文件。'}
                    </p>
                  )}
                  <div className="knowledge-item-edit-footer">
                    <button type="button" className="btn" onClick={cancelEditItem}>取消</button>
                    <button type="button" className="btn btn-primary" onClick={() => void saveItemEdit()}>保存</button>
                  </div>
                </div>
              ) : (
                <PreviewErrorBoundary
                  key={preview.id}
                  fallback={(
                    <div className="preview-box empty office-warning">
                      预览加载失败，请刷新页面；EPUB 可尝试删除后重新导入。
                    </div>
                  )}
                >
                  <KnowledgeFilePreview item={preview} jump={previewJump} />
                </PreviewErrorBoundary>
              )}
            </div>
          </div>
        ) : folderId ? (
          <div className="card knowledge-empty-preview">
            <div className="card-body">
              <p className="knowledge-hint-text">当前目录：{selectedFolder?.name}。从左侧选择文件预览，或使用顶部工具栏导入文件、新建笔记。</p>
            </div>
          </div>
        ) : null}
      </main>
      </div>

      {showNoteModal ? (
        <ResizableKnowledgeNoteModal title="新建笔记" onClose={() => setShowNoteModal(false)}>
          {selectedFolder ? (
            <p className="knowledge-modal-tip">保存到目录：{selectedFolder.name} · 可拖动窗口右下角调整大小</p>
          ) : null}
          <label className="knowledge-modal-field">
            <span>笔记标题</span>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="笔记标题" />
          </label>
          <div className="knowledge-note-editor-wrap">
            <DeferredRichEditor content={html} onChange={setHtml} minHeight={320} enableFullscreen dialog={dialog} />
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={() => setShowNoteModal(false)}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => void saveNote()}>保存笔记</button>
          </div>
        </ResizableKnowledgeNoteModal>
      ) : null}
    </div>
  );
}

/** 知识库文件预览入口（避免在条件分支前后混用 Hooks） */
function KnowledgeFilePreview({
  item,
  jump,
}: {
  item: ItemRow;
  jump?: PreviewJump | null;
}) {
  const webStyleEbook = shouldUseWebStyleEbookPreviewOnDesktop(item);
  const needsEbookRoute = !webStyleEbook && shouldResolveEbookPreviewRoute(item);
  const [route, setRoute] = useState<'pending' | 'epub-native' | 'mobi-faithful' | 'faithful'>(
    needsEbookRoute ? 'pending' : 'faithful',
  );

  useEffect(() => {
    if (webStyleEbook || !needsEbookRoute) {
      setRoute('faithful');
      return undefined;
    }
    let alive = true;
    setRoute('pending');
    void resolveEbookPreviewRoute(item).then((resolved) => {
      if (alive) setRoute(resolved);
    });
    return () => { alive = false; };
  }, [item.id, item.file_path, item.file_ext, item.title, item.updated_at, needsEbookRoute, webStyleEbook]);

  if (webStyleEbook) {
    return <KnowledgeFaithfulHtmlPreview item={item} webStyleEbook jump={jump} />;
  }

  if (needsEbookRoute && route === 'pending') {
    return <div className="preview-box empty">正在识别电子书格式…</div>;
  }
  if (route === 'epub-native') {
    return <KnowledgeEpubViewer item={item} initialChapterIndex={jump?.chapterIndex} highlightQuery={jump?.highlightQuery} />;
  }
  if (route === 'mobi-faithful' && (item.file_path || '').trim()) {
    return <KnowledgeFaithfulHtmlPreview item={item} jump={jump} />;
  }
  return <KnowledgeFilePreviewBody item={item} jump={jump} />;
}

function KnowledgeFilePreviewBody({
  item,
  jump,
}: {
  item: ItemRow;
  jump?: PreviewJump | null;
}) {
  const mode = resolveKnowledgePreviewMode(item);
  const [html, setHtml] = useState(item.content_html || '');
  const [loading, setLoading] = useState(false);
  const [excelFallback, setExcelFallback] = useState(false);
  const notePreviewRef = useRef<HTMLDivElement>(null);
  const htmlPreviewRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setExcelFallback(false);
  }, [item.id, item.file_path]);

  useEffect(() => {
    if (mode !== 'html-fallback' && mode !== 'note') return;
    let alive = true;
    const load = async () => {
      const existing = (item.content_html || '').trim();
      if (existing && mode === 'note') {
        setHtml(existing);
        return;
      }
      setLoading(true);
      try {
        const built = await ensurePreviewHtml(item);
        if (alive) setHtml(built);
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    return () => { alive = false; };
  }, [item.id, item.content_html, item.file_path, item.file_ext, item.title, mode]);

  useEffect(() => {
    if (!jump?.highlightQuery) return;
    const root = mode === 'note' ? notePreviewRef.current : htmlPreviewRef.current;
    if (!root) return;
    const timer = window.setTimeout(() => {
      highlightQueryInElement(root, jump.highlightQuery || '');
    }, 120);
    return () => window.clearTimeout(timer);
  }, [jump?.highlightQuery, html, mode, item.id]);

  if (shouldShowOfficeWebLimitHint(item)) {
    return <KnowledgeOfficeWebLimitPreview item={item} />;
  }

  if (shouldUseOfficePdfPreview(item)) {
    return <KnowledgeOfficePdfViewer item={item} />;
  }

  const src = toKnowledgeFileUrl(item.file_path || '');

  if (mode === 'note') {
    return (
      <div
        ref={notePreviewRef}
        className="preview-box"
        dangerouslySetInnerHTML={{ __html: html || item.content_html || '' }}
      />
    );
  }

  if (mode === 'excel' && !excelFallback) {
    return (
      <PreviewErrorBoundary
        key={item.id}
        onError={() => setExcelFallback(true)}
        fallback={<div className="preview-box empty">表格预览失败，正在切换备用视图…</div>}
      >
        <KnowledgeExcelViewer
          item={item}
          readOnly
          focusCell={
            jump?.rowIndex != null && jump?.colIndex != null
              ? {
                  sheetName: jump.sheetName,
                  row: jump.rowIndex,
                  col: jump.colIndex,
                }
              : undefined
          }
          highlightQuery={jump?.highlightQuery}
          onLoadError={() => setExcelFallback(true)}
        />
      </PreviewErrorBoundary>
    );
  }

  if (mode === 'excel' && excelFallback && item.file_path) {
    return (
      <EditorExcelPreview
        variant="knowledge"
        dataUrl={item.file_path}
        fileName={item.title || 'file.xlsx'}
        fallbackHtml={item.content_html || ''}
      />
    );
  }

  if (mode === 'pdf' && item.file_path) {
    return (
      <PreviewErrorBoundary
        key={`${item.id}-pdf`}
        fallback={(
          <div className="preview-box empty office-warning">
            PDF 预览组件异常。请点「用 PDF 阅读器打开」，或「替换文件」后重试。
          </div>
        )}
      >
        <div className="knowledge-faithful-preview knowledge-faithful-preview--pdf">
          <KnowledgePdfViewerLazy item={item} initialPage={jump?.pdfPage} />
        </div>
      </PreviewErrorBoundary>
    );
  }

  if (mode === 'word' && item.file_path) {
    return (
      <div className="knowledge-faithful-preview knowledge-faithful-preview--word">
        <KnowledgeWordViewer item={item} highlightQuery={jump?.highlightQuery} />
      </div>
    );
  }

  if (mode === 'faithful-html') {
    return <KnowledgeFaithfulHtmlPreview item={item} fallbackHtml={item.content_html || ''} jump={jump} />;
  }

  if (mode === 'media-image' && src) {
    return <img className="media-preview" src={src} alt={item.title} />;
  }

  if (mode === 'media-video' && src) {
    return <video className="media-preview" src={src} controls />;
  }

  if (mode === 'media-audio' && src) {
    return <audio className="media-preview" src={src} controls />;
  }

  if (loading && !html.trim()) {
    return <div className="preview-box empty">正在加载预览…</div>;
  }

  if (html.trim() || usesHtmlPreview(item)) {
    const showHtml = html || item.content_html || '';
    if (!showHtml.trim() && isExcelFile(item)) {
      return <div className="preview-box empty">无法加载表格，请尝试「替换文件」重新导入。</div>;
    }
    if (showHtml.trim()) {
      if (isEbookPreviewStubHtml(showHtml) && shouldUseEpubNativeViewer(item) && !shouldUseWebStyleEbookPreviewOnDesktop(item)) {
        return (
          <KnowledgeEpubViewer
            item={item}
            initialChapterIndex={jump?.chapterIndex}
            highlightQuery={jump?.highlightQuery}
          />
        );
      }
      if (isEbookPreviewStubHtml(showHtml) && shouldUseMobiFaithfulPreview(item) && (item.file_path || '').trim()) {
        return <KnowledgeFaithfulHtmlPreview item={item} jump={jump} />;
      }
      return (
        <div
          ref={htmlPreviewRef}
          className="preview-box"
          dangerouslySetInnerHTML={{ __html: showHtml }}
        />
      );
    }
  }

  if (src && isPdfKnowledgeItem(item)) {
    return (
      <div className="knowledge-faithful-preview knowledge-faithful-preview--pdf">
        <KnowledgePdfViewerLazy item={item} initialPage={jump?.pdfPage} />
      </div>
    );
  }

  if (src) {
    return (
      <div className="knowledge-faithful-preview">
        <p className="knowledge-readonly-hint">只读预览 · 按原文件格式展示</p>
        <iframe className="file-frame" src={src} title={item.title} />
      </div>
    );
  }

  return <div className="preview-box empty">暂无可预览内容</div>;
}

type FolderTreeNode = { folder: FolderRow; children: FolderTreeNode[] };

function normalizeParentId(value?: string | null) {
  return value == null || value === '' ? '' : String(value);
}

function buildFolderTree(folders: FolderRow[]): FolderTreeNode[] {
  const byParent = new Map<string, FolderRow[]>();
  for (const folder of folders) {
    const parentKey = normalizeParentId(folder.parent_id);
    const list = byParent.get(parentKey) || [];
    list.push(folder);
    byParent.set(parentKey, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN'));
  }
  const walk = (parentId: string): FolderTreeNode[] =>
    (byParent.get(parentId) || []).map((folder) => ({
      folder,
      children: walk(folder.id),
    }));
  return walk('');
}

function collectFolderSubtreeIds(folders: FolderRow[], rootId: string) {
  const ids = [rootId];
  const walk = (parentId: string) => {
    for (const folder of folders.filter((f) => normalizeParentId(f.parent_id) === parentId)) {
      ids.push(folder.id);
      walk(folder.id);
    }
  };
  walk(rootId);
  return ids;
}

function collectAncestorFolderIds(folders: FolderRow[], folderId: string) {
  const ancestors: string[] = [];
  let current = folders.find((f) => f.id === folderId);
  while (current) {
    const parentKey = normalizeParentId(current.parent_id);
    if (!parentKey) break;
    ancestors.push(parentKey);
    current = folders.find((f) => f.id === parentKey);
  }
  return ancestors;
}

function KnowledgeModal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return createPortal(
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-header modal-header-with-close">
          <span className="modal-title">{title}</span>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

function ResizableKnowledgeNoteModal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return createPortal(
    <div className="modal-overlay knowledge-note-modal-overlay">
      <div
        className="modal-card modal-card-resizable-note"
        role="dialog"
        aria-modal="true"
        aria-labelledby="knowledge-note-modal-title"
      >
        <div className="modal-header modal-header-with-close">
          <span id="knowledge-note-modal-title" className="modal-title">{title}</span>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="modal-body knowledge-note-modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

function FolderTree({
  nodes,
  folderId,
  expandedIds,
  itemsByFolder,
  searchHitIds,
  searchLoading,
  searchQueried,
  previewId,
  unlockedKeys,
  onToggleExpand,
  onFolderClick,
  onContextMenu,
  onSelectItem,
  onItemContextMenu,
  depth = 0,
}: {
  nodes: FolderTreeNode[];
  folderId: string;
  expandedIds: Set<string>;
  itemsByFolder: Map<string, ItemRow[]>;
  searchHitIds?: Set<string>;
  searchLoading?: boolean;
  searchQueried?: boolean;
  previewId?: string;
  unlockedKeys: Record<string, string>;
  onToggleExpand: (id: string) => void;
  onFolderClick: (id: string, hasExpandableContent: boolean) => void;
  onContextMenu: (folder: FolderRow, e: MouseEvent) => void;
  onSelectItem: (item: ItemRow) => void;
  onItemContextMenu: (item: ItemRow, e: MouseEvent) => void;
  depth?: number;
}) {
  return (
    <>
      {nodes.map((node) => {
        const id = node.folder.id;
        const hasChildFolders = node.children.length > 0;
        const expanded = expandedIds.has(id);
        const encrypted = String(node.folder.is_encrypted || '0') === '1';
        const locked = encrypted && !unlockedKeys[id];
        const allFolderItems = itemsByFolder.get(id) || [];
        const visibleItems = searchHitIds?.size
          ? allFolderItems.filter((it) => searchHitIds.has(it.id))
          : searchQueried && !searchLoading
            ? []
            : allFolderItems;
        const hasExpandableContent = hasChildFolders || allFolderItems.length > 0;
        const showFiles = expanded && (locked || allFolderItems.length > 0);
        const fileIndent = 8 + (depth + 1) * 14;

        return (
          <div key={id} className="knowledge-tree-branch">
            <div
              className={`knowledge-tree-row ${folderId === id ? 'active' : ''}`}
              style={{ paddingLeft: 8 + depth * 14 }}
              onContextMenu={(e) => onContextMenu(node.folder, e)}
            >
              <button
                type="button"
                className="knowledge-tree-toggle"
                aria-label={expanded ? '收起' : '展开'}
                aria-expanded={hasExpandableContent ? expanded : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  if (hasExpandableContent) onToggleExpand(id);
                }}
              >
                {hasExpandableContent ? (
                  expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />
                ) : (
                  <span className="knowledge-tree-toggle-placeholder" />
                )}
              </button>
              <button
                type="button"
                className="knowledge-tree-label"
                onClick={() => onFolderClick(id, hasExpandableContent)}
              >
                {encrypted ? <Lock size={14} className="knowledge-tree-lock-icon" /> : <Folder size={15} className="knowledge-tree-folder-icon" />}
                <span className="knowledge-tree-label-text">{node.folder.name}</span>
              </button>
            </div>

            {showFiles && (
              <div className="knowledge-tree-files">
                {locked ? (
                  <p className="knowledge-tree-files-locked" style={{ paddingLeft: fileIndent }}>
                    目录已加密，解锁后可查看文件
                  </p>
                ) : visibleItems.length === 0 ? (
                      searchQueried && !searchLoading ? (
                        <p className="knowledge-tree-files-empty" style={{ paddingLeft: fileIndent }}>
                          无匹配文件
                        </p>
                      ) : searchLoading ? (
                        <p className="knowledge-tree-files-empty" style={{ paddingLeft: fileIndent }}>
                          搜索中…
                        </p>
                      ) : null
                    ) : (
                      visibleItems.map((it) => (
                        <button
                          key={it.id}
                          type="button"
                          data-knowledge-item-id={it.id}
                          className={`knowledge-tree-file ${previewId === it.id ? 'active' : ''}`}
                          style={{ paddingLeft: fileIndent + 16 }}
                          onClick={() => onSelectItem(it)}
                          onContextMenu={(e) => onItemContextMenu(it, e)}
                        >
                          {it.item_type === 'note' ? <StickyNote size={14} /> : <FileText size={14} />}
                          <span className="knowledge-tree-file-name">
                            <TableMarqueeCell value={it.title} showTooltip={false} />
                          </span>
                        </button>
                      ))
                    )}
              </div>
            )}

            {hasChildFolders && expanded && (
              <FolderTree
                nodes={node.children}
                folderId={folderId}
                expandedIds={expandedIds}
                itemsByFolder={itemsByFolder}
                searchHitIds={searchHitIds}
                searchLoading={searchLoading}
                searchQueried={searchQueried}
                previewId={previewId}
                unlockedKeys={unlockedKeys}
                onToggleExpand={onToggleExpand}
                onFolderClick={onFolderClick}
                onContextMenu={onContextMenu}
                onSelectItem={onSelectItem}
                onItemContextMenu={onItemContextMenu}
                depth={depth + 1}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function repairKnowledgeEbookItem(item: Record<string, string>): Promise<Record<string, string>> {
  const src = (item.file_path || '').trim();
  if (!src) return item;

  let sniffedExt = normalizeKnowledgeExt(item);
  try {
    const file = await loadEbookFileForItem(item);
    if (file.size > 0) {
      const fromFile = await sniffImportEbookExt(file);
      if (fromFile) sniffedExt = fromFile.startsWith('.') ? fromFile : `.${fromFile}`;
    }
  } catch {
    /* blob 缺失时仅按元数据修复 */
  }

  const isEbook = isEbookExt(sniffedExt)
    || isLikelyEbookKnowledgeItem(item)
    || shouldUseEpubNativeViewer(item)
    || shouldUseMobiFaithfulPreview(item);
  if (!isEbook) return item;

  const broken = isEbookPreviewStubHtml(item.content_html || '');
  const needsType = item.item_type !== 'file';
  const needsExt = !normalizeKnowledgeExt(item) || normalizeKnowledgeExt(item) === '.zip';
  const needsContent = broken;
  if (!needsType && !needsExt && !needsContent) return item;

  const fixedExt = needsExt
    ? (isMobiFamilyExt(sniffedExt) ? sniffedExt : (sniffedExt || '.epub'))
    : (item.file_ext || sniffedExt);

  const fixed: Record<string, string> = {
    ...item,
    item_type: 'file',
    file_ext: fixedExt,
    content_html: needsContent ? EBOOK_PREVIEW_STUB : (item.content_html || ''),
  };
  await api().knowledge.saveNote({
    id: fixed.id,
    item_type: fixed.item_type,
    file_ext: fixed.file_ext,
    content_html: fixed.content_html,
    title: fixed.title,
    folder_id: fixed.folder_id,
    file_path: fixed.file_path,
  });
  return fixed;
}

type FolderMoveOption = {
  id: string;
  name: string;
  depth: number;
  encrypted: boolean;
  locked: boolean;
};

function flattenFolderMoveOptions(
  folders: FolderRow[],
  unlockedKeys: Record<string, string>,
): FolderMoveOption[] {
  const result: FolderMoveOption[] = [];
  const walk = (nodes: FolderTreeNode[], depth: number) => {
    for (const node of nodes) {
      const id = node.folder.id;
      const encrypted = String(node.folder.is_encrypted || '0') === '1';
      result.push({
        id,
        name: node.folder.name,
        depth,
        encrypted,
        locked: encrypted && !unlockedKeys[id],
      });
      walk(node.children, depth + 1);
    }
  };
  walk(buildFolderTree(folders), 0);
  return result;
}

function normalizeRenamedItemTitle(item: ItemRow, raw: string) {
  const title = raw.trim();
  if (!title) return '';
  if (item.item_type === 'note') return title;
  const ext = (item.file_ext || getFileExt(item.title || '')).toLowerCase();
  if (!ext) return title;
  const normalizedExt = ext.startsWith('.') ? ext : `.${ext}`;
  if (title.toLowerCase().endsWith(normalizedExt)) return title;
  return `${title}${normalizedExt}`;
}

async function persistKnowledgeItemUpdate(
  item: ItemRow,
  patch: { title?: string; folder_id?: string },
  folders: FolderRow[],
  unlockedKeys: Record<string, string>,
) {
  const sourceFolderId = String(item.folder_id || '');
  const targetFolderId = patch.folder_id !== undefined ? String(patch.folder_id || '') : sourceFolderId;
  const sourceFolder = folders.find((folder) => folder.id === sourceFolderId);
  const targetFolder = folders.find((folder) => folder.id === targetFolderId);
  const sourceEncrypted = String(sourceFolder?.is_encrypted || '0') === '1';
  const targetEncrypted = String(targetFolder?.is_encrypted || '0') === '1';
  const sourceKey = sourceFolderId ? unlockedKeys[sourceFolderId] : '';
  const targetKey = targetFolderId ? unlockedKeys[targetFolderId] : '';

  if (sourceEncrypted && !sourceKey) {
    throw new Error('源目录未解锁，无法修改');
  }
  if (targetEncrypted && !targetKey) {
    throw new Error('目标目录未解锁，无法移动');
  }

  let payload: Record<string, string> = {
    id: item.id,
    title: patch.title ?? item.title,
    folder_id: targetFolderId,
    item_type: item.item_type || 'note',
    content_html: item.content_html || '',
    file_path: item.file_path || '',
    file_ext: item.file_ext || '',
  };

  if (sourceEncrypted && sourceKey) {
    payload = await decryptItemForView(payload, sourceKey);
  }
  if (targetEncrypted && targetKey) {
    payload = await encryptItemForStorage(payload, targetKey);
  }

  await api().knowledge.saveNote(payload);
}

async function encryptItemForStorage(item: Record<string, string>, dataKey: string) {
  return {
    ...item,
    content_html: await encryptWithDataKey(item.content_html || '', dataKey),
    file_path: await encryptWithDataKey(item.file_path || '', dataKey),
  };
}

async function decryptItemForView(item: Record<string, string>, dataKey: string) {
  return {
    ...item,
    content_html: await decryptMaybe(item.content_html || '', dataKey),
    file_path: await decryptMaybe(item.file_path || '', dataKey),
  };
}

async function encryptWithSecret(value: string, secret: string, salt: string) {
  const key = await deriveSecretKey(secret, salt);
  return encryptWithCryptoKey(value, key);
}

async function decryptWithSecret(payload: string, secret: string, salt: string) {
  const key = await deriveSecretKey(secret, salt);
  return decryptWithCryptoKey(payload, key);
}

async function encryptWithDataKey(value: string, dataKey: string) {
  const key = await importDataKey(dataKey);
  return encryptWithCryptoKey(value, key);
}

async function decryptMaybe(value: string, dataKey: string) {
  if (!value.startsWith('enc:v1:')) return value;
  const key = await importDataKey(dataKey);
  return decryptWithCryptoKey(value, key);
}

async function encryptWithCryptoKey(value: string, key: CryptoKey) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(value));
  return `enc:v1:${bytesToB64(iv)}.${bytesToB64(new Uint8Array(cipher))}`;
}

async function decryptWithCryptoKey(payload: string, key: CryptoKey) {
  const [, , rest] = payload.split(':');
  const [ivB64, cipherB64] = rest.split('.');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(ivB64) }, key, b64ToBytes(cipherB64));
  return new TextDecoder().decode(plain);
}

async function deriveSecretKey(secret: string, salt: string) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64ToBytes(salt), iterations: 120000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function importDataKey(dataKey: string) {
  return crypto.subtle.importKey('raw', b64ToBytes(dataKey), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function hashSecret(secret: string, salt: string) {
  const bytes = new TextEncoder().encode(`${salt}:${secret}`);
  return bytesToB64(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

function randomB64(length: number) {
  return bytesToB64(crypto.getRandomValues(new Uint8Array(length)));
}

function bytesToB64(bytes: Uint8Array) {
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function b64ToBytes(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
