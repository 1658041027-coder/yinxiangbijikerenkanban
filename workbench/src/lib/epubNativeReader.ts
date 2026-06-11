/**
 * EPUB 原生阅读器 — 移植自 epub-reader-python（zipfile + OPF/spine + HTML 解析）
 * 不依赖 foliate/epubjs，与 Python 版相同的解析路径。
 */
import JSZip from 'jszip';

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'br', 'dd', 'div', 'dl', 'dt',
  'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr',
  'li', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
]);
const HIDDEN_TAGS = new Set(['head', 'script', 'style', 'title', 'meta', 'link']);
const IMAGE_TYPES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp']);

export type EpubNativeChapter = {
  index: number;
  label: string;
  path: string;
};

export type EpubNativeMeta = {
  title: string;
  creator: string;
  fileName: string;
};

export type EpubNativeSession = {
  meta: EpubNativeMeta;
  chapters: EpubNativeChapter[];
  loadChapterHtml(index: number): Promise<string>;
  destroy(): void;
};

type ManifestItem = {
  itemId: string;
  href: string;
  mediaType: string;
  properties: string;
};

type Segment = {
  kind: 'text' | 'image' | 'newline';
  value: string;
  tag: string | null;
};

function localName(tag: string) {
  return tag.replace(/^[^{}]+:/, '').toLowerCase();
}

function decodeBytes(data: Uint8Array): string {
  if (data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(data.slice(3));
  }
  const encodings = ['utf-8', 'gb18030', 'latin1'] as const;
  for (const encoding of encodings) {
    try {
      return new TextDecoder(encoding).decode(data);
    } catch {
      /* try next */
    }
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(data);
}

function cleanText(value: string) {
  return value.replace(/\s+/g, ' ').trim();
}

function joinEpubPath(baseDir: string, href: string) {
  const cleanHref = decodeURIComponent((href || '').split('#', 1)[0] || '');
  const joined = posixJoin(baseDir, cleanHref);
  return joined.replace(/^\/+/, '');
}

function pathKey(path: string) {
  return decodeURIComponent((path || '').split('#', 1)[0] || '').toLowerCase();
}

function posixJoin(base: string, rel: string) {
  const parts = `${base}/${rel}`.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

function parseXml(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('EPUB XML 解析失败');
  }
  return doc;
}

function childText(element: Element, targetName: string) {
  for (const child of element.getElementsByTagName('*')) {
    if (localName(child.tagName) === targetName) {
      const text = cleanText(child.textContent || '');
      if (text) return text;
    }
  }
  return '';
}

function readMetadata(opfRoot: Document) {
  let title = '';
  let creator = '';
  for (const element of opfRoot.getElementsByTagName('*')) {
    const name = localName(element.tagName);
    if (name === 'title' && !title) title = cleanText(element.textContent || '');
    else if (name === 'creator' && !creator) creator = cleanText(element.textContent || '');
  }
  return { title, creator };
}

function readManifest(opfRoot: Document) {
  const manifest = new Map<string, ManifestItem>();
  for (const element of opfRoot.getElementsByTagName('*')) {
    if (localName(element.tagName) !== 'item') continue;
    const itemId = element.getAttribute('id') || '';
    if (!itemId) continue;
    manifest.set(itemId, {
      itemId,
      href: element.getAttribute('href') || '',
      mediaType: element.getAttribute('media-type') || '',
      properties: element.getAttribute('properties') || '',
    });
  }
  return manifest;
}

function readSpine(opfRoot: Document) {
  const spineIds: string[] = [];
  let tocId = '';
  for (const element of opfRoot.getElementsByTagName('*')) {
    if (localName(element.tagName) !== 'spine') continue;
    tocId = element.getAttribute('toc') || '';
    for (const child of element.getElementsByTagName('*')) {
      if (localName(child.tagName) !== 'itemref') continue;
      if (child.parentElement !== element) continue;
      const idref = child.getAttribute('idref');
      if (idref) spineIds.push(idref);
    }
    break;
  }
  return { spineIds, tocId };
}

function normalizeMediaType(mediaType: string) {
  return (mediaType || '').split(';')[0].trim().toLowerCase();
}

function isSpineChapterItem(mediaType: string, href: string) {
  const base = normalizeMediaType(mediaType);
  if (['application/xhtml+xml', 'text/html'].includes(base)) return true;
  if (base === 'application/xml') {
    const path = href.toLowerCase().split('#', 1)[0];
    return /\.(xhtml|html?|htm)$/.test(path);
  }
  const path = href.toLowerCase().split('#', 1)[0];
  return /\.(xhtml|html?|htm)$/.test(path);
}

function readEpub3Nav(navXml: string, opfDir: string, href: string) {
  const navPath = joinEpubPath(opfDir, href);
  const navDir = navPath.includes('/') ? navPath.slice(0, navPath.lastIndexOf('/')) : '';
  const root = parseXml(navXml);
  const navs = [...root.getElementsByTagName('*')].filter((el) => localName(el.tagName) === 'nav');
  let selected = navs[0] || root.documentElement;

  for (const nav of navs) {
    const attrValues = [...nav.attributes].map((a) => a.value).join(' ').toLowerCase();
    if (attrValues.includes('toc')) {
      selected = nav;
      break;
    }
  }

  const labels = new Map<string, string>();
  for (const element of selected.getElementsByTagName('*')) {
    const tag = localName(element.tagName);
    if (tag !== 'a' && tag !== 'span') continue;
    const hrefValue = element.getAttribute('href');
    if (!hrefValue) continue;
    const label = cleanText(element.textContent || '');
    if (label) labels.set(pathKey(joinEpubPath(navDir, hrefValue)), label);
  }
  return labels;
}

function readEpub2Ncx(ncxXml: string, opfDir: string, href: string) {
  const ncxPath = joinEpubPath(opfDir, href);
  const ncxDir = ncxPath.includes('/') ? ncxPath.slice(0, ncxPath.lastIndexOf('/')) : '';
  const root = parseXml(ncxXml);
  const labels = new Map<string, string>();

  for (const navPoint of root.getElementsByTagName('*')) {
    if (localName(navPoint.tagName) !== 'navpoint') continue;
    const label = childText(navPoint, 'text');
    let src = '';
    for (const child of navPoint.getElementsByTagName('*')) {
      if (localName(child.tagName) === 'content') {
        src = child.getAttribute('src') || '';
        break;
      }
    }
    if (label && src) labels.set(pathKey(joinEpubPath(ncxDir, src)), label);
  }
  return labels;
}

function zipFindEntry(zip: JSZip, internalPath: string) {
  const normalized = internalPath.replace(/\\/g, '/');
  const direct = zip.file(normalized);
  if (direct) return direct;
  const lower = normalized.toLowerCase();
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir && name.toLowerCase() === lower) return zip.file(name)!;
  }
  return null;
}

async function readTocLabels(
  zip: JSZip,
  manifest: Map<string, ManifestItem>,
  opfDir: string,
  tocId: string,
) {
  const labels = new Map<string, string>();

  const navItem = [...manifest.values()].find((item) => item.properties.split(/\s+/).includes('nav'));
  if (navItem) {
    const navPath = joinEpubPath(opfDir, navItem.href);
    const navEntry = zipFindEntry(zip, navPath);
    if (navEntry) {
      const navXml = decodeBytes(await navEntry.async('uint8array'));
      for (const [k, v] of readEpub3Nav(navXml, opfDir, navItem.href)) labels.set(k, v);
    }
  }

  if (labels.size === 0) {
    const ncxItem = manifest.get(tocId)
      || [...manifest.values()].find((item) => item.mediaType === 'application/x-dtbncx+xml');
    if (ncxItem) {
      const ncxPath = joinEpubPath(opfDir, ncxItem.href);
      const ncxEntry = zipFindEntry(zip, ncxPath);
      if (ncxEntry) {
        const ncxXml = decodeBytes(await ncxEntry.async('uint8array'));
        for (const [k, v] of readEpub2Ncx(ncxXml, opfDir, ncxItem.href)) labels.set(k, v);
      }
    }
  }

  return labels;
}

function parseChapterHtml(rawHtml: string, baseDir: string): Segment[] {
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const segments: Segment[] = [];
  let hiddenDepth = 0;
  let currentHeading: string | null = null;

  const pushNewline = () => {
    if (!segments.length || segments[segments.length - 1].kind !== 'newline') {
      segments.push({ kind: 'newline', value: '\n', tag: null });
    }
  };

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (hiddenDepth) return;
      const text = (node.textContent || '').replace(/\s+/g, ' ');
      if (text.trim()) segments.push({ kind: 'text', value: text, tag: currentHeading });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (HIDDEN_TAGS.has(tag)) {
      hiddenDepth += 1;
      for (const child of el.childNodes) walk(child);
      hiddenDepth -= 1;
      return;
    }

    if (hiddenDepth) {
      for (const child of el.childNodes) walk(child);
      return;
    }

    if (BLOCK_TAGS.has(tag)) pushNewline();

    const prevHeading = currentHeading;
    if (tag === 'h1' || tag === 'h2' || tag === 'h3') currentHeading = tag;

    if (tag === 'img' || tag === 'image') {
      const src = el.getAttribute('src')
        || el.getAttribute('data-src')
        || el.getAttribute('href')
        || el.getAttribute('xlink:href');
      if (src) {
        pushNewline();
        segments.push({ kind: 'image', value: joinEpubPath(baseDir, src), tag: null });
        pushNewline();
      }
    } else {
      for (const child of el.childNodes) walk(child);
    }

    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      currentHeading = prevHeading;
      pushNewline();
    } else if (BLOCK_TAGS.has(tag)) {
      pushNewline();
    }
  };

  const root = doc.body || doc.documentElement;
  if (root) walk(root);
  return segments;
}

function mimeFromExt(path: string) {
  const ext = path.slice(path.lastIndexOf('.')).toLowerCase();
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
    '.webp': 'image/webp',
  };
  return map[ext] || 'application/octet-stream';
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function renderSegments(
  segments: Segment[],
  readBinary: (path: string) => Promise<Uint8Array>,
  revokeList: string[],
) {
  const parts: string[] = [];
  for (const seg of segments) {
    if (seg.kind === 'newline') {
      parts.push('<br />');
    } else if (seg.kind === 'text') {
      const tag = seg.tag && ['h1', 'h2', 'h3'].includes(seg.tag) ? seg.tag : 'p';
      parts.push(`<${tag} class="epub-native-${tag}">${escapeHtml(seg.value)}</${tag}>`);
    } else if (seg.kind === 'image') {
      const ext = seg.value.slice(seg.value.lastIndexOf('.')).toLowerCase();
      if (!IMAGE_TYPES.has(ext)) continue;
      try {
        const bytes = await readBinary(seg.value);
        const blob = new Blob([bytes], { type: mimeFromExt(seg.value) });
        const url = URL.createObjectURL(blob);
        revokeList.push(url);
        parts.push(`<img class="epub-native-img" src="${url}" alt="" loading="lazy" />`);
      } catch {
        parts.push(`<p class="office-warning">[图片无法显示：${escapeHtml(seg.value)}]</p>`);
      }
    }
  }
  return `<div class="epub-native-chapter">${parts.join('')}</div>`;
}

async function openEpubFromZip(zip: JSZip, fileName: string): Promise<EpubNativeSession> {
  const findEntry = (internalPath: string) => zipFindEntry(zip, internalPath);

  const containerFile = findEntry('META-INF/container.xml');
  if (!containerFile) throw new Error('EPUB 缺少 META-INF/container.xml');

  const container = parseXml(decodeBytes(await containerFile.async('uint8array')));
  let rootfile = '';
  for (const element of container.getElementsByTagName('*')) {
    if (localName(element.tagName) === 'rootfile') {
      rootfile = element.getAttribute('full-path') || '';
      break;
    }
  }
  if (!rootfile) throw new Error('EPUB 缺少 rootfile 信息');

  const opfDir = rootfile.includes('/') ? rootfile.slice(0, rootfile.lastIndexOf('/')) : '';
  const opfFile = findEntry(rootfile);
  if (!opfFile) throw new Error('EPUB 缺少 OPF 文件');

  const opfRoot = parseXml(decodeBytes(await opfFile.async('uint8array')));
  const { title, creator } = readMetadata(opfRoot);
  const manifest = readManifest(opfRoot);
  const { spineIds, tocId } = readSpine(opfRoot);
  const tocLabels = await readTocLabels(zip, manifest, opfDir, tocId);

  const chapters: EpubNativeChapter[] = [];
  for (const itemId of spineIds) {
    const item = manifest.get(itemId);
    if (!item) continue;
    if (!isSpineChapterItem(item.mediaType, item.href)) continue;
    const fullPath = joinEpubPath(opfDir, item.href);
    const label = tocLabels.get(pathKey(fullPath)) || `第 ${chapters.length + 1} 章`;
    chapters.push({ index: chapters.length, label, path: fullPath });
  }

  if (!chapters.length) throw new Error('没有找到可阅读的章节');

  const blobUrls: string[] = [];

  const readText = async (internalPath: string) => {
    const entry = findEntry(internalPath);
    if (!entry) throw new Error(`章节文件不存在：${internalPath}`);
    return decodeBytes(await entry.async('uint8array'));
  };

  const readBinary = async (internalPath: string) => {
    const entry = findEntry(internalPath);
    if (!entry) throw new Error(`资源不存在：${internalPath}`);
    return entry.async('uint8array');
  };

  return {
    meta: {
      title: title || fileName.replace(/\.epub$/i, ''),
      creator,
      fileName,
    },
    chapters,
    async loadChapterHtml(index: number) {
      for (const url of blobUrls) URL.revokeObjectURL(url);
      blobUrls.length = 0;

      const chapter = chapters[index];
      if (!chapter) throw new Error('章节不存在');
      const baseDir = chapter.path.includes('/') ? chapter.path.slice(0, chapter.path.lastIndexOf('/')) : '';
      const rawHtml = await readText(chapter.path);
      const segments = parseChapterHtml(rawHtml, baseDir);
      return renderSegments(segments, readBinary, blobUrls);
    },
    destroy() {
      for (const url of blobUrls) URL.revokeObjectURL(url);
      blobUrls.length = 0;
    },
  };
}

export async function openEpubNativeReader(file: File): Promise<EpubNativeSession> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b) {
    throw new Error('不是有效的 EPUB（ZIP）文件');
  }
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  return openEpubFromZip(zip, file.name);
}

/** 整书 HTML（滚动模式兜底） */
export async function buildEpubNativeScrollHtml(file: File, maxChapters = 48): Promise<string> {
  const session = await openEpubNativeReader(file);
  try {
    const parts: string[] = [
      `<div class="office-preview ebook-preview epub-native-scroll" data-faithful-ebook="1">`,
      `<header class="ebook-meta"><h2 class="ebook-title">${escapeHtml(session.meta.title)}</h2>`,
      session.meta.creator ? `<p class="ebook-author">${escapeHtml(session.meta.creator)}</p>` : '',
      `</header><div class="ebook-body">`,
    ];
    const limit = Math.min(session.chapters.length, maxChapters);
    for (let i = 0; i < limit; i += 1) {
      const ch = session.chapters[i];
      const body = await session.loadChapterHtml(i);
      parts.push(
        `<section class="ebook-chapter"><h3 class="ebook-chapter-title">${escapeHtml(ch.label)}</h3><div class="ebook-chapter-html">${body}</div></section>`,
      );
    }
    if (session.chapters.length > limit) {
      parts.push(`<p class="ebook-truncated office-warning">已预览前 ${limit} 章（共 ${session.chapters.length} 章）。</p>`);
    }
    parts.push('</div></div>');
    return parts.join('');
  } finally {
    session.destroy();
  }
}
