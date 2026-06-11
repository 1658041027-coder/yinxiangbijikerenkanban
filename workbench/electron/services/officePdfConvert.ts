import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { saveDocumentAsPdf, savePresentationAsPdf } from './officeComExport.js';
import { convertPptToPptxPath } from './pptConvert.js';

const OFFICE_PDF_EXTS = ['.docx', '.doc', '.pptx', '.ppt'] as const;

function cacheKey(sourcePath: string) {
  const stat = fs.statSync(sourcePath);
  const raw = `${sourcePath}|${stat.mtimeMs}|${stat.size}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

function getCacheDir() {
  const dir = path.join(os.tmpdir(), 'wb-office-pdf-cache');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function exportPresentationToPdfWithFallback(inputPath: string, outPath: string) {
  if (await savePresentationAsPdf(inputPath, outPath)) return true;

  const ext = path.extname(inputPath).toLowerCase();
  if (ext !== '.ppt') return false;

  const pptxPath = await convertPptToPptxPath(inputPath);
  if (!pptxPath) return false;
  try {
    return await savePresentationAsPdf(pptxPath, outPath);
  } finally {
    try {
      if (fs.existsSync(pptxPath)) fs.unlinkSync(pptxPath);
    } catch {
      /* ignore */
    }
  }
}

export type OfficePdfExportResult =
  | { ok: true; pdfPath: string; cached: boolean }
  | { ok: false; error: string };

/** Windows 桌面版：用本机 Office/WPS COM 导出 PDF，供面板高保真预览 */
export async function exportOfficeFileToPdf(sourcePath: string): Promise<OfficePdfExportResult> {
  if (process.platform !== 'win32') {
    return { ok: false, error: '仅 Windows 桌面版支持 Office 转 PDF 预览' };
  }
  const normalized = (sourcePath || '').trim();
  if (!normalized || !fs.existsSync(normalized)) {
    return { ok: false, error: '原文件不存在，请尝试「替换文件」重新导入' };
  }

  const ext = path.extname(normalized).toLowerCase();
  if (!(OFFICE_PDF_EXTS as readonly string[]).includes(ext)) {
    return { ok: false, error: '当前文件类型不支持 PDF 预览' };
  }

  const outPath = path.join(getCacheDir(), `${cacheKey(normalized)}.pdf`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
    return { ok: true, pdfPath: outPath, cached: true };
  }

  let ok = false;
  if (ext === '.pptx' || ext === '.ppt') {
    ok = await exportPresentationToPdfWithFallback(normalized, outPath);
  } else {
    ok = await saveDocumentAsPdf(normalized, outPath);
  }

  if (!ok || !fs.existsSync(outPath) || fs.statSync(outPath).size <= 0) {
    return {
      ok: false,
      error: '未能通过本机 Office/WPS 生成 PDF。请确认已安装并能正常打开该文件，或使用顶部「用 PowerPoint 打开」。',
    };
  }

  return { ok: true, pdfPath: outPath, cached: false };
}
