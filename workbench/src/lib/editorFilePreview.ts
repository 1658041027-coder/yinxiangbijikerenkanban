import { buildExcelHtmlFromFile } from '@/lib/excelFortune';
import {
  buildFaithfulDocxHtml,
  buildPptPreviewHtml,
  buildTextPreviewHtml,
  getFileExt,
} from '@/lib/faithfulFilePreview';
import { escapeHtml } from '@/lib/knowledgeFilePreview';

const PREVIEWABLE_EXTS = new Set([
  '.pdf',
  '.txt',
  '.md',
  '.json',
  '.csv',
  '.tsv',
  '.xlsx',
  '.xls',
  '.docx',
  '.pptx',
  '.doc',
  '.ppt',
]);

const MAX_PREVIEW_BYTES = 20 * 1024 * 1024;

export type FilePreviewBlockAttrs = {
  fileName: string;
  fileSize: string;
  fileExt: string;
  previewMode: 'pdf' | 'html' | 'excel' | 'download';
  src: string;
  previewHtml: string;
};

export function canPreviewFileInEditor(file: File) {
  if (file.size > MAX_PREVIEW_BYTES) return false;
  const ext = getFileExt(file.name);
  if (ext === '.pdf' || file.type === 'application/pdf') return true;
  return PREVIEWABLE_EXTS.has(ext);
}

export function fileTypeIcon(fileName: string) {
  const ext = getFileExt(fileName);
  if (ext === '.pdf') return '📕';
  if (['.xlsx', '.xls', '.csv', '.tsv'].includes(ext)) return '📊';
  if (['.docx', '.doc'].includes(ext)) return '📝';
  if (['.pptx', '.ppt'].includes(ext)) return '📽️';
  if (['.txt', '.md', '.json'].includes(ext)) return '📃';
  if (['.zip', '.rar', '.7z'].includes(ext)) return '🗜️';
  return '📄';
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function baseFileAttrs(file: File) {
  return {
    fileName: file.name,
    fileSize: formatFileSize(file.size),
    fileExt: getFileExt(file.name),
  };
}

export async function buildEditorFilePreviewAttrs(file: File): Promise<FilePreviewBlockAttrs> {
  const base = baseFileAttrs(file);
  const src = await readFileAsDataUrl(file);
  const ext = getFileExt(file.name);

  if (ext === '.pdf' || file.type === 'application/pdf') {
    return { ...base, previewMode: 'pdf', src, previewHtml: '' };
  }
  if (['.xlsx', '.xls'].includes(ext)) {
    return { ...base, previewMode: 'excel', src, previewHtml: await buildExcelHtmlFromFile(file) };
  }
  if (['.txt', '.md', '.json', '.csv', '.tsv'].includes(ext)) {
    return { ...base, previewMode: 'html', src, previewHtml: await buildTextPreviewHtml(file, ext) };
  }
  if (ext === '.docx') {
    return { ...base, previewMode: 'html', src, previewHtml: await buildFaithfulDocxHtml(file) };
  }
  if (ext === '.pptx' || ext === '.ppt') {
    return { ...base, previewMode: 'html', src, previewHtml: await buildPptPreviewHtml(file) };
  }
  if (ext === '.doc') {
    return {
      ...base,
      previewMode: 'html',
      src,
      previewHtml: `<div class="office-preview"><p>已导入 ${escapeHtml(file.name)}。</p><p>旧版 DOC 格式请另存为 docx 后预览。</p></div>`,
    };
  }
  return { ...base, previewMode: 'html', src, previewHtml: `<div class="office-preview"><p>${escapeHtml(file.name)}</p></div>` };
}

export async function buildEditorFileDownloadAttrs(file: File): Promise<FilePreviewBlockAttrs> {
  return {
    ...baseFileAttrs(file),
    previewMode: 'download',
    src: await readFileAsDataUrl(file),
    previewHtml: '',
  };
}

/** iframe srcdoc 仅做容器，不覆盖原文件字体与排版 */
export function buildFaithfulSrcdoc(bodyHtml: string) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank"><style>
html,body{margin:0;padding:0;height:100%;background:#fff}
body{overflow:auto}
.office-preview,.excel-preview,.word-preview,.ebook-preview{box-sizing:border-box}
.ebook-meta{margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid #e5e7eb}
.ebook-title{margin:0;font-size:18px;line-height:1.4}
.ebook-chapter{margin:0 0 20px;padding-bottom:16px;border-bottom:1px dashed #e5e7eb}
.ebook-chapter-title{margin:0 0 10px;font-size:15px;color:#374151}
.ebook-chapter-html{line-height:1.75}
.ebook-chapter-html img{max-width:100%;height:auto}
.ebook-truncated{margin-top:12px}
.ebook-chapter-html a[href^="kindle:"],.ebook-chapter-html link[href^="kindle:"]{display:none}
.excel-table-wrap{overflow:auto}
.excel-preview-table{border-collapse:collapse;width:max-content;min-width:100%}
.excel-preview-table th,.excel-preview-table td{border:1px solid #d1d5db;padding:7px 9px;vertical-align:middle}
.editor-text-preview{margin:0;padding:12px;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;font:inherit;line-height:1.7;max-width:100%;box-sizing:border-box;background:#fff}
.editor-text-preview--code{font-family:Consolas,'Courier New',monospace}
img,svg,video{max-width:100%;height:auto}
table{border-collapse:collapse}
.ppt-preview{display:flex;flex-direction:column;gap:16px;padding:12px;box-sizing:border-box}
.ppt-slide{margin:0;padding:16px;border:1px solid #e5e7eb;border-radius:8px;background:#fff;box-sizing:border-box}
.ppt-slide h4{margin:0 0 12px;font-size:14px;color:#374151}
.ppt-slide--canvas .ppt-slide-stage{position:relative;width:100%;max-width:960px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:4px;overflow:hidden}
.ppt-slide-layer{position:absolute;inset:0}
.ppt-shape{position:absolute;box-sizing:border-box;overflow:visible}
.ppt-slide-stage{overflow:hidden}
.ppt-shape--image{overflow:hidden}
.ppt-shape-inner{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.ppt-shape-inner img{display:block;width:100%;height:100%;object-fit:fill}
.ppt-shape--image img{display:block;width:100%;height:100%;object-fit:fill}
.ppt-shape--text{display:flex;align-items:flex-start;justify-content:flex-start}
.ppt-shape-text{width:100%;height:100%;overflow:hidden;font-size:clamp(10px,1.6vw,16px);line-height:1.35;word-break:break-word}
.ppt-slide-media{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.ppt-slide-media img{max-width:100%;max-height:420px;border:1px solid #e5e7eb;border-radius:6px}
.ppt-slide-text{line-height:1.6;white-space:pre-wrap}
</style></head><body>${bodyHtml}</body></html>`;
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
