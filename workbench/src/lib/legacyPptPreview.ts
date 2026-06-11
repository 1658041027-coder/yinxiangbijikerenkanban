import { escapeHtml } from '@/lib/knowledgeFilePreview';
import { sniffZipDocumentKind } from '@/lib/ebookPreview';
import {
  distributeImagesToSlides,
  extractCfbEmbeddedImages,
  extractEmbeddedImagesFromBytes,
  renderPptSlidesHtml,
  wrapPptPreviewHtml,
  type PptSlidePreview,
} from '@/lib/pptPreviewShared';
function isDesktopRuntime() {
  return Boolean(window.workbench);
}

type LegacyPptShape = { clientTextbox?: { t?: string } };
type LegacyPptSlide = { drawing?: { groupShape?: LegacyPptShape[] } };
type LegacyPptDoc = { slideList?: LegacyPptSlide[] };
type LegacyPptPresentation = { slides?: LegacyPptSlide[]; docs?: LegacyPptDoc[] };

function slideText(slide: LegacyPptSlide) {
  const texts: string[] = [];
  for (const shape of slide.drawing?.groupShape || []) {
    const text = shape.clientTextbox?.t?.trim();
    if (text) texts.push(text);
  }
  return texts.join('\n').trim();
}

function collectLegacyPptSlides(pres: LegacyPptPresentation) {
  if (pres.slides?.length) return [...pres.slides];
  const fromDocs: LegacyPptSlide[] = [];
  for (const doc of pres.docs || []) {
    if (doc.slideList?.length) fromDocs.push(...doc.slideList);
  }
  return fromDocs;
}

function legacyPptFallback(fileName: string, detail?: string) {
  const extra = detail
    ? `<p>${escapeHtml(detail)}</p>`
    : '<p>未能解析幻灯片内容。若已安装 Microsoft PowerPoint，请使用<strong>桌面版</strong>打开；或在 PowerPoint 中另存为 <strong>.pptx</strong> 后重新导入。</p>';
  return wrapPptPreviewHtml(`<p>已导入 ${escapeHtml(fileName)}。</p>${extra}`);
}

async function buildLegacyPptPreviewFromBuffer(buffer: ArrayBuffer, fileName: string) {
  const [{ default: PPT }, CFB] = await Promise.all([
    import('ppt'),
    import('cfb'),
  ]);
  const bytes = new Uint8Array(buffer);
  const cfb = CFB.read(bytes, { type: 'array' });
  const pres = PPT.parse_pptcfb(cfb) as LegacyPptPresentation;
  const rawSlides = collectLegacyPptSlides(pres);

  const cfbImages = extractCfbEmbeddedImages(cfb);
  const fileImages = cfbImages.length ? cfbImages : extractEmbeddedImagesFromBytes(bytes);
  const slideCount = Math.max(rawSlides.length, 1);
  const imagesBySlide = distributeImagesToSlides(slideCount, fileImages);

  const slides: PptSlidePreview[] = Array.from({ length: slideCount }, (_, index) => ({
    text: rawSlides[index] ? slideText(rawSlides[index]) : '',
    images: imagesBySlide[index] || [],
  }));

  const hasContent = slides.some((s) => s.text || s.images.length);
  if (!hasContent) {
    return legacyPptFallback(fileName, '未提取到幻灯片文字或图片。');
  }

  return wrapPptPreviewHtml(renderPptSlidesHtml(slides));
}

/** 桌面版：通过 PowerPoint 转 pptx 后走与 pptx 相同的完整预览 */
async function buildLegacyPptViaDesktop(filePath: string, fileName: string) {
  const wb = window.workbench as {
    knowledge?: { previewFileHtml?: (path: string) => Promise<string> };
  };
  if (!wb?.knowledge?.previewFileHtml) return null;
  try {
    const html = await wb.knowledge.previewFileHtml(filePath);
    return html?.trim() ? html : null;
  } catch {
    return null;
  }
}

export async function buildLegacyPptPreviewHtml(file: File, filePathHint = '') {
  const zipKind = await sniffZipDocumentKind(file);
  if (zipKind === 'ooxml') {
    const { buildPptxPreviewHtml } = await import('@/lib/faithfulFilePreview');
    return buildPptxPreviewHtml(file);
  }

  if (isDesktopRuntime() && filePathHint && !filePathHint.startsWith('workbench-blob://') && !filePathHint.startsWith('data:')) {
    const desktopHtml = await buildLegacyPptViaDesktop(filePathHint, file.name);
    if (desktopHtml) return desktopHtml;
  }

  try {
    return await buildLegacyPptPreviewFromBuffer(await file.arrayBuffer(), file.name);
  } catch (err) {
    console.error('[legacy-ppt-preview] parse failed', err);
    return legacyPptFallback(file.name);
  }
}
