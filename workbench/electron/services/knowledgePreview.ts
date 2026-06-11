import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';

const MAMMOTH_STYLE_OPTIONS = {
  includeDefaultStyleMap: true,
  includeEmbeddedStyleMap: true,
  convertImage: mammoth.images.imgElement((image) =>
    image.read('base64').then((imageBuffer) => ({
      src: `data:${image.contentType};base64,${imageBuffer}`,
    })),
  ),
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatSheetCell(value: string | number | Date) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '');
}

async function extractPptSlideImages(zip: JSZip, relXml: string) {
  if (!relXml) return [] as string[];
  const targets: string[] = [];
  const re = /Target="([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(relXml)) !== null) {
    if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(match[1])) targets.push(match[1]);
  }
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
  const parts: string[] = [];
  const re = /<a:t[^>]*>([^<]*)<\/a:t>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    if (match[1]) parts.push(match[1]);
  }
  return parts.join('\n');
}

async function spreadsheetToSearchHtml(buf: Buffer, fileName: string) {
  try {
    const workbook = XLSX.read(buf, { type: 'buffer', cellDates: true });
    const text = workbook.SheetNames.map((name) => {
      const sheet = workbook.Sheets[name];
      const rows = XLSX.utils.sheet_to_json<Array<string | number | Date>>(sheet, { header: 1, defval: '' });
      return rows.map((row) => row.map((cell) => formatSheetCell(cell)).join('\t')).join('\n');
    }).join('\n\n');
    return `<div class="office-preview excel-preview" data-faithful-excel="1"><pre class="excel-search-text">${escapeHtml(text.slice(0, 50000))}</pre></div>`;
  } catch {
    return `<div class="office-preview"><p>Excel 文件 ${escapeHtml(fileName)} 解析失败。</p></div>`;
  }
}

async function docxToHtml(buf: Buffer) {
  try {
    const result = await mammoth.convertToHtml({ buffer: buf }, MAMMOTH_STYLE_OPTIONS);
    return `<div class="office-preview word-preview">${result.value || '<p>未提取到正文。</p>'}</div>`;
  } catch {
    return `<div class="office-preview"><p>Word 文件解析失败。</p></div>`;
  }
}

export async function pptxBufferToHtml(buf: Buffer) {
  try {
    const zip = await JSZip.loadAsync(buf);
    const slideFiles = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((a, b) => Number(a.match(/slide(\d+)\.xml/)?.[1] || 0) - Number(b.match(/slide(\d+)\.xml/)?.[1] || 0));
    const slides = await Promise.all(slideFiles.map(async (name, index) => {
      const xml = await zip.file(name)?.async('text');
      const text = extractPptText(xml || '');
      const relName = name.replace('slides/slide', 'slides/_rels/slide').replace('.xml', '.xml.rels');
      const relXml = await zip.file(relName)?.async('text');
      const images = await extractPptSlideImages(zip, relXml || '');
      const imageHtml = images.length
        ? `<div class="ppt-slide-media">${images.map((src) => `<img src="${src}" alt="" />`).join('')}</div>`
        : '';
      return `<section class="ppt-slide"><h4>第 ${index + 1} 页</h4>${imageHtml}${text ? `<div class="ppt-slide-text">${escapeHtml(text).replace(/\n/g, '<br />')}</div>` : '<p>（本页无文字）</p>'}</section>`;
    }));
    return `<div class="office-preview ppt-preview" data-ppt-preview-v2="1">${slides.join('') || '<p>未提取到幻灯片内容。</p>'}</div>`;
  } catch {
    return `<div class="office-preview"><p>PPT 文件解析失败。</p></div>`;
  }
}

const EBOOK_PREVIEW_STUB =
  '<div class="office-preview ebook-preview" data-faithful-ebook="1"></div>';

const EBOOK_EXTS = ['.epub', '.mobi', '.azw3', '.azw', '.kf8'];

export async function buildFilePreviewHtml(filePath: string): Promise<string> {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath);

  if (EBOOK_EXTS.includes(ext)) {
    return EBOOK_PREVIEW_STUB;
  }

  const buf = fs.readFileSync(filePath);
  if (['.txt', '.md', '.json', '.csv', '.tsv'].includes(ext)) {
    return `<pre class="editor-text-preview">${escapeHtml(buf.toString('utf-8'))}</pre>`;
  }
  if (['.xlsx', '.xls'].includes(ext)) return spreadsheetToSearchHtml(buf, base);
  if (ext === '.pdf') return '<div data-faithful-pdf="1" hidden></div>';
  if (ext === '.docx') return '<div data-faithful-word="1" hidden></div>';
  if (ext === '.pptx') return pptxBufferToHtml(buf);
  if (ext === '.ppt') {
    const { legacyPptFileToHtml } = await import('./legacyPptPreview.js');
    return legacyPptFileToHtml(filePath, base);
  }
  if (ext === '.doc') {
    return `<div class="office-preview"><p>已导入 ${escapeHtml(base)}。</p><p>旧版 DOC 格式请替换为 docx 以获得更好预览。</p></div>`;
  }
  return `<div class="office-preview"><p>已导入 ${escapeHtml(base)}。</p></div>`;
}
