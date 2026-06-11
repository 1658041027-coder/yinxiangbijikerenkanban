export const EBOOK_EXTS = ['.epub', '.mobi', '.azw3', '.azw', '.kf8'] as const;

const MAX_CHAPTERS = 48;
/** 对齐 epub-reader-python：快速预览最多读前 N 条 text record 等效内容 */
const MOBI_QUICK_CHAPTERS = 3;
const MOBI_PREVIEW_MIN_CHARS = 80;
const MOBI_PREVIEW_MAX_CHARS = 20_000;
/** 单章 HTML 过大时按标题切分（epub_reader.py HTML_CHUNK_SIZE） */
const HTML_CHUNK_SIZE = 260_000;

function getFileExt(name: string) {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isEbookExt(ext: string) {
  return (EBOOK_EXTS as readonly string[]).includes(ext.toLowerCase());
}

export function isEbookFile(file: File) {
  return isEbookExt(getFileExt(file.name));
}

/** 根据文件头识别导入扩展名（无后缀或 .zip 包装的实际 EPUB） */
export async function sniffImportEbookExt(file: File): Promise<string> {
  const fromName = getFileExt(file.name);
  if (fromName && fromName !== '.zip') return fromName;
  const head = new Uint8Array(await file.slice(0, 68).arrayBuffer());
  const fmt = sniffEbookFormat(head);
  if (fmt === 'epub') return '.epub';
  if (fmt === 'palm-mobi') {
    const fromName = getFileExt(file.name);
    if (fromName === '.azw3' || fromName === '.azw' || fromName === '.kf8') return fromName;
    return '.mobi';
  }
  if (fmt === 'kfx' || fmt === 'kpf') return '.azw3';
  return fromName;
}

async function readFileBytes(file: File): Promise<Uint8Array> {
  const buffer = await file.arrayBuffer();
  return new Uint8Array(buffer);
}

/** 让出主线程，避免长解析时页面完全无响应 */
export function yieldToMain() {
  return new Promise<void>((resolve) => {
    const sched = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
    if (sched?.yield) {
      sched.yield().then(resolve);
      return;
    }
    setTimeout(resolve, 0);
  });
}

export async function sniffEbookFormatFromFile(file: File | Blob): Promise<SniffedEbookFormat> {
  const head = new Uint8Array(await file.slice(0, 68).arrayBuffer());
  return sniffEbookFormat(head);
}

export type SniffedEbookFormat = 'epub' | 'palm-mobi' | 'kfx' | 'kpf' | 'unknown';

export type SniffedZipDocumentKind = 'epub' | 'ooxml' | 'unknown';

function sniffEbookFormat(bytes: Uint8Array): SniffedEbookFormat {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'epub';
  if (bytes.length >= 4) {
    const head4 = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (head4 === 'CONT' || head4 === 'ENTY') return 'kfx';
  }
  if (bytes.length >= 15 && new TextDecoder().decode(bytes.slice(0, 15)) === 'SQLite format 3') {
    return 'kpf';
  }
  if (bytes.length >= 68) {
    const magic = String.fromCharCode(...bytes.slice(60, 68));
    if (magic === 'BOOKMOBI') return 'palm-mobi';
  }
  return 'unknown';
}

/** 区分 EPUB 与 Office Open XML（pptx/docx/xlsx 同为 ZIP） */
export async function sniffZipDocumentKind(file: File | Blob): Promise<SniffedZipDocumentKind> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b) return 'unknown';
  try {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const names = Object.keys(zip.files);
    const has = (prefix: string) => names.some((name) => name === prefix || name.startsWith(prefix));
    if (has('ppt/') || has('word/') || has('xl/')) return 'ooxml';
    if (has('META-INF/container.xml') || has('OEBPS/') || has('OPS/')) return 'epub';
    const mimetype = (await zip.file('mimetype')?.async('text'))?.trim();
    if (mimetype === 'application/epub+zip') return 'epub';
  } catch {
    /* fall through */
  }
  return 'unknown';
}

function readUint16LE(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 2 > bytes.length) return null;
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 2).getUint16(0, true);
}

function readUint32LE(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 4 > bytes.length) return null;
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true);
}

function palmDocEncryption(bytes: Uint8Array): number | null {
  if (sniffEbookFormat(bytes) !== 'palm-mobi') return null;
  const numRecords = readUint16LE(bytes, 76);
  if (numRecords == null || numRecords < 1 || 78 + numRecords * 8 > bytes.length) return null;
  const record0 = readUint32LE(bytes, 78);
  if (record0 == null || record0 + 14 > bytes.length) return null;
  return readUint16LE(bytes, record0 + 12);
}

function failureHtml(fileName: string, detail: string) {
  return `<div class="office-preview ebook-preview"><p class="office-warning">《${escapeHtml(fileName)}》无法预览：${escapeHtml(detail)}</p></div>`;
}

type CssPart = { href: string };

/** Kindle 内部 scheme，浏览器无法加载，须剔除或仅保留 blob/data */
function isResolvablePreviewUrl(url: string) {
  const u = url.trim().toLowerCase();
  return u.startsWith('blob:') || u.startsWith('data:') || u.startsWith('http://') || u.startsWith('https://');
}

/** 章节可能是完整 XHTML，去掉外壳避免 iframe srcdoc 被截断成空白 */
function normalizeChapterFragment(html: string) {
  let s = html.trim();
  if (!s) return '';
  s = s.replace(/<\?xml[\s\S]*?\?>/gi, '');
  s = s.replace(/^\s*(?:\?xml\s+)?version\s*=\s*["'][^"']+["']\s+encoding\s*=\s*["'][^"']+["']\s*\??>?/i, '');
  s = s.replace(/<!DOCTYPE[^>]*>/gi, '');
  s = s.replace(/<\/?html[^>]*>/gi, '');
  s = s.replace(/<head[\s\S]*?<\/head>/gi, '');
  s = s.replace(/<\/?body[^>]*>/gi, '');
  return s.trim();
}

/** 去掉未替换成功的 kindle:flow/embed 资源引用；保留 kindle:pos 供后续改写为页内跳转 */
function sanitizeEbookHtml(html: string) {
  const kindleAsset = 'kindle:(?:flow|embed):';
  return normalizeChapterFragment(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(new RegExp(`<link\\b[^>]*\\bhref\\s*=\\s*["']${kindleAsset}[^"']*["'][^>]*>`, 'gi'), '')
      .replace(new RegExp(`<script\\b[^>]*\\bsrc\\s*=\\s*["']${kindleAsset}[^"']*["'][^>]*>\\s*<\\/script>`, 'gi'), '')
      .replace(new RegExp(`\\b(href|src|poster)\\s*=\\s*["']${kindleAsset}[^"']*["']`, 'gi'), '$1="#"')
      .replace(new RegExp(`url\\(\\s*["']?${kindleAsset}[^)'"]*["']?\\s*\\)`, 'gi'), 'none')
      .replace(new RegExp(`@import\\s+["']${kindleAsset}[^"']*["']`, 'gi'), ''),
  );
}

function escapeHtmlAttr(value: string) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

type MobiResourceLoader = {
  mobiFile?: { loadResource: (index: number) => { raw: ArrayBuffer | Uint8Array; type: string } };
  resourceCache?: Map<string, string>;
};

function createRecindexLoader(book: MobiResourceLoader) {
  const cache = book.resourceCache ?? new Map<string, string>();
  return (recindex: number) => {
    const key = `rec:${recindex}`;
    if (cache.has(key)) return cache.get(key)!;
    const loaded = book.mobiFile?.loadResource(recindex - 1);
    if (!loaded?.raw) return '';
    const url = URL.createObjectURL(new Blob([loaded.raw], { type: loaded.type || 'image/jpeg' }));
    cache.set(key, url);
    return url;
  };
}

function resolveRecindexInHtml(html: string, loadRec: (recindex: number) => string) {
  let out = html.replace(/<img\b([^>]*?)>/gi, (tag, attrs) => {
    const m = attrs.match(/\brecindex=["']?(\d+)["']?/i);
    if (!m) return tag;
    const url = loadRec(Number(m[1]));
    if (!url) return tag;
    const cleaned = attrs.replace(/\brecindex=["']?\d+["']?/gi, '').trim();
    if (/\bsrc\s*=/i.test(cleaned)) {
      return `<img ${cleaned.replace(/\bsrc\s*=\s*["'][^"']*["']/i, `src="${url}"`)}>`;
    }
    return `<img src="${url}" ${cleaned}>`;
  });
  out = out.replace(/<(video|audio)\b([^>]*?)>/gi, (tag, kind, attrs) => {
    const mediaM = attrs.match(/\bmediarecindex=["']?(\d+)["']?/i);
    if (!mediaM) return tag;
    const mediaUrl = loadRec(Number(mediaM[1]));
    if (!mediaUrl) return tag;
    let next = attrs.replace(/\bmediarecindex=["']?\d+["']?/gi, '').trim();
    if (/\bsrc\s*=/i.test(next)) {
      next = next.replace(/\bsrc\s*=\s*["'][^"']*["']/i, `src="${mediaUrl}"`);
    } else {
      next = `src="${mediaUrl}" ${next}`;
    }
    const posterM = next.match(/\brecindex=["']?(\d+)["']?/i);
    if (posterM) {
      const posterUrl = loadRec(Number(posterM[1]));
      if (posterUrl) {
        next = next.replace(/\brecindex=["']?\d+["']?/gi, '').trim();
        next = /\bposter\s*=/i.test(next)
          ? next.replace(/\bposter\s*=\s*["'][^"']*["']/i, `poster="${posterUrl}"`)
          : `poster="${posterUrl}" ${next}`;
      }
    }
    return `<${kind} ${next}>`;
  });
  return out;
}

type MobiHrefTarget = { id: string; selector: string };

function rewriteMobiInternalLinks(
  html: string,
  resolveHref?: (href: string) => MobiHrefTarget | undefined,
) {
  return html.replace(/<a\b([^>]*?)>/gi, (tag, attrs) => {
    const fileposAttr = attrs.match(/\bfilepos=["']?(\d+)["']?/i);
    if (fileposAttr) {
      const pos = fileposAttr[1];
      const target = resolveHref?.(`filepos:${pos}`);
      const rest = attrs
        .replace(/\bfilepos=["']?\d+["']?/gi, '')
        .replace(/\bhref=["'][^"']*["']/i, '')
        .trim();
      if (target) {
        return `<a ${rest} href="#" data-mobi-jump="selector" data-mobi-chapter="${escapeHtmlAttr(target.id)}" data-mobi-selector="${escapeHtmlAttr(target.selector)}">`;
      }
      return `<a ${rest} href="#" data-mobi-jump="filepos" data-mobi-pos="${escapeHtmlAttr(pos)}">`;
    }
    const hrefM = attrs.match(/\bhref=["']([^"']+)["']/i);
    if (!hrefM) return tag;
    const href = hrefM[1];
    if (!href.startsWith('filepos:') && !href.startsWith('kindle:pos:')) return tag;
    const target = resolveHref?.(href);
    if (target) {
      const rest = attrs.replace(/\bhref=["'][^"']*["']/i, '').trim();
      return `<a ${rest} href="#" data-mobi-jump="selector" data-mobi-chapter="${escapeHtmlAttr(target.id)}" data-mobi-selector="${escapeHtmlAttr(target.selector)}">`;
    }
    if (href.startsWith('filepos:')) {
      const pos = href.slice('filepos:'.length);
      const rest = attrs.replace(/\bhref=["'][^"']*["']/i, '').trim();
      return `<a ${rest} href="#" data-mobi-jump="filepos" data-mobi-pos="${escapeHtmlAttr(pos)}">`;
    }
    return tag;
  });
}

function enrichLingoChapter(
  loaded: { html: string; css: CssPart[] },
  book: LingoMobiBook,
) {
  const loader = createRecindexLoader(book as unknown as MobiResourceLoader);
  const resolveHref = (book as { resolveHref?: (href: string) => MobiHrefTarget | undefined }).resolveHref?.bind(book);
  const html = rewriteMobiInternalLinks(resolveRecindexInHtml(loaded.html, loader), resolveHref);
  return { html, css: loaded.css };
}

async function collectCssText(parts: CssPart[]) {
  const blocks: string[] = [];
  for (const part of parts) {
    const href = part.href?.trim();
    if (!href || !isResolvablePreviewUrl(href)) continue;
    try {
      const res = await fetch(href);
      if (res.ok) {
        blocks.push(sanitizeEbookHtml(await res.text()));
      }
    } catch {
      /* ignore */
    }
  }
  return blocks.join('\n');
}

function readMobiVersion(bytes: Uint8Array): number | null {
  if (sniffEbookFormat(bytes) !== 'palm-mobi') return null;
  const numRecords = readUint16LE(bytes, 76);
  if (numRecords == null || numRecords < 1 || 78 + numRecords * 8 > bytes.length) return null;
  const record0 = readUint32LE(bytes, 78);
  if (record0 == null) return null;
  const versionOffset = record0 + 16 + 36;
  if (versionOffset + 4 > bytes.length) return null;
  return new DataView(bytes.buffer, bytes.byteOffset + versionOffset, 4).getUint32(0, false);
}

function mobiParserOrder(bytes: Uint8Array, ext: string): Array<'mobi' | 'kf8'> {
  if (ext === '.azw3' || ext === '.azw' || ext === '.kf8') return ['kf8', 'mobi'];
  if (ext === '.mobi') {
    try {
      const version = readMobiVersion(bytes);
      if (version != null && version >= 8) return ['kf8', 'mobi'];
    } catch {
      /* malformed header — try both parsers */
    }
    return ['mobi', 'kf8'];
  }
  return ['kf8', 'mobi'];
}

/** Stored in localStorage on import; full HTML is built when opening preview. */
export const EBOOK_PREVIEW_STUB =
  '<div class="office-preview ebook-preview" data-faithful-ebook="1"></div>';

function wrapEbookDocument(title: string, css: string, body: string) {
  const styleBlock = css.trim() ? `<style>${css}</style>` : '';
  return `<div class="office-preview ebook-preview" data-faithful-ebook="1"><header class="ebook-meta"><h2 class="ebook-title">${escapeHtml(title)}</h2></header>${styleBlock}<div class="ebook-body">${body}</div></div>`;
}

function stripXmlDeclarationArtifacts(value: string) {
  return value
    .replace(/<\?xml[\s\S]*?\?>/gi, ' ')
    .replace(/^\s*(?:\?xml\s+)?version\s*=\s*["'][^"']+["']\s+encoding\s*=\s*["'][^"']+["']\s*\??>?/gim, ' ');
}

function visibleTextFromEbookHtml(html: string) {
  return stripXmlDeclarationArtifacts(html)
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 对齐 epub_reader.py html_to_preview_text：块级换行、去标签 */
export function htmlToPreviewText(rawHtml: string) {
  let text = rawHtml
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|h[1-6]|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  text = text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
  const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return lines.join('\n');
}

export function isMobiQuickPreviewHtml(html: string) {
  return html.includes('data-mobi-quick-preview="1"');
}

export function extractSearchTextFromEbookHtml(html: string) {
  if (!html.trim() || isMobiQuickPreviewHtml(html)) return '';
  return htmlToPreviewText(html).slice(0, 500_000);
}

function hasMeaningfulEbookChapterHtml(html: string) {
  if (/<img\b/i.test(html)) return true;
  return visibleTextFromEbookHtml(html).length >= 12;
}

function hasEbookChapterContent(html: string) {
  const matches = html.matchAll(/class=["'][^"']*\bebook-chapter-html\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi);
  for (const match of matches) {
    if (hasMeaningfulEbookChapterHtml(match[1] || '')) return true;
  }
  return false;
}

/** 判断解析出的 HTML 是否值得展示（含章节正文或明确错误提示） */
export function isUsefulEbookHtml(html: string) {
  const trimmed = html.trim();
  if (!trimmed || trimmed === EBOOK_PREVIEW_STUB) return false;
  if (isMobiQuickPreviewHtml(trimmed)) return false;
  if (trimmed.includes('office-warning')) return true;
  if (hasEbookChapterContent(trimmed)) return true;
  const plain = visibleTextFromEbookHtml(trimmed);
  return plain.length > 80;
}

function foliateBookTitle(metadata: { title?: string | Record<string, string> } | undefined, fileName: string) {
  const raw = metadata?.title;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (raw && typeof raw === 'object') {
    const value = Object.values(raw).find((v) => typeof v === 'string' && v.trim());
    if (typeof value === 'string') return value.trim();
  }
  return fileName;
}

function chapterHeading(label: string, index: number) {
  const text = label.trim() || `第 ${index + 1} 章`;
  return `<h3 class="ebook-chapter-title">${escapeHtml(text)}</h3>`;
}

type BuildSpineOptions = {
  maxChapters?: number;
  truncatedNote?: string;
};

async function buildFromSpine(
  title: string,
  spine: { id: string }[],
  loadChapter: (id: string) => Promise<{ html: string; css: CssPart[] } | undefined> | { html: string; css: CssPart[] } | undefined,
  chapterLabel?: (id: string, index: number) => string,
  options?: BuildSpineOptions,
) {
  const sections: string[] = [];
  const cssBlocks: string[] = [];
  const total = spine.length;
  const chapterCap = options?.maxChapters ?? MAX_CHAPTERS;
  const limit = Math.min(total, chapterCap);

  for (let i = 0; i < limit; i += 1) {
    const item = spine[i];
    const loaded = await Promise.resolve(loadChapter(item.id));
    if (!loaded?.html?.trim()) continue;
    const cssText = await collectCssText(loaded.css || []);
    if (cssText) cssBlocks.push(cssText);
    const label = chapterLabel?.(item.id, i) ?? `第 ${i + 1} 章`;
    let chapterHtml = sanitizeEbookHtml(loaded.html);
    if (chapterHtml.length > HTML_CHUNK_SIZE) {
      chapterHtml = chapterHtml.slice(0, HTML_CHUNK_SIZE)
        + '<p class="office-warning">本章内容过长，已截断显示。</p>';
    }
    if (!hasMeaningfulEbookChapterHtml(chapterHtml)) continue;
    sections.push(
      `<section class="ebook-chapter" data-ebook-chapter="${escapeHtml(item.id)}">${chapterHeading(label, i)}<div class="ebook-chapter-html">${chapterHtml}</div></section>`,
    );
    await yieldToMain();
  }

  let body = sections.join('');
  if (!body.trim()) {
    throw new Error('未能提取有效正文');
  }
  if (total > limit) {
    body += `<p class="ebook-truncated office-warning">${escapeHtml(
      options?.truncatedNote || `已预览前 ${limit} 章（共 ${total} 章），完整内容请用阅读器打开原文件。`,
    )}</p>`;
  }
  return wrapEbookDocument(title, cssBlocks.join('\n'), body);
}

type TocItem = { href?: string; label: string; children?: TocItem[] };

type LingoMobiBook = {
  getMetadata: () => { title?: string };
  getSpine: () => { id: string }[];
  getToc: () => TocItem[];
  loadChapter: (id: string) => { html: string; css: CssPart[] } | undefined;
  resolveHref?: (href: string) => MobiHrefTarget | undefined;
  destroy: () => void;
};

async function buildFromLingoBook(
  book: LingoMobiBook,
  fileName: string,
  options?: BuildSpineOptions,
) {
  const meta = book.getMetadata();
  const spine = book.getSpine();
  const toc = book.getToc();
  const tocLabels = new Map<string, string>();
  const walkToc = (items: TocItem[]) => {
    for (const item of items) {
      if (item.href) {
        const key = item.href.replace(/^#/, '').split('#')[0];
        tocLabels.set(key, item.label);
      }
      if (item.children?.length) walkToc(item.children);
    }
  };
  walkToc(toc);

  return buildFromSpine(
    meta.title || fileName,
    spine,
    (id) => {
      const loaded = book.loadChapter(id);
      return loaded ? enrichLingoChapter(loaded, book) : undefined;
    },
    (id, index) => tocLabels.get(id) || `第 ${index + 1} 章`,
    options,
  );
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** destroy() 会 revoke blob:，须在释放前内联为 data: 供静态 HTML 预览使用 */
async function persistBlobUrlsInHtml(html: string) {
  const urls = [...new Set([...html.matchAll(/\bblob:[^"')\s]+/g)].map((m) => m[0]))];
  if (!urls.length) return html;
  let out = html;
  const batchSize = 4;
  for (let i = 0; i < urls.length; i += batchSize) {
    const batch = urls.slice(i, i + batchSize);
    const pairs = await Promise.all(
      batch.map(async (url) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return null;
          const dataUrl = await blobToDataUrl(await res.blob());
          return { url, dataUrl };
        } catch {
          return null;
        }
      }),
    );
    for (const pair of pairs) {
      if (pair) out = out.split(pair.url).join(pair.dataUrl);
    }
    await yieldToMain();
  }
  return out;
}

async function tryLingoParser(
  bytes: Uint8Array,
  file: File,
  kind: 'mobi' | 'kf8',
  options?: BuildSpineOptions,
) {
  const { initMobiFile, initKf8File } = await import('@lingo-reader/mobi-parser');
  const book = kind === 'kf8'
    ? await initKf8File(bytes)
    : await initMobiFile(bytes);
  try {
    const html = await buildFromLingoBook(book as unknown as LingoMobiBook, file.name, options);
    return await persistBlobUrlsInHtml(html);
  } finally {
    book.destroy();
  }
}

function wrapMobiQuickPreviewDocument(title: string, previewText: string) {
  const trimmed = previewText.length > MOBI_PREVIEW_MAX_CHARS
    ? previewText.slice(0, MOBI_PREVIEW_MAX_CHARS).replace(/\n[^\n]*$/, '')
    : previewText;
  const paras = trimmed.split('\n').filter(Boolean)
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join('');
  return `<div class="office-preview ebook-preview" data-faithful-ebook="1" data-mobi-quick-preview="1"><p class="ebook-quick-banner office-warning">正在加载完整排版预览（含图片、目录跳转），请稍候…</p><header class="ebook-meta"><h2 class="ebook-title">${escapeHtml(title)}</h2></header><div class="ebook-body ebook-quick-body">${paras}</div></div>`;
}

/**
 * 对齐 epub-reader-python extract_mobi_quick_preview：
 * 不全量解包，只读前几章转纯文本，先让用户看到内容、避免长时间白屏。
 */
export async function buildMobiQuickPreviewHtml(file: File): Promise<string | null> {
  const bytes = await readFileBytes(file);
  if (sniffEbookFormat(bytes) !== 'palm-mobi') return null;
  const encryption = palmDocEncryption(bytes);
  if (encryption != null && encryption !== 0) return null;

  const ext = getFileExt(file.name);
  const parserOrder = mobiParserOrder(bytes, ext);

  for (const kind of parserOrder) {
    try {
      const { initMobiFile, initKf8File } = await import('@lingo-reader/mobi-parser');
      const book = kind === 'kf8'
        ? await initKf8File(bytes)
        : await initMobiFile(bytes);
      try {
        const meta = (book as LingoMobiBook).getMetadata();
        const spine = (book as LingoMobiBook).getSpine();
        const chunks: string[] = [];
        const limit = Math.min(spine.length, MOBI_QUICK_CHAPTERS);
        for (let i = 0; i < limit; i += 1) {
          const loaded = (book as LingoMobiBook).loadChapter(spine[i].id);
          if (!loaded?.html?.trim()) continue;
          chunks.push(htmlToPreviewText(loaded.html));
          await yieldToMain();
          if (chunks.join('\n').length >= MOBI_PREVIEW_MAX_CHARS) break;
        }
        const preview = chunks.join('\n\n').trim();
        if (preview.length < MOBI_PREVIEW_MIN_CHARS) continue;
        return wrapMobiQuickPreviewDocument(meta.title || file.name, preview);
      } finally {
        book.destroy();
      }
    } catch {
      /* try next parser */
    }
  }
  return null;
}

type FoliateSection = {
  linear?: string;
  createDocument?: () => Promise<Document>;
  load?: () => Promise<string>;
  unload?: () => void;
};

type FoliateTocItem = { label?: string; children?: FoliateTocItem[] };

type FoliateBook = {
  metadata?: { title?: string | Record<string, string> };
  sections?: FoliateSection[];
  toc?: FoliateTocItem[];
  destroy?: () => void;
};

function flattenFoliateTocLabels(toc: FoliateTocItem[] | undefined) {
  const labels: string[] = [];
  const walk = (items: FoliateTocItem[] | undefined) => {
    if (!items) return;
    for (const item of items) {
      if (item.label?.trim()) labels.push(item.label.trim());
      walk(item.children);
    }
  };
  walk(toc);
  return labels;
}

function documentToChapterHtml(doc: Document) {
  const body = doc.body?.innerHTML?.trim();
  if (body) return body;
  const root = doc.documentElement;
  if (!root) return '';
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelector('head')?.remove();
  return clone.innerHTML.trim();
}

async function sectionToChapterHtml(section: FoliateSection): Promise<string> {
  if (section.load) {
    const url = await section.load();
    try {
      const res = await fetch(url);
      const text = await res.text();
      return sanitizeEbookHtml(text);
    } finally {
      section.unload?.();
    }
  }
  if (section.createDocument) {
    const doc = await section.createDocument();
    return sanitizeEbookHtml(documentToChapterHtml(doc));
  }
  return '';
}

async function buildHtmlFromFoliateBook(book: FoliateBook, fileName: string) {
  const title = foliateBookTitle(book.metadata, fileName);
  const sections = (book.sections || []).filter(
    (s) => s.linear !== 'no' && (s.createDocument || s.load),
  );
  const tocLabels = flattenFoliateTocLabels(book.toc);
  const limit = Math.min(sections.length, MAX_CHAPTERS);
  const parts: string[] = [];

  for (let i = 0; i < limit; i += 1) {
    const section = sections[i];
    const bodyHtml = await sectionToChapterHtml(section);
    if (!bodyHtml || !hasMeaningfulEbookChapterHtml(bodyHtml)) continue;
    const label = tocLabels[i] || `第 ${i + 1} 章`;
    parts.push(
      `<section class="ebook-chapter" data-ebook-chapter="${i}">${chapterHeading(label, i)}<div class="ebook-chapter-html">${bodyHtml}</div></section>`,
    );
    await yieldToMain();
  }

  let body = parts.join('');
  if (!body.trim()) {
    return failureHtml(fileName, '未能提取正文。');
  }
  if (sections.length > limit) {
    body += `<p class="ebook-truncated office-warning">已预览前 ${limit} 章（共 ${sections.length} 章），完整内容请用阅读器打开原文件。</p>`;
  }
  return persistBlobUrlsInHtml(wrapEbookDocument(title, '', body));
}

async function buildFoliateEpubHtml(file: File) {
  const { makeBook } = await import('foliate-js/view.js');
  const book = (await makeBook(file)) as FoliateBook;
  try {
    return await buildHtmlFromFoliateBook(book, file.name);
  } finally {
    book.destroy?.();
  }
}

async function buildFoliateMobiHtml(file: File, bytes: Uint8Array) {
  const { MOBI, isMOBI } = await import('foliate-js/mobi.js');
  const { unzlibSync } = await import('foliate-js/vendor/fflate.js');

  const blob = new Blob([bytes], { type: file.type || 'application/octet-stream' });
  if (!(await isMOBI(blob))) {
    throw new Error('not a palm mobi file');
  }

  const mobi = new MOBI({ unzlib: (data: Uint8Array) => unzlibSync(data) });
  const book = (await mobi.open(blob)) as FoliateBook;
  try {
    return await buildHtmlFromFoliateBook(book, file.name);
  } finally {
    book.destroy?.();
  }
}

async function buildMobiFamilyHtml(file: File) {
  const bytes = await readFileBytes(file);
  const format = sniffEbookFormat(bytes);

  if (format === 'kfx') {
    return failureHtml(file.name, '该文件为 Kindle KFX 格式，暂不支持。请用 Calibre 转为 EPUB 或 MOBI 后再导入。');
  }
  if (format === 'kpf') {
    return failureHtml(file.name, '该文件为 Kindle KPF 格式，暂不支持。请用 Calibre 转为 EPUB 或 MOBI 后再导入。');
  }
  if (format === 'epub') {
    return buildEpubHtml(new File([bytes], file.name, { type: file.type }));
  }
  if (format === 'unknown') {
    return failureHtml(file.name, '无法识别的电子书格式，请确认文件未损坏。');
  }

  const encryption = palmDocEncryption(bytes);
  if (encryption != null && encryption !== 0) {
    return failureHtml(file.name, '文件含 DRM 加密，无法在本应用中预览。');
  }

  const ext = getFileExt(file.name);
  const parserOrder = mobiParserOrder(bytes, ext);
  let lastError: unknown;

  for (const kind of parserOrder) {
    try {
      return await tryLingoParser(bytes, file, kind);
    } catch (err) {
      lastError = err;
    }
  }

  try {
    return await buildFoliateMobiHtml(file, bytes);
  } catch (err) {
    console.error('[ebook-preview] foliate fallback failed', err, lastError);
    return failureHtml(
      file.name,
      'AZW3/MOBI 解析失败。若为新版 Kindle 下载格式，请用 Calibre 转换为 EPUB 后导入；并确认文件未加密、未损坏。',
    );
  }
}

async function buildEpubHtmlLingo(file: File) {
  const { initEpubFile } = await import('@lingo-reader/epub-parser');
  const book = await initEpubFile(file);
  try {
    const meta = book.getMetadata();
    const toc = book.getToc();
    const tocByHref = new Map<string, string>();
    const walkToc = (points: typeof toc) => {
      for (const point of points) {
        if (point.href) {
          const key = point.href.replace(/^epub:/, '').split('#')[0];
          tocByHref.set(key, point.label);
          tocByHref.set(`epub:${key}`, point.label);
        }
        if (point.children?.length) walkToc(point.children);
      }
    };
    walkToc(toc);

    const spine = book.getSpine().filter((item) => item.linear !== 'no');
    return buildFromSpine(
      meta.title || file.name,
      spine,
      async (id) => {
        try {
          return await book.loadChapter(id);
        } catch (err) {
          console.warn('[ebook-preview] loadChapter failed', id, err);
          return undefined;
        }
      },
      (_id, index) => {
        const item = spine[index];
        const hrefKey = (item.href || '').replace(/^epub:/, '').split('#')[0];
        return tocByHref.get(hrefKey) || tocByHref.get(`epub:${hrefKey}`)
          || item.href?.split('/').pop()?.replace(/\.[^.]+$/, '') || `第 ${index + 1} 章`;
      },
    );
  } finally {
    book.destroy();
  }
}

async function buildEpubPlainTextFallback(file: File) {
  const { makeBook } = await import('foliate-js/view.js');
  const book = (await makeBook(file)) as FoliateBook;
  try {
    const title = foliateBookTitle(book.metadata, file.name);
    const sections = (book.sections || []).filter(
      (s) => s.linear !== 'no' && (s.createDocument || s.load),
    );
    const tocLabels = flattenFoliateTocLabels(book.toc);
    const limit = Math.min(sections.length, MAX_CHAPTERS);
    const parts: string[] = [];

    for (let i = 0; i < limit; i += 1) {
      const section = sections[i];
      let text = '';
      if (section.createDocument) {
        const doc = await section.createDocument();
        text = (doc.body?.textContent || doc.documentElement?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
      } else if (section.load) {
        const url = await section.load();
        try {
          const res = await fetch(url);
          const raw = await res.text();
          const doc = new DOMParser().parseFromString(raw, 'text/html');
          text = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
        } finally {
          section.unload?.();
        }
      }
      if (!text) continue;
      const label = tocLabels[i] || `第 ${i + 1} 章`;
      parts.push(
        `<section class="ebook-chapter">${chapterHeading(label, i)}<div class="ebook-chapter-html"><p>${escapeHtml(text.slice(0, 12000))}</p></div></section>`,
      );
    }

    if (!parts.length) {
      return failureHtml(file.name, '未能提取正文。');
    }
    let body = parts.join('');
    if (sections.length > limit) {
      body += `<p class="ebook-truncated office-warning">已预览前 ${limit} 章（共 ${sections.length} 章）。</p>`;
    }
    return wrapEbookDocument(title, '', body);
  } finally {
    book.destroy?.();
  }
}

async function buildEpubHtml(file: File) {
  try {
    const { buildEpubNativeScrollHtml } = await import('@/lib/epubNativeReader');
    const nativeHtml = await buildEpubNativeScrollHtml(file);
    if (hasEbookChapterContent(nativeHtml) || isUsefulEbookHtml(nativeHtml)) return nativeHtml;
  } catch (err) {
    console.warn('[ebook-preview] native epub scroll failed', err);
  }

  let foliateError: unknown;
  let lingoError: unknown;

  try {
    const lingoHtml = await buildEpubHtmlLingo(file);
    if (hasEbookChapterContent(lingoHtml)) return lingoHtml;
    lingoError = new Error('lingo parser returned no chapter body');
  } catch (err) {
    lingoError = err;
    console.warn('[ebook-preview] lingo epub failed', err);
  }

  try {
    const foliateHtml = await buildFoliateEpubHtml(file);
    if (hasEbookChapterContent(foliateHtml)) return foliateHtml;
    foliateError = new Error('foliate parser returned no chapter body');
  } catch (err) {
    foliateError = err;
    console.warn('[ebook-preview] foliate epub failed', err);
  }

  try {
    const plainHtml = await buildEpubPlainTextFallback(file);
    if (isUsefulEbookHtml(plainHtml)) return plainHtml;
  } catch (err) {
    console.warn('[ebook-preview] plain text fallback failed', err);
  }

  console.error('[ebook-preview] epub parsers exhausted', foliateError, lingoError);
  return failureHtml(
    file.name,
    'EPUB 解析失败。请确认文件未加密、未损坏；或尝试用 Calibre 重新导出后再导入。',
  );
}

/** 知识库内联电子书预览：目录 filepos / kindle:pos 链接滚动到目标 */
export function attachEbookPreviewNavigation(host: HTMLElement) {
  const onClick = (e: MouseEvent) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const link = target.closest('a[href], a[data-mobi-jump]');
    if (!link || !host.contains(link)) return;

    const jump = link.getAttribute('data-mobi-jump');
    if (jump === 'selector') {
      e.preventDefault();
      const chapterId = link.getAttribute('data-mobi-chapter');
      const selector = link.getAttribute('data-mobi-selector');
      if (!chapterId || !selector) return;
      const chapterRoot = host.querySelector(
        `[data-ebook-chapter="${CSS.escape(chapterId)}"] .ebook-chapter-html`,
      );
      const dest = chapterRoot?.querySelector(selector);
      dest?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (jump === 'filepos') {
      e.preventDefault();
      const pos = link.getAttribute('data-mobi-pos');
      if (!pos) return;
      const dest = host.querySelector(
        `#filepos${CSS.escape(pos)}, [id="filepos:${CSS.escape(pos)}"], a#filepos${CSS.escape(pos)}`,
      );
      dest?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const href = link.getAttribute('href') || '';
    if (!href.startsWith('filepos:')) return;
    e.preventDefault();
    const pos = href.slice('filepos:'.length);
    const dest = host.querySelector(
      `#filepos${CSS.escape(pos)}, [id="filepos:${CSS.escape(pos)}"], a#filepos${CSS.escape(pos)}`,
    );
    dest?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  host.addEventListener('click', onClick);
  return () => host.removeEventListener('click', onClick);
}

export async function buildEbookSearchText(file: File, maxChapters = 80): Promise<string> {
  const fmt = await sniffEbookFormatFromFile(file);
  if (fmt === 'epub') {
    const { openEpubPreviewSession } = await import('@/lib/epubPreviewSession');
    const session = await openEpubPreviewSession(file);
    try {
      const parts: string[] = [];
      const limit = Math.min(session.chapters.length, maxChapters);
      for (let i = 0; i < limit; i += 1) {
        const html = await session.loadChapterHtml(i);
        if (html.trim()) parts.push(htmlToPreviewText(html));
        await yieldToMain();
      }
      return parts.join('\n').slice(0, 500_000);
    } finally {
      session.destroy();
    }
  }
  if (fmt !== 'palm-mobi') return '';

  const bytes = await readFileBytes(file);
  const encryption = palmDocEncryption(bytes);
  if (encryption != null && encryption !== 0) return '';

  const ext = getFileExt(file.name);
  const { initMobiFile, initKf8File } = await import('@lingo-reader/mobi-parser');
  const parserOrder = mobiParserOrder(bytes, ext);
  const parts: string[] = [];

  for (const kind of parserOrder) {
    try {
      const book = kind === 'kf8'
        ? await initKf8File(bytes)
        : await initMobiFile(bytes);
      try {
        const spine = book.getSpine();
        const limit = Math.min(spine.length, maxChapters);
        for (let i = 0; i < limit; i += 1) {
          const loaded = book.loadChapter(spine[i].id);
          if (loaded?.html?.trim()) parts.push(htmlToPreviewText(loaded.html));
          await yieldToMain();
        }
      } finally {
        book.destroy();
      }
      if (parts.join('').length >= 80) break;
    } catch {
      /* try next parser */
    }
  }
  return parts.join('\n').slice(0, 500_000);
}

export async function buildEbookPreviewHtml(file: File): Promise<string> {
  const ext = getFileExt(file.name);
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const isZip = head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b;
  try {
    if (ext === '.epub' || isZip) return await buildEpubHtml(file);
    if (ext === '.mobi' || ext === '.azw3' || ext === '.azw' || ext === '.kf8') {
      return await buildMobiFamilyHtml(file);
    }
  } catch (err) {
    console.error('[ebook-preview]', err);
    return failureHtml(file.name, '电子书解析异常，请稍后重试或转换格式后再导入。');
  }
  return failureHtml(file.name, `不支持的扩展名：${ext || '未知'}`);
}
