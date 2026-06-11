import JSZip from 'jszip';
import mammoth from 'mammoth';
import { escapeHtml, getFileExt } from '@/lib/knowledgeFilePreview';
import {
  renderPptSlidesHtml,
  wrapPptPreviewHtml,
  type PptSlidePreview,
} from '@/lib/pptPreviewShared';

export { getFileExt };

/** 统一 PPT / PPTX 预览 */
export async function buildPptPreviewHtml(file: File, filePathHint = '') {
  const ext = getFileExt(file.name);
  if (ext === '.pptx') return buildPptxPreviewHtml(file);
  if (ext === '.ppt') {
    const { buildLegacyPptPreviewHtml } = await import('@/lib/legacyPptPreview');
    return buildLegacyPptPreviewHtml(file, filePathHint);
  }
  return '<div class="office-preview"><p>不支持的演示文稿格式。</p></div>';
}

const MAMMOTH_STYLE_OPTIONS = {
  includeDefaultStyleMap: true,
  includeEmbeddedStyleMap: true,
  convertImage: mammoth.images.imgElement((image) =>
    image.read('base64').then((imageBuffer) => ({
      src: `data:${image.contentType};base64,${imageBuffer}`,
    })),
  ),
};

export async function extractDocxPlainText(file: File) {
  try {
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return result.value || '';
  } catch {
    return '';
  }
}

export async function buildFaithfulDocxHtml(file: File) {
  try {
    const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, MAMMOTH_STYLE_OPTIONS);
    return `<div class="office-preview word-preview">${result.value || '<p>未提取到正文。</p>'}</div>`;
  } catch {
    return '<div class="office-preview"><p>Word 文件解析失败。</p></div>';
  }
}

export async function buildTextPreviewHtml(file: File, ext: string) {
  const text = await readFileAsText(file);
  if (ext === '.csv' || ext === '.tsv') {
    return textTablePreview(text, ext === '.tsv' ? '\t' : ',');
  }
  if (ext === '.json') {
    let formatted = text;
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      /* keep raw */
    }
    return `<pre class="editor-text-preview editor-text-preview--code">${escapeHtml(formatted)}</pre>`;
  }
  return `<pre class="editor-text-preview">${escapeHtml(text)}</pre>`;
}

export async function buildPptxPreviewHtml(file: File) {
  try {
    const { buildPptxLayoutPreviewHtml } = await import('@/lib/pptxLayoutPreview');
    return await buildPptxLayoutPreviewHtml(file);
  } catch (err) {
    console.warn('[pptx-preview] layout render failed, fallback to stacked', err);
    return buildPptxStackedPreviewHtml(file);
  }
}

/** 降级：文字与图片上下堆叠（不保留版式坐标） */
async function buildPptxStackedPreviewHtml(file: File) {
  try {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const slideFiles = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((a, b) => Number(a.match(/slide(\d+)\.xml/)?.[1] || 0) - Number(b.match(/slide(\d+)\.xml/)?.[1] || 0));

    const slides: PptSlidePreview[] = await Promise.all(slideFiles.map(async (name) => {
      const xml = await zip.file(name)?.async('text');
      const text = extractPptText(xml || '');
      const relName = name.replace('slides/slide', 'slides/_rels/slide').replace('.xml', '.xml.rels');
      const relXml = await zip.file(relName)?.async('text');
      const images = await extractPptSlideImages(zip, relXml || '');
      return { text, images };
    }));

    return wrapPptPreviewHtml(renderPptSlidesHtml(slides));
  } catch {
    return '<div class="office-preview"><p>PPT 文件解析失败。</p></div>';
  }
}

function textTablePreview(text: string, delimiter: string) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) return '<pre class="editor-text-preview"></pre>';
  const rows = lines.map((line) => splitDelimitedLine(line, delimiter));
  const body = rows
    .map((cells, rowIndex) => {
      const tag = rowIndex === 0 ? 'th' : 'td';
      return `<tr>${cells.map((cell) => `<${tag}>${escapeHtml(cell)}</${tag}>`).join('')}</tr>`;
    })
    .join('');
  return `<div class="office-preview csv-preview"><div class="excel-table-wrap"><table class="excel-preview-table">${body}</table></div></div>`;
}

function splitDelimitedLine(line: string, delimiter: string) {
  if (delimiter !== ',') return line.split(delimiter);
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      cells.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current);
  return cells;
}

async function extractPptSlideImages(zip: JSZip, relXml: string) {
  if (!relXml) return [] as string[];
  const doc = new DOMParser().parseFromString(relXml, 'application/xml');
  const targets = Array.from(doc.getElementsByTagName('Relationship'))
    .map((node) => node.getAttribute('Target') || '')
    .filter((target) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(target));

  const images: string[] = [];
  for (const target of targets) {
    const normalized = target.replace(/^\.\.\//, 'ppt/');
    const file = zip.file(normalized) || zip.file(`ppt/${target.replace(/^\.\.\/media\//, 'media/')}`);
    if (!file) continue;
    const base64 = await file.async('base64');
    const ext = normalized.split('.').pop()?.toLowerCase() || 'png';
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/png';
    images.push(`data:${mime};base64,${base64}`);
  }
  return images;
}

function extractPptText(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const nodes = Array.from(doc.getElementsByTagName('a:t'));
  return nodes.map((node) => node.textContent || '').filter(Boolean).join('\n');
}

function readFileAsText(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file, 'utf-8');
  });
}
