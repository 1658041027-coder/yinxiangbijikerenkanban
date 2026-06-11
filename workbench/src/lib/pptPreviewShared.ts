import { escapeHtml } from '@/lib/knowledgeFilePreview';

export type PptSlidePreview = { text: string; images: string[] };

export function bufferToDataUrl(bytes: Uint8Array, mime: string) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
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

/** 从二进制流中扫描嵌入的 PNG/JPEG（旧版 PPT 图片常散落在 OLE 各流中） */
export function extractEmbeddedImagesFromBytes(bytes: Uint8Array) {
  const images: string[] = [];
  const seen = new Set<string>();
  let pos = 0;
  while (pos < bytes.length - 24) {
    if (bytes[pos] === 0x89 && bytes[pos + 1] === 0x50 && bytes[pos + 2] === 0x4e && bytes[pos + 3] === 0x47) {
      const end = findPngEnd(bytes, pos);
      const slice = bytes.slice(pos, end);
      if (slice.length > 200) {
        const url = bufferToDataUrl(slice, 'image/png');
        if (!seen.has(url)) {
          seen.add(url);
          images.push(url);
        }
      }
      pos = Math.max(end, pos + 1);
      continue;
    }
    if (bytes[pos] === 0xff && bytes[pos + 1] === 0xd8) {
      const end = findJpegEnd(bytes, pos);
      const slice = bytes.slice(pos, end);
      if (slice.length > 200) {
        const url = bufferToDataUrl(slice, 'image/jpeg');
        if (!seen.has(url)) {
          seen.add(url);
          images.push(url);
        }
      }
      pos = Math.max(end, pos + 1);
      continue;
    }
    pos += 1;
  }
  return images;
}

export function extractCfbEmbeddedImages(cfb: { FileIndex?: Array<{ content?: Uint8Array }> }) {
  const all: string[] = [];
  const seen = new Set<string>();
  for (const entry of cfb.FileIndex || []) {
    if (!entry?.content?.length) continue;
    for (const url of extractEmbeddedImagesFromBytes(entry.content)) {
      if (!seen.has(url)) {
        seen.add(url);
        all.push(url);
      }
    }
  }
  return all;
}

export function distributeImagesToSlides(slideCount: number, images: string[]) {
  const perSlide: string[][] = Array.from({ length: slideCount }, () => []);
  if (!slideCount || !images.length) return perSlide;
  images.forEach((img, idx) => {
    perSlide[idx % slideCount].push(img);
  });
  return perSlide;
}

export function renderPptSlidesHtml(slides: PptSlidePreview[]) {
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

export function wrapPptPreviewHtml(body: string) {
  return `<div class="office-preview ppt-preview" data-ppt-preview-v2="1">${body}</div>`;
}
