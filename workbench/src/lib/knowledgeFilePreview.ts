import { api, isDesktopRuntime } from '@/lib/api';
import { shouldUseWebStyleEbookPreviewOnDesktop } from '@/lib/ebookDesktopPreview';
import { EBOOK_EXTS, EBOOK_PREVIEW_STUB, isEbookExt } from '@/lib/ebookPreview';
import {
  getKnowledgeBlob,
  isKnowledgeBlobUrl,
  knowledgeBlobIdFromUrl,
} from '@/lib/knowledgeBlobStore';
import { extractExcelPlainText } from '@/lib/excelFortune';
import {
  buildFaithfulDocxHtml,
  buildPptPreviewHtml,
  buildTextPreviewHtml,
} from '@/lib/faithfulFilePreview';

export type KnowledgeItemRow = Record<string, string>;
export type KnowledgePreviewMode =
  | 'note'
  | 'excel'
  | 'pdf'
  | 'word'
  | 'media-image'
  | 'media-video'
  | 'media-audio'
  | 'faithful-html'
  | 'html-fallback'
  | 'empty';

const TEXT_EXTS = ['.txt', '.md', '.json', '.csv', '.tsv'];
const EXCEL_EXTS = ['.xlsx', '.xls'];
/** Office 文档也是 ZIP，勿与 EPUB 仅凭 PK 头误判 */
export const OFFICE_DOCUMENT_EXTS = ['.docx', '.doc', '.pptx', '.ppt', '.xlsx', '.xls'] as const;
export const WORD_EXTS = ['.docx', '.doc'] as const;
export const WORD_PREVIEW_STUB = '<div data-faithful-word="1" hidden></div>';
const FAITHFUL_HTML_EXTS = ['.docx', '.doc', '.pptx', '.ppt', ...TEXT_EXTS, ...EBOOK_EXTS];
const OFFICE_HTML_EXTS = [...FAITHFUL_HTML_EXTS, ...EXCEL_EXTS];

export function isOfficeDocumentExt(ext: string) {
  return (OFFICE_DOCUMENT_EXTS as readonly string[]).includes(ext.toLowerCase());
}

export { EBOOK_EXTS, isEbookExt };
export { isEbookFile } from '@/lib/ebookPreview';

export function getFileExt(name: string) {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

/** 统一 file_ext（兼容旧数据里写成 epub 无点、大小写等） */
export function normalizeKnowledgeExt(item: KnowledgeItemRow) {
  let ext = (item.file_ext || getFileExt(item.title || '')).trim().toLowerCase();
  if (!ext && (item.file_path || '').trim()) {
    ext = getFileExt(item.file_path || '');
  }
  if (ext && !ext.startsWith('.')) ext = `.${ext}`;
  return ext;
}

function itemPathLower(item: KnowledgeItemRow) {
  return (item.file_path || '').toLowerCase();
}

function itemLooksLikeMobiFamily(item: KnowledgeItemRow) {
  const title = (item.title || '').toLowerCase();
  const path = itemPathLower(item);
  if (title.includes('.mobi') || title.includes('.azw3') || title.includes('.azw')) return true;
  if (path.includes('.mobi') || path.includes('.azw3') || path.includes('.azw') || path.includes('.kf8')) return true;
  return isMobiFamilyExt(getFileExt(path));
}

const MOBI_FAMILY_EXTS = ['.mobi', '.azw3', '.azw', '.kf8'] as const;

export function isMobiFamilyExt(ext: string) {
  return (MOBI_FAMILY_EXTS as readonly string[]).includes(ext.toLowerCase());
}

export function isLikelyEbookKnowledgeItem(item: KnowledgeItemRow) {
  const html = item.content_html || '';
  return isEbookPreviewStubHtml(html)
    || isBrokenEbookCacheHtml(html)
    || html.includes('data-faithful-ebook')
    || html.includes('ebook-chapter');
}

/** MOBI/AZW 系：走内联 HTML 解析；勿因占位 stub 把 EPUB 误判进来 */
export function shouldUseMobiFaithfulPreview(item: KnowledgeItemRow) {
  const ext = normalizeKnowledgeExt(item);
  if (isMobiFamilyExt(ext)) return true;
  if (itemLooksLikeMobiFamily(item)) return true;
  const title = (item.title || '').toLowerCase();
  const path = itemPathLower(item);
  const looksLikeEpub = ext === '.epub' || title.includes('.epub') || path.includes('.epub');
  if (looksLikeEpub) return false;
  return false;
}

export function isBrokenEbookCacheHtml(html: string) {
  const trimmed = html.trim();
  if (!trimmed) return false;
  if (/version\s*=\s*["']1\.0["']\s+encoding\s*=\s*["']utf-8["']\s*\?>/i.test(trimmed)) return true;
  if (trimmed.includes('ebook-chapter-html') && /version\s*=\s*["']1\.0["']/i.test(trimmed)) return true;
  return false;
}

export function isEbookPreviewStubHtml(html: string) {
  const trimmed = html.trim();
  return !trimmed || trimmed === EBOOK_PREVIEW_STUB
    || (trimmed.includes('data-faithful-ebook') && !trimmed.includes('ebook-chapter'))
    || isBrokenEbookCacheHtml(trimmed);
}

/** 旧版 Office 占位提示（导入时写入，打开时应从原文件重建） */
export function isLegacyOfficeStubHtml(html: string) {
  const trimmed = html.trim();
  if (!trimmed) return false;
  if ((trimmed.includes('旧版') && trimmed.includes('格式') && trimmed.includes('docx/pptx'))
    || (trimmed.includes('旧版') && trimmed.includes('格式') && trimmed.includes('另存为'))) {
    return true;
  }
  /* PPT 预览升级后：仅淘汰无版本标记且无实质内容的旧缓存 */
  if ((trimmed.includes('ppt-preview') || trimmed.includes('ppt-slide'))
    && !trimmed.includes('data-ppt-layout="canvas-v2"')
    && !trimmed.includes('data-ppt-preview-v2')) {
    const hasSlideBody = trimmed.includes('ppt-slide-text') || trimmed.includes('ppt-slide-media')
      || trimmed.includes('ppt-slide--canvas');
    if (!hasSlideBody) return true;
  }
  return false;
}

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isExcelFile(item: KnowledgeItemRow) {
  const ext = (item.file_ext || getFileExt(item.title || '')).toLowerCase();
  return EXCEL_EXTS.includes(ext);
}

/** Word 识别：扩展名、标题/路径、导入占位标记 */
export function canOpenKnowledgeFileExternally(item: KnowledgeItemRow) {
  const src = (item.file_path || '').trim();
  if (!src) return false;
  if (src.startsWith('data:')) return false;
  if (isKnowledgeBlobUrl(src)) return false;
  return true;
}

export function isWordKnowledgeItem(item: KnowledgeItemRow) {
  const ext = normalizeKnowledgeExt(item);
  if ((WORD_EXTS as readonly string[]).includes(ext)) return true;
  const title = (item.title || '').toLowerCase();
  const path = (item.file_path || '').toLowerCase();
  if (title.includes('.docx') || path.includes('.docx')) return true;
  if ((title.endsWith('.doc') && !title.endsWith('.docx'))
    || (path.endsWith('.doc') && !path.endsWith('.docx'))) return true;
  const html = item.content_html || '';
  if (html.includes('data-faithful-word')) return true;
  return false;
}

/** PDF 识别：扩展名、标题/路径、导入占位标记 */
export function isPdfKnowledgeItem(item: KnowledgeItemRow) {
  const ext = normalizeKnowledgeExt(item);
  if (ext === '.pdf') return true;
  const title = (item.title || '').toLowerCase();
  const path = (item.file_path || '').toLowerCase();
  if (title.includes('.pdf') || path.includes('.pdf')) return true;
  const html = item.content_html || '';
  if (html.includes('data-faithful-pdf')) return true;
  return false;
}

export function canUseExcelSpreadsheet(item: KnowledgeItemRow) {
  return isExcelFile(item) && Boolean(item.file_path);
}

/** 有文件路径或电子书扩展名时按文件处理（兼容误存为 note 的旧数据） */
export function isKnowledgeFileItem(item: KnowledgeItemRow) {
  if (item.item_type === 'file') return true;
  const ext = normalizeKnowledgeExt(item);
  const src = (item.file_path || '').trim();
  const html = item.content_html || '';
  if (!src) return false;
  if (isEbookExt(ext)) return true;
  if (isLikelyEbookKnowledgeItem(item)) return true;
  if (FAITHFUL_HTML_EXTS.includes(ext)) return true;
  if (EXCEL_EXTS.includes(ext)) return true;
  if (ext === '.pdf') return true;
  return false;
}

/** 是否用 EPUB 原生阅读器（有 file_path 且非 MOBI 系；兼容 file_ext 丢失、误标 note） */
export function shouldUseEpubNativeViewer(item: KnowledgeItemRow) {
  const ext = normalizeKnowledgeExt(item);
  if ((MOBI_FAMILY_EXTS as readonly string[]).includes(ext)) return false;
  if (itemLooksLikeMobiFamily(item)) return false;

  const src = (item.file_path || '').trim();
  const html = item.content_html || '';
  const title = (item.title || '').toLowerCase();
  const path = itemPathLower(item);
  const looksLikeEpub = ext === '.epub' || title.includes('.epub') || path.includes('.epub');

  if (looksLikeEpub) {
    return Boolean(src) || isEbookPreviewStubHtml(html);
  }

  if (src && isEbookPreviewStubHtml(html) && !isMobiFamilyExt(ext) && !itemLooksLikeMobiFamily(item)) {
    return true;
  }

  if (!src) return false;
  if (itemLooksLikeMobiFamily(item)) return false;
  if (!ext || ext === '.zip') {
    if (looksLikeEpub) return true;
    return false;
  }
  if (!itemLooksLikeMobiFamily(item) && (isEbookPreviewStubHtml(html) || isBrokenEbookCacheHtml(html))) return true;
  if (html.includes('ebook-chapter') || html.includes('data-faithful-ebook')) return true;
  return false;
}

/** 是否按 EPUB 阅读器打开（扩展名、标题、存储路径） */
export function isEpubKnowledgeItem(item: KnowledgeItemRow) {
  return shouldUseEpubNativeViewer(item);
}

export function resolveKnowledgePreviewMode(item: KnowledgeItemRow): KnowledgePreviewMode {
  const ext = normalizeKnowledgeExt(item);
  const src = item.file_path || '';
  if (isKnowledgeFileItem(item)) {
    if (src && EXCEL_EXTS.includes(ext)) return 'excel';
    if (src && isPdfKnowledgeItem(item)) return 'pdf';
    if (src && isWordKnowledgeItem(item) && normalizeKnowledgeExt(item) === '.docx') return 'word';
    if (src && ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'].includes(ext)) return 'media-image';
    if (src && ['.mp4', '.webm', '.mov', '.m4v'].includes(ext)) return 'media-video';
    if (src && ['.mp3', '.wav', '.ogg', '.m4a'].includes(ext)) return 'media-audio';
    if (src && (isEbookExt(ext) || isLikelyEbookKnowledgeItem(item))) return 'faithful-html';
    if (src && FAITHFUL_HTML_EXTS.includes(ext)) return 'faithful-html';
  }
  if (item.item_type === 'note') return 'note';
  if ((item.content_html || '').trim()) return 'html-fallback';
  if (src) return 'html-fallback';
  return 'empty';
}

export function isLocalDiskKnowledgePath(filePath: string) {
  const p = (filePath || '').trim();
  if (!p) return false;
  if (p.startsWith('data:') || isKnowledgeBlobUrl(p)) return false;
  if (p.startsWith('file://')) return true;
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\');
}

export function ipcFileBytesToUint8Array(data: Uint8Array | number[] | ArrayBuffer | { type?: string; data?: number[] }) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return Uint8Array.from(data);
  if (data && typeof data === 'object' && data.type === 'Buffer' && Array.isArray(data.data)) {
    return Uint8Array.from(data.data);
  }
  throw new Error('无法解析文件数据');
}

export function toKnowledgeFileUrl(filePath: string) {
  if (!filePath) return '';
  if (/^(data:|blob:|https?:\/\/)/.test(filePath)) return filePath;
  if (filePath.startsWith('file://')) return filePath;
  const normalized = filePath.replace(/\\/g, '/');
  const encodePart = (part: string) => encodeURIComponent(part).replace(/%2F/gi, '/');
  if (/^[a-zA-Z]:/.test(normalized)) {
    const drive = normalized.slice(0, 2);
    const rest = normalized.slice(2).replace(/^\/+/, '');
    const encoded = rest.split('/').map(encodePart).join('/');
    return `file:///${drive}/${encoded}`;
  }
  return `file:///${normalized.split('/').map(encodePart).join('/')}`;
}

/** 桌面版：供 PDF.js 流式读取，避免整文件 IPC */
export function toKnowledgePdfPreviewUrl(filePath: string) {
  const raw = (filePath || '').trim();
  if (!raw || raw.startsWith('data:') || isKnowledgeBlobUrl(raw)) return '';
  if (!isLocalDiskKnowledgePath(raw)) return '';
  const normalized = raw.replace(/\\/g, '/');
  return `knowledge-file://preview/?path=${encodeURIComponent(normalized)}`;
}

export async function loadKnowledgeItemFile(item: KnowledgeItemRow): Promise<File> {
  const path = item.file_path || '';
  const ext = getFileExt(item.title || item.file_ext || '');
  const name = item.title || `file${ext || ''}`;
  if (isKnowledgeBlobUrl(path)) {
    const blob = await getKnowledgeBlob(knowledgeBlobIdFromUrl(path));
    if (!blob) throw new Error('原文件未找到（IndexedDB 可能已清空），请删除后重新导入');
    const ebookMime = isEpubKnowledgeItem(item)
      ? 'application/epub+zip'
      : isEbookExt(ext)
        ? 'application/octet-stream'
        : '';
    return new File([blob], name, { type: blob.type || ebookMime || 'application/octet-stream' });
  }
  if (path.startsWith('data:')) return dataUrlToFile(path, name);
  if (path) {
    if (isDesktopRuntime() && isLocalDiskKnowledgePath(path)) {
      const disk = await api().knowledge.readItemFileBytes(path);
      if (!disk.ok || disk.data == null) {
        throw new Error(disk.error || '无法读取本地原文件');
      }
      const bytes = ipcFileBytesToUint8Array(disk.data);
      return new File([bytes], name, { type: disk.mime || 'application/octet-stream' });
    }
    const res = await fetch(toKnowledgeFileUrl(path));
    if (!res.ok) throw new Error('fetch failed');
    const blob = await res.blob();
    return new File([blob], name, { type: blob.type || 'application/octet-stream' });
  }
  throw new Error('missing file');
}

function isEbookPreviewStub(html: string) {
  const trimmed = html.trim();
  return !trimmed || trimmed === EBOOK_PREVIEW_STUB || (trimmed.includes('data-faithful-ebook') && !trimmed.includes('ebook-chapter'));
}

export async function loadEbookFileForItem(item: KnowledgeItemRow): Promise<File> {
  const raw = await loadKnowledgeItemFile(item);
  let ext = normalizeKnowledgeExt(item) || getFileExt(raw.name);
  if ((!ext || !isEbookExt(ext)) && raw.size > 0) {
    const { sniffImportEbookExt } = await import('@/lib/ebookPreview');
    const sniffed = await sniffImportEbookExt(raw);
    if (isEbookExt(sniffed)) ext = sniffed;
  }
  if (!isEbookExt(ext)) return raw;
  const name = item.title || raw.name;
  if (name.toLowerCase().endsWith(ext)) return raw;
  const mime = ext === '.epub'
    ? 'application/epub+zip'
    : isMobiFamilyExt(ext)
      ? 'application/x-mobipocket-ebook'
      : 'application/octet-stream';
  return new File([raw], `${name}${ext}`, { type: raw.type || mime });
}

export { isUsefulEbookHtml } from '@/lib/ebookPreview';

export type EbookPreviewRoute = 'epub-native' | 'mobi-faithful' | 'faithful';

/** 仅电子书条目才走 EPUB/MOBI 路由（PPTX/DOCX 等 ZIP 办公文档除外） */
export function shouldResolveEbookPreviewRoute(item: KnowledgeItemRow) {
  const ext = normalizeKnowledgeExt(item);
  if (isOfficeDocumentExt(ext)) return false;
  if (EXCEL_EXTS.includes(ext)) return false;
  if (isEbookExt(ext) || isLikelyEbookKnowledgeItem(item)) return true;
  if (shouldUseEpubNativeViewer(item) || shouldUseMobiFaithfulPreview(item)) return true;
  const title = (item.title || '').toLowerCase();
  const path = (item.file_path || '').toLowerCase();
  if (title.includes('.epub') || title.includes('.mobi') || title.includes('.azw3') || title.includes('.azw')) return true;
  if (path.includes('.epub') || path.includes('.mobi') || path.includes('.azw3') || path.includes('.azw')) return true;
  return false;
}

/** 按文件头识别格式，避免 EPUB 被误送 MOBI 全量解析导致卡死 */
export async function resolveEbookPreviewRoute(item: KnowledgeItemRow): Promise<EbookPreviewRoute> {
  if (shouldUseWebStyleEbookPreviewOnDesktop(item)) {
    if (shouldUseMobiFaithfulPreview(item)) return 'mobi-faithful';
    return 'faithful';
  }
  const ext = normalizeKnowledgeExt(item);
  if (isOfficeDocumentExt(ext) || EXCEL_EXTS.includes(ext)) {
    return 'faithful';
  }
  if (shouldUseEpubNativeViewer(item) && (item.file_path || '').trim()) {
    return 'epub-native';
  }
  if (shouldUseMobiFaithfulPreview(item)) {
    return 'mobi-faithful';
  }
  const src = (item.file_path || '').trim();
  if (src) {
    try {
      const file = await loadEbookFileForItem(item);
      const { sniffZipDocumentKind, sniffEbookFormatFromFile } = await import('@/lib/ebookPreview');
      const zipKind = await sniffZipDocumentKind(file);
      if (zipKind === 'ooxml') return 'faithful';
      if (zipKind === 'epub') return 'epub-native';
      const fmt = await sniffEbookFormatFromFile(file);
      if (fmt === 'epub') return 'epub-native';
      if (fmt === 'palm-mobi') return 'mobi-faithful';
    } catch {
      /* 读取失败时走下方启发式 */
    }
  }
  if (shouldUseEpubNativeViewer(item)) return 'epub-native';
  if (shouldUseMobiFaithfulPreview(item)) return 'mobi-faithful';
  return 'faithful';
}

export async function buildFaithfulPreviewHtmlFromItem(
  item: KnowledgeItemRow,
  options?: { webStyleEbook?: boolean },
): Promise<string> {
  const webStyleEbook = options?.webStyleEbook || false;
  if (!webStyleEbook && shouldUseEpubNativeViewer(item) && (item.file_path || '').trim()) {
    return EBOOK_PREVIEW_STUB;
  }
  const {
    getCachedEbookPreviewHtml,
    setCachedEbookPreviewHtml,
    shouldCacheEbookFaithfulPreview,
  } = await import('@/lib/ebookPreviewCache');
  const cached = stripFaithfulMarkers(item.content_html || '');
  try {
    const ext = normalizeKnowledgeExt(item);
    const file = isEbookExt(ext) || isLikelyEbookKnowledgeItem(item)
      ? await loadEbookFileForItem(item)
      : await loadKnowledgeItemFile(item);
    if (shouldCacheEbookFaithfulPreview(item)) {
      const ebookCached = await getCachedEbookPreviewHtml(item, file.size);
      if (ebookCached) return ebookCached;
    }
    if (isBrokenEbookCacheHtml(cached)) {
      /* 忽略损坏的缓存 HTML，强制从原文件重建 */
    } else if (
      cached
      && !isEbookPreviewStubHtml(cached)
      && !isLegacyOfficeStubHtml(cached)
      && !isEbookExt(normalizeKnowledgeExt(item))
      && !isWordKnowledgeItem(item)
    ) {
      return cached;
    }
    const extForPreview = normalizeKnowledgeExt(item);
    const html = extForPreview === '.ppt' || extForPreview === '.pptx'
      ? await buildPptPreviewHtml(file, (item.file_path || '').trim())
      : await buildFaithfulPreviewFromFile(file);
    if (shouldCacheEbookFaithfulPreview(item)) {
      void setCachedEbookPreviewHtml(item, html, file.size);
    }
    return html;
  } catch (err) {
    console.error('[knowledge-preview] build failed', err);
    if (isEbookPreviewStub(cached) || isBrokenEbookCacheHtml(cached)) {
      const detail = err instanceof Error ? err.message : '无法读取原文件';
      const hint = !(item.file_path || '').trim()
        ? '文件数据未保存成功，请删除后重新导入。'
        : '请尝试「替换文件」重新导入。';
      return `<div class="office-preview ebook-preview"><p class="office-warning">《${escapeHtml(item.title || '电子书')}》无法加载：${escapeHtml(detail)}。${escapeHtml(hint)}</p></div>`;
    }
    return cached;
  }
}

/** EPUB 文字兜底预览：解析 spine 章节为 HTML */
export async function buildEpubTextPreviewHtml(item: KnowledgeItemRow): Promise<string> {
  return buildFaithfulPreviewHtmlFromItem(item);
}

function stripFaithfulMarkers(html: string) {
  return html.replace(/data-faithful-(excel|pdf|word)="1"/g, '').trim();
}

async function buildFaithfulPreviewFromFile(file: File): Promise<string> {
  let ext = getFileExt(file.name);
  if (!isEbookExt(ext) && file.size > 0) {
    const { sniffImportEbookExt } = await import('@/lib/ebookPreview');
    const sniffed = await sniffImportEbookExt(file);
    if (isEbookExt(sniffed)) ext = sniffed.startsWith('.') ? sniffed : `.${sniffed}`;
  }
  if (isEbookExt(ext)) {
    const { buildEbookPreviewHtml } = await import('@/lib/ebookPreview');
    return buildEbookPreviewHtml(file);
  }
  if (TEXT_EXTS.includes(ext)) return buildTextPreviewHtml(file, ext);
  if (ext === '.docx') return buildFaithfulDocxHtml(file);
  if (ext === '.pptx' || ext === '.ppt') return buildPptPreviewHtml(file);
  if (ext === '.doc') {
    return `<div class="office-preview"><p>已导入 ${escapeHtml(file.name)}。</p><p>旧版 DOC 格式请另存为 docx 后预览。</p></div>`;
  }
  return `<div class="office-preview"><p>${escapeHtml(file.name)}</p></div>`;
}

export function usesHtmlPreview(item: KnowledgeItemRow) {
  const mode = resolveKnowledgePreviewMode(item);
  return mode === 'note' || mode === 'html-fallback';
}

export function usesNativeFilePreview(item: KnowledgeItemRow) {
  const mode = resolveKnowledgePreviewMode(item);
  return mode === 'pdf' || mode === 'word' || mode === 'media-image' || mode === 'media-video' || mode === 'media-audio';
}

export function canEditItemContent(item: KnowledgeItemRow) {
  if (item.item_type === 'note') return true;
  if (isWordKnowledgeItem(item)) return false;
  const ext = (item.file_ext || getFileExt(item.title || '')).toLowerCase();
  if (OFFICE_HTML_EXTS.includes(ext)) return true;
  return Boolean((item.content_html || '').trim());
}

export async function buildFilePreviewFromFile(file: File): Promise<string> {
  const ext = getFileExt(file.name);
  if (isEbookExt(ext)) {
    const { buildEbookPreviewHtml } = await import('@/lib/ebookPreview');
    return buildEbookPreviewHtml(file);
  }
  if (TEXT_EXTS.includes(ext)) {
    return buildTextPreviewHtml(file, ext);
  }
  if (EXCEL_EXTS.includes(ext)) {
    const text = await extractExcelPlainText(file);
    return `<div class="office-preview excel-preview" data-faithful-excel="1"><pre class="excel-search-text">${escapeHtml(text.slice(0, 50000))}</pre></div>`;
  }
  if (ext === '.pdf') {
    return '<div data-faithful-pdf="1" hidden></div>';
  }
  if (ext === '.docx') {
    const { extractDocxPlainText } = await import('@/lib/faithfulFilePreview');
    const searchText = await extractDocxPlainText(file);
    const pre = searchText
      ? `<pre class="word-search-text" hidden>${escapeHtml(searchText.slice(0, 50000))}</pre>`
      : '';
    return `${WORD_PREVIEW_STUB}${pre}`;
  }
  if (ext === '.pptx' || ext === '.ppt') return buildPptPreviewHtml(file);
  if (ext === '.doc') {
    return `<div class="office-preview"><p>已导入 ${escapeHtml(file.name)}。</p><p>旧版 DOC 格式在网页中仅作归档；可替换为 docx 以获得更好预览。</p></div>`;
  }
  return `<div class="office-preview"><p>已导入 ${escapeHtml(file.name)}。</p></div>`;
}

export async function dataUrlToFile(dataUrl: string, fileName: string) {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], fileName, { type: blob.type || 'application/octet-stream' });
}

export async function ensurePreviewHtml(item: KnowledgeItemRow): Promise<string> {
  const mode = resolveKnowledgePreviewMode(item);
  if (mode === 'faithful-html' || mode === 'excel') {
    return buildFaithfulPreviewHtmlFromItem(item, {
      webStyleEbook: shouldUseWebStyleEbookPreviewOnDesktop(item),
    });
  }
  const existing = stripFaithfulMarkers((item.content_html || '').trim());
  if (existing) return existing;
  const ext = (item.file_ext || getFileExt(item.title || '')).toLowerCase();
  const path = item.file_path || '';
  if (!path.startsWith('data:') && !isKnowledgeBlobUrl(path)) return existing;
  if (!OFFICE_HTML_EXTS.includes(ext)) return existing;
  try {
    const file = await dataUrlToFile(path, item.title || 'file');
    return buildFilePreviewFromFile(file);
  } catch {
    return existing;
  }
}
