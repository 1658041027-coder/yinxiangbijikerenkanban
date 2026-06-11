import JSZip from 'jszip';
import { renderAsync, type Options } from 'docx-preview';

export type DocxPreviewLayout = 'pages' | 'flow';

export const DOCX_PREVIEW_OPTIONS: Partial<Options> = {
  className: 'docx',
  inWrapper: true,
  ignoreWidth: false,
  ignoreHeight: false,
  ignoreFonts: false,
  breakPages: true,
  ignoreLastRenderedPageBreak: true,
  useBase64URL: true,
  experimental: true,
  renderHeaders: true,
  renderFooters: true,
  renderFootnotes: true,
  renderEndnotes: true,
};

type MediaAsset = { path: string; url: string; size: number };

/** Word 自动编号时 w:t 里可能只有「人物：」，不含「一、」 */
const PERSON_SECTION_RE = /(?:一[、.．\s]*)?人物/;
const SCENE_SECTION_RE = /(?:二[、.．\s]*)?场景/;

function mimeForMediaPath(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() || '';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'bmp') return 'image/bmp';
  if (ext === 'svg') return 'image/svg+xml';
  return 'image/png';
}

function isBrowserDisplayableMedia(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() || '';
  return !['emf', 'wmf', 'x-emf', 'x-wmf'].includes(ext);
}

async function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function extractDocxMediaDataUrls(data: ArrayBuffer): Promise<MediaAsset[]> {
  const zip = await JSZip.loadAsync(data);
  const images: MediaAsset[] = [];
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir || !/^word\/media\//i.test(path)) continue;
    if (!isBrowserDisplayableMedia(path)) continue;
    const blob = await entry.async('blob');
    const url = await blobToDataUrl(new Blob([blob], { type: mimeForMediaPath(path) }));
    images.push({ path, url, size: blob.size });
  }
  return images.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}

async function extractDocxImagesViaMammoth(data: ArrayBuffer): Promise<string[]> {
  const mammoth = await import('mammoth');
  const result = await mammoth.default.convertToHtml(
    { arrayBuffer: data },
    {
      convertImage: mammoth.default.images.imgElement((image) =>
        image.read('base64').then((imageBuffer) => ({
          src: `data:${image.contentType};base64,${imageBuffer}`,
        })),
      ),
    },
  );
  const doc = new DOMParser().parseFromString(result.value || '', 'text/html');
  return Array.from(doc.querySelectorAll('img'))
    .map((img) => img.getAttribute('src') || '')
    .filter(Boolean);
}

function waitImage(img: HTMLImageElement) {
  if (img.complete) return Promise.resolve();
  return new Promise<void>((resolve) => {
    img.addEventListener('load', () => resolve(), { once: true });
    img.addEventListener('error', () => resolve(), { once: true });
  });
}

function isLoadedImage(img: HTMLImageElement) {
  return Boolean(img.src) && img.complete && img.naturalWidth > 0;
}

function repairSvgImages(root: HTMLElement, pool: string[]) {
  let index = 0;
  root.querySelectorAll('svg image, svg use').forEach((node) => {
    const href = node.getAttribute('href') || node.getAttribute('xlink:href');
    if (href && href !== 'null') return;
    const url = pool[index++];
    if (!url) return;
    node.setAttribute('href', url);
    node.setAttribute('xlink:href', url);
  });
}

function findHeadingAnchor(root: HTMLElement, pattern: RegExp) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent || '';
    if (!pattern.test(text)) continue;
    let el = walker.currentNode.parentElement;
    while (el && el !== root) {
      if (el.tagName === 'P' || el.tagName === 'H1' || el.tagName === 'H2' || el.tagName === 'H3') {
        return el;
      }
      el = el.parentElement;
    }
    return walker.currentNode.parentElement;
  }
  return null;
}

function collapseEmptyImageGaps(root: HTMLElement) {
  root.querySelectorAll('p').forEach((p) => {
    const text = (p.textContent || '').replace(/\s+/g, '');
    const imgs = Array.from(p.querySelectorAll('img'));
    const hasVisibleImg = imgs.some((img) => isLoadedImage(img));
    if (text || hasVisibleImg) return;

    const minHeight = Number.parseFloat(p.style.minHeight || '') || 0;
    if (minHeight < 120) return;

    p.style.minHeight = '0';
    p.style.height = 'auto';
    p.style.margin = '0';
    p.style.padding = '0';
    p.querySelectorAll('img:not([src]), img[src=""]').forEach((node) => node.remove());
  });
}

function createFallbackImageRow(urls: string[]) {
  const row = document.createElement('div');
  row.className = 'docx-fallback-image-row';
  urls.forEach((url) => {
    const cell = document.createElement('figure');
    cell.className = 'docx-fallback-image-cell';
    const img = document.createElement('img');
    img.src = url;
    img.loading = 'lazy';
    cell.appendChild(img);
    row.appendChild(cell);
  });
  return row;
}

function injectImageRow(anchor: HTMLElement, urls: string[]) {
  if (urls.length === 0) return;
  const next = anchor.nextElementSibling;
  if (next?.classList.contains('docx-fallback-image-row')) return;
  anchor.insertAdjacentElement('afterend', createFallbackImageRow(urls));
}

function isMediaVisible(root: HTMLElement, url: string) {
  return Array.from(root.querySelectorAll('img')).some(
    (img) => img.src === url && isLoadedImage(img),
  );
}

/** docx-preview 用 blob/data 等不同 src 表示同一张图时，按嵌入路径判断是否已展示 */
function collectUsedEmbedPaths(
  root: HTMLElement,
  orderedPaths: string[],
  allMedia: MediaAsset[],
  pathToUrl: Map<string, string>,
) {
  const used = new Set<string>();
  const loaded = Array.from(root.querySelectorAll('img')).filter((img) => isLoadedImage(img));

  for (const path of orderedPaths) {
    const url = pathToUrl.get(path);
    if (url && loaded.some((img) => img.src === url)) used.add(path);
  }

  const largeLoaded = loaded.filter(
    (img) => img.naturalWidth > 400 || img.naturalHeight > 300,
  );
  if (largeLoaded.length === 0) return used;

  const largestPath = [...orderedPaths].sort(
    (a, b) => (allMedia.find((m) => m.path === b)?.size ?? 0)
      - (allMedia.find((m) => m.path === a)?.size ?? 0),
  )[0];
  const largestSize = allMedia.find((m) => m.path === largestPath)?.size ?? 0;
  if (largestPath && largestSize > 400_000 && !used.has(largestPath)) {
    used.add(largestPath);
  }
  return used;
}

function poolExcludingUsedPaths(
  pool: string[],
  pathToUrl: Map<string, string>,
  usedPaths: Set<string>,
) {
  return pool.filter((url) => {
    const path = [...pathToUrl.entries()].find(([, u]) => u === url)?.[0];
    return !path || !usedPaths.has(path);
  });
}

/** 折叠标题后 docx-preview 留下的空白占位，避免挡住补全的横排图 */
function collapseGapsAfterHeading(heading: HTMLElement) {
  let el = heading.nextElementSibling;
  while (el) {
    if (el.classList.contains('docx-fallback-image-row')) {
      el = el.nextElementSibling;
      continue;
    }
    if (!(el instanceof HTMLElement)) break;
    const text = (el.textContent || '').replace(/\s+/g, '');
    if (text && SCENE_SECTION_RE.test(text)) break;
    if (text && /^[一二三四五六七八九十]+[、.．]/.test(text)) break;

    const hasVisibleImg = Array.from(el.querySelectorAll('img')).some((img) => isLoadedImage(img));
    if (!hasVisibleImg) {
      el.style.minHeight = '0';
      el.style.height = '0';
      el.style.margin = '0';
      el.style.padding = '0';
      el.style.overflow = 'hidden';
      if (!text) el.style.display = 'none';
    }
    el = el.nextElementSibling;
  }
}

/**
 * 「一、人物」类文档：按 Word 嵌入顺序在标题后补横排人像（不用文件体积猜测）
 */
function injectPortraitRowsOnly(
  root: HTMLElement,
  allMedia: MediaAsset[],
  orderedPaths: string[],
) {
  const personAnchor = findHeadingAnchor(root, PERSON_SECTION_RE);
  if (!personAnchor) return;

  const pathToUrl = new Map(allMedia.map((item) => [item.path, item.url]));
  const usedPaths = collectUsedEmbedPaths(root, orderedPaths, allMedia, pathToUrl);
  const portraitUrls = orderedPaths
    .slice(0, 3)
    .filter((path) => !usedPaths.has(path))
    .map((path) => pathToUrl.get(path))
    .filter((url): url is string => Boolean(url && !isMediaVisible(root, url)));

  if (portraitUrls.length > 0) {
    injectImageRow(personAnchor, portraitUrls);
    collapseGapsAfterHeading(personAnchor);
  }
  /* 场景大图通常已由 docx-preview 渲染，勿在「场景」标题后再插一张（易与 blob/data 不同 src 重复） */
}

/** 同一张场景大图被渲染两次时，保留文中最先出现的一张（仅按相同 src 去重） */
function hideDuplicateLargeImages(root: HTMLElement) {
  const seenSrc = new Set<string>();
  const large = Array.from(root.querySelectorAll('img'))
    .filter((img) => isLoadedImage(img))
    .filter((img) => img.naturalWidth > 400 || img.naturalHeight > 300);

  large.sort((a, b) => {
    const pos = a.compareDocumentPosition(b);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });

  for (const img of large) {
    const src = img.src;
    if (!src || seenSrc.has(src)) {
      if (img.closest('.docx-fallback-image-row')) continue;
      const host = img.closest('p, div, span');
      if (host instanceof HTMLElement && !host.closest('.docx-fallback-image-row')) {
        host.style.display = 'none';
      } else {
        img.style.display = 'none';
      }
      continue;
    }
    seenSrc.add(src);
  }
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

type DocxImageAnchor = { path: string; label?: string };

/** 解析「标题/说明文字 + 配图」顺序，便于 UI 截图类文档补图 */
async function parseDocxImageLabelAnchors(archive: ArrayBuffer): Promise<DocxImageAnchor[]> {
  const zip = await JSZip.loadAsync(archive);
  const relsEntry = zip.file('word/_rels/document.xml.rels');
  const docEntry = zip.file('word/document.xml');
  if (!relsEntry || !docEntry) return [];

  const rels = await relsEntry.async('text');
  const doc = await docEntry.async('text');
  const ridToPath = new Map<string, string>();
  for (const relMatch of rels.matchAll(/Id="([^"]+)"[^>]*Target="media\/([^"]+)"/g)) {
    ridToPath.set(relMatch[1], `word/media/${relMatch[2]}`);
  }

  const anchors: DocxImageAnchor[] = [];
  let pendingLabel = '';
  for (const chunk of doc.split(/<w:p[\s>]/).slice(1)) {
    const text = [...chunk.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('').trim();
    const embeds = [...chunk.matchAll(/r:embed="([^"]+)"/g)]
      .map((m) => ridToPath.get(m[1]))
      .filter((path): path is string => Boolean(path));

    if (text && embeds.length === 0) {
      pendingLabel = text;
      continue;
    }
    for (const path of embeds) {
      anchors.push({ path, label: text || pendingLabel || undefined });
      pendingLabel = '';
    }
    if (text && embeds.length > 0 && text !== pendingLabel) {
      pendingLabel = '';
    }
  }
  return anchors;
}

function injectMissingImagesByLabelAnchors(
  root: HTMLElement,
  anchors: DocxImageAnchor[],
  pathToUrl: Map<string, string>,
) {
  for (const { path, label } of anchors) {
    const url = pathToUrl.get(path);
    if (!url || isMediaVisible(root, url)) continue;

    let anchor: HTMLElement | null = null;
    if (label) {
      const pattern = new RegExp(escapeRegExp(label));
      anchor = findHeadingAnchor(root, pattern);
    }
    if (!anchor) {
      anchor = root.querySelector('section.docx article')
        ?? root.querySelector('article')
        ?? root;
    }

    const figure = document.createElement('figure');
    figure.className = 'docx-injected-image';
    const img = document.createElement('img');
    img.src = url;
    img.loading = 'lazy';
    figure.appendChild(img);

    if (label && anchor !== root && anchor.textContent?.includes(label)) {
      anchor.insertAdjacentElement('afterend', figure);
    } else {
      anchor.appendChild(figure);
    }
  }
}

/** 按 document.xml 中 r:embed 出现顺序排列（与 Word 正文一致，非文件名排序） */
async function parseDocxEmbeddedMediaPaths(archive: ArrayBuffer): Promise<string[]> {
  const zip = await JSZip.loadAsync(archive);
  const relsEntry = zip.file('word/_rels/document.xml.rels');
  const docEntry = zip.file('word/document.xml');
  if (!relsEntry || !docEntry) return [];

  const rels = await relsEntry.async('text');
  const doc = await docEntry.async('text');
  const ridToPath = new Map<string, string>();
  const relPattern = /Id="([^"]+)"[^>]*Target="media\/([^"]+)"/g;
  let relMatch: RegExpExecArray | null;
  while ((relMatch = relPattern.exec(rels)) !== null) {
    ridToPath.set(relMatch[1], `word/media/${relMatch[2]}`);
  }

  const order: string[] = [];
  const embedPattern = /r:embed="([^"]+)"/g;
  let embedMatch: RegExpExecArray | null;
  while ((embedMatch = embedPattern.exec(doc)) !== null) {
    const path = ridToPath.get(embedMatch[1]);
    if (path && !order.includes(path)) order.push(path);
  }
  return order;
}

function isImagePlaceholder(el: HTMLElement) {
  const text = (el.textContent || '').replace(/\s+/g, '');
  if (text) return false;
  const imgs = Array.from(el.querySelectorAll('img'));
  if (imgs.some((img) => isLoadedImage(img))) return false;
  if (imgs.length > 0) return true;
  const minHeight = Number.parseFloat(el.style.minHeight || '') || 0;
  const height = Number.parseFloat(el.style.height || '') || 0;
  const width = Number.parseFloat(el.style.width || '') || 0;
  if (minHeight >= 80 || height >= 80 || (width >= 80 && height >= 40)) return true;
  const pos = el.style.position;
  return (pos === 'absolute' || pos === 'fixed') && imgs.length === 0
    && (width > 0 || height > 0 || minHeight > 0);
}

function sortByDocumentOrder(nodes: HTMLElement[]) {
  return [...nodes].sort((a, b) => {
    const pos = a.compareDocumentPosition(b);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });
}

function imagePlaceholderPriority(host: HTMLElement) {
  const hasBrokenImg = Array.from(host.querySelectorAll('img')).some((img) => !isLoadedImage(img));
  const isAbs = host.style.position === 'absolute' || host.style.position === 'fixed';
  if (hasBrokenImg && isAbs) return 0;
  if (hasBrokenImg) return 1;
  if (isAbs) return 2;
  return 3;
}

/** 隐藏浮动锚点留下的空壳（已有 src 的 img 不隐藏，避免误杀待加载的锚点图） */
function hideEmptyFloatingShells(root: HTMLElement) {
  root.querySelectorAll('section.docx article div, section.docx article span').forEach((node) => {
    if (!(node instanceof HTMLElement)) return;
    const pos = node.style.position;
    if (pos !== 'absolute' && pos !== 'fixed') return;
    const text = (node.textContent || '').replace(/\s+/g, '');
    const hasVisibleImg = Array.from(node.querySelectorAll('img')).some((img) => isLoadedImage(img));
    const hasImgSrc = Array.from(node.querySelectorAll('img')).some(
      (img) => Boolean(img.src) && img.src !== '',
    );
    if (!text && !hasVisibleImg && !hasImgSrc) node.style.display = 'none';
  });
}

/** 在 Word 原有占位段落/浮动容器内补图，不额外插入横排块 */
function repairImagesInPlace(root: HTMLElement, pool: string[]) {
  let index = 0;
  const article = root.querySelector('section.docx article')
    ?? root.querySelector('article')
    ?? root;

  const candidates = Array.from(
    article.querySelectorAll('p, div, span'),
  ).filter((node): node is HTMLElement => node instanceof HTMLElement && isImagePlaceholder(node));

  const hosts = candidates.filter(
    (host) => !candidates.some((other) => other !== host && host.contains(other)),
  );
  const orderedHosts = sortByDocumentOrder(hosts).sort(
    (a, b) => imagePlaceholderPriority(a) - imagePlaceholderPriority(b),
  );

  for (const host of orderedHosts) {
    const url = pool[index++];
    if (!url) break;
    let img = host.querySelector('img');
    if (!img) {
      img = document.createElement('img');
      host.appendChild(img);
    }
    if (!isLoadedImage(img)) img.src = url;
  }
}

function detectLayoutMode(root: HTMLElement, allMedia: MediaAsset[]): DocxPreviewLayout {
  const hasPortraitSection = Boolean(findHeadingAnchor(root, PERSON_SECTION_RE));
  if (hasPortraitSection) return 'pages';

  const loaded = Array.from(root.querySelectorAll('img')).filter((img) => isLoadedImage(img));
  const largeCount = loaded.filter(
    (img) => img.naturalWidth > 520 || img.naturalHeight > 520,
  ).length;

  /* UI 截图/多图说明文档：用流式避免按页模式下绝对定位被裁切 */
  if (allMedia.length >= 6) return 'flow';

  /* 仅多张大图可能重叠时用流式；文首多张小图/并排锚点保持按页，避免 flatten 破坏版式 */
  if (largeCount >= 2) return 'flow';
  if (loaded.length >= 10 && largeCount >= 1) return 'flow';
  return 'pages';
}

/** 大图/多图文档：取消绝对定位，按流式从上到下排，避免互相遮挡 */
function flattenFloatingLayout(root: HTMLElement) {
  root.querySelectorAll('.docx-fallback-image-row').forEach((el) => el.remove());

  root.querySelectorAll('section.docx article [style*="position"]').forEach((node) => {
    if (!(node instanceof HTMLElement)) return;
    const pos = node.style.position;
    if (pos === 'absolute' || pos === 'fixed') {
      node.style.position = 'relative';
      node.style.left = 'auto';
      node.style.top = 'auto';
      node.style.right = 'auto';
      node.style.bottom = 'auto';
      node.style.display = 'block';
      node.style.clear = 'both';
      node.style.width = 'auto';
      node.style.maxWidth = '100%';
      node.style.height = 'auto';
      node.style.zIndex = 'auto';
    }
  });

  root.querySelectorAll('section.docx article img').forEach((img) => {
    const width = img.style.width;
    const height = img.style.height;
    img.style.position = 'static';
    img.style.left = 'auto';
    img.style.top = 'auto';
    img.style.transform = 'none';
    img.style.display = 'block';
    img.style.margin = '12px auto';
    img.style.clear = 'both';
    img.style.zIndex = 'auto';
    /* 保留 Word 里设置的宽高，仅限制不超出预览区 */
    img.style.maxWidth = '100%';
    if (width && width !== 'auto' && width !== '0px') {
      img.style.width = width;
    } else {
      img.style.width = 'auto';
    }
    if (height && height !== 'auto' && height !== '0px') {
      img.style.height = height;
    } else {
      img.style.height = 'auto';
    }
  });
}

function applyLayoutClass(bodyContainer: HTMLElement, mode: DocxPreviewLayout) {
  bodyContainer.classList.toggle('knowledge-word-body--pages', mode === 'pages');
  bodyContainer.classList.toggle('knowledge-word-body--flow', mode === 'flow');
}

/** docx-preview 对部分浮动/并排图片会留空白，从 docx 压缩包补全未显示的图片 */
export async function repairDocxPreviewMedia(
  root: HTMLElement,
  archive: ArrayBuffer,
): Promise<DocxPreviewLayout> {
  const allMedia = await extractDocxMediaDataUrls(archive);
  const imgs = Array.from(root.querySelectorAll('img'));
  await Promise.all(imgs.map((img) => waitImage(img)));

  const brokenImgs = imgs.filter((img) => !isLoadedImage(img));
  const usedSrc = new Set(
    imgs.filter((img) => isLoadedImage(img)).map((img) => img.src),
  );

  const [orderedPaths, labelAnchors] = await Promise.all([
    parseDocxEmbeddedMediaPaths(archive),
    parseDocxImageLabelAnchors(archive),
  ]);
  const pathToUrl = new Map(allMedia.map((item) => [item.path, item.url]));
  let usedPaths = collectUsedEmbedPaths(root, orderedPaths, allMedia, pathToUrl);

  const orderedUrls = orderedPaths
    .map((path) => pathToUrl.get(path))
    .filter((url): url is string => Boolean(url && !usedSrc.has(url)));
  const restUrls = allMedia
    .map((item) => item.url)
    .filter((url) => !usedSrc.has(url) && !orderedUrls.includes(url));
  let pool = poolExcludingUsedPaths([...orderedUrls, ...restUrls], pathToUrl, usedPaths);

  if (pool.length < brokenImgs.length) {
    const mammothUrls = (await extractDocxImagesViaMammoth(archive))
      .filter((url) => !usedSrc.has(url) && !pool.includes(url));
    pool = [...pool, ...mammothUrls];
  }

  repairSvgImages(root, pool);
  let poolIndex = 0;
  brokenImgs.forEach((img) => {
    while (poolIndex < pool.length) {
      const url = pool[poolIndex++];
      const path = [...pathToUrl.entries()].find(([, u]) => u === url)?.[0];
      if (path && usedPaths.has(path)) continue;
      if (url) {
        img.src = url;
        if (path) usedPaths.add(path);
      }
      break;
    }
  });
  await Promise.all(brokenImgs.map((img) => waitImage(img)));

  usedPaths = collectUsedEmbedPaths(root, orderedPaths, allMedia, pathToUrl);
  const usedAfterBroken = new Set(
    Array.from(root.querySelectorAll('img'))
      .filter((img) => isLoadedImage(img))
      .map((img) => img.src),
  );
  const remainingPool = poolExcludingUsedPaths(
    pool.filter((url) => !usedAfterBroken.has(url)),
    pathToUrl,
    usedPaths,
  );
  repairImagesInPlace(root, remainingPool);
  injectMissingImagesByLabelAnchors(root, labelAnchors, pathToUrl);
  await Promise.all(
    Array.from(root.querySelectorAll('img'))
      .filter((img) => !img.complete)
      .map((img) => waitImage(img)),
  );

  const mode = detectLayoutMode(root, allMedia);
  applyLayoutClass(root, mode);

  if (mode === 'flow') {
    flattenFloatingLayout(root);
  } else {
    collapseEmptyImageGaps(root);
    hideEmptyFloatingShells(root);
    injectPortraitRowsOnly(root, allMedia, orderedPaths);
  }

  hideDuplicateLargeImages(root);
  return mode;
}

export async function renderDocxIntoContainers(
  data: Blob | ArrayBuffer | Uint8Array,
  bodyContainer: HTMLElement,
  styleContainer: HTMLElement,
): Promise<DocxPreviewLayout> {
  bodyContainer.replaceChildren();
  styleContainer.replaceChildren();
  bodyContainer.classList.remove('knowledge-word-body--pages', 'knowledge-word-body--flow');

  const buffer = data instanceof ArrayBuffer
    ? data
    : data instanceof Uint8Array
      ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
      : await data.arrayBuffer();

  await renderAsync(buffer, bodyContainer, styleContainer, DOCX_PREVIEW_OPTIONS);
  return repairDocxPreviewMedia(bodyContainer, buffer);
}
