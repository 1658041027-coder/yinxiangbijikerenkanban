import fs from 'fs';
import * as CFB from 'cfb';
import PPT from 'ppt';
import { pptxBufferToHtml } from './knowledgePreview.js';
import { convertPptToPptxBuffer } from './pptConvert.js';

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

type LegacyPptShape = { clientTextbox?: { t?: string } };
type LegacyPptSlide = { drawing?: { groupShape?: LegacyPptShape[] } };
type LegacyPptDoc = { slideList?: LegacyPptSlide[] };
type LegacyPptPresentation = { slides?: LegacyPptSlide[]; docs?: LegacyPptDoc[] };

function bufferToDataUrl(bytes: Uint8Array, mime: string) {
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}

function findJpegEnd(bytes: Uint8Array, start: number) {
  for (let i = start + 2; i < bytes.length - 1; i += 1) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) return i + 2;
  }
  return bytes.length;
}

function findPngEnd(bytes: Uint8Array, start: number) {
  for (let i = start + 8; i < bytes.length - 12; i += 1) {
    if (bytes[i] === 0x49 && bytes[i + 1] === 0x45 && bytes[i + 2] === 0x4e && bytes[i + 3] === 0x44) {
      return i + 8;
    }
  }
  return bytes.length;
}

function extractEmbeddedImagesFromBytes(bytes: Uint8Array) {
  const images: string[] = [];
  const seen = new Set<string>();
  let pos = 0;
  while (pos < bytes.length - 24) {
    if (bytes[pos] === 0x89 && bytes[pos + 1] === 0x50 && bytes[pos + 2] === 0x4e && bytes[pos + 3] === 0x47) {
      const end = findPngEnd(bytes, pos);
      const slice = bytes.slice(pos, end);
      if (slice.length > 200) {
        const url = bufferToDataUrl(slice, 'image/png');
        if (!seen.has(url)) { seen.add(url); images.push(url); }
      }
      pos = Math.max(end, pos + 1);
      continue;
    }
    if (bytes[pos] === 0xff && bytes[pos + 1] === 0xd8) {
      const end = findJpegEnd(bytes, pos);
      const slice = bytes.slice(pos, end);
      if (slice.length > 200) {
        const url = bufferToDataUrl(slice, 'image/jpeg');
        if (!seen.has(url)) { seen.add(url); images.push(url); }
      }
      pos = Math.max(end, pos + 1);
      continue;
    }
    pos += 1;
  }
  return images;
}

function entryBytes(content: unknown) {
  if (!content) return null;
  if (content instanceof Uint8Array) return content;
  if (Array.isArray(content)) return Uint8Array.from(content);
  return null;
}

function extractCfbEmbeddedImages(cfb: CFB.CFB$Container) {
  const all: string[] = [];
  const seen = new Set<string>();
  for (const entry of cfb.FileIndex || []) {
    const bytes = entryBytes(entry?.content);
    if (!bytes?.length) continue;
    for (const url of extractEmbeddedImagesFromBytes(bytes)) {
      if (!seen.has(url)) { seen.add(url); all.push(url); }
    }
  }
  return all;
}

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

function distributeImages(slideCount: number, images: string[]) {
  const perSlide: string[][] = Array.from({ length: slideCount }, () => []);
  images.forEach((img, idx) => { perSlide[idx % slideCount].push(img); });
  return perSlide;
}

function renderSlides(slides: Array<{ text: string; images: string[] }>) {
  if (!slides.length) return '<p>未提取到幻灯片内容。</p>';
  return slides.map((slide, index) => {
    const imageHtml = slide.images.length
      ? `<div class="ppt-slide-media">${slide.images.map((src) => `<img src="${src}" alt="" />`).join('')}</div>`
      : '';
    const textHtml = slide.text
      ? `<div class="ppt-slide-text">${escapeHtml(slide.text).replace(/\n/g, '<br />')}</div>`
      : (!slide.images.length ? '<p>（本页无文字）</p>' : '');
    return `<section class="ppt-slide"><h4>第 ${index + 1} 页</h4>${imageHtml}${textHtml}</section>`;
  }).join('');
}

function legacyPptBufferToHtml(buf: Buffer, fileName: string) {
  const cfb = CFB.read(buf, { type: 'buffer' });
  const pres = (PPT as { parse_pptcfb(cfb: unknown): LegacyPptPresentation }).parse_pptcfb(cfb);
  const rawSlides = collectLegacyPptSlides(pres);
  const fileImages = extractCfbEmbeddedImages(cfb);
  const fallbackImages = fileImages.length ? fileImages : extractEmbeddedImagesFromBytes(buf);
  const slideCount = Math.max(rawSlides.length, 1);
  const imagesBySlide = distributeImages(slideCount, fallbackImages);
  const slides = Array.from({ length: slideCount }, (_, index) => ({
    text: rawSlides[index] ? slideText(rawSlides[index]) : '',
    images: imagesBySlide[index] || [],
  }));
  const hasContent = slides.some((s) => s.text || s.images.length);
  if (!hasContent) {
    return `<div class="office-preview ppt-preview"><p>已导入 ${escapeHtml(fileName)}。</p><p>未提取到幻灯片内容。</p></div>`;
  }
  return `<div class="office-preview ppt-preview" data-ppt-preview-v2="1">${renderSlides(slides)}</div>`;
}

export async function legacyPptFileToHtml(filePath: string, fileName: string) {
  const converted = await convertPptToPptxBuffer(filePath);
  if (converted) {
    try {
      return pptxBufferToHtml(converted);
    } catch {
      /* fallback to binary parser */
    }
  }
  try {
    return legacyPptBufferToHtml(fs.readFileSync(filePath), fileName);
  } catch {
    return `<div class="office-preview"><p>已导入 ${escapeHtml(fileName)}。</p><p>旧版 PPT 解析失败，请另存为 pptx 后重试。</p></div>`;
  }
}
