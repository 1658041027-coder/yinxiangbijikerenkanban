import fs from 'fs';
import os from 'os';
import path from 'path';
import { savePresentationAsPptx } from './officeComExport.js';

/** Windows + 已安装 PowerPoint/WPS 时，将 .ppt 转为 OpenXML 缓冲区 */
export async function convertPptToPptxBuffer(pptPath: string): Promise<Buffer | null> {
  if (process.platform !== 'win32' || !fs.existsSync(pptPath)) return null;

  const outPath = path.join(os.tmpdir(), `wb-ppt-${Date.now()}-${Math.random().toString(36).slice(2)}.pptx`);
  try {
    const ok = await savePresentationAsPptx(pptPath, outPath);
    if (!ok || !fs.existsSync(outPath)) return null;
    return fs.readFileSync(outPath);
  } catch {
    return null;
  } finally {
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {
      /* ignore */
    }
  }
}

/** 将 .ppt 转为临时 .pptx 路径（调用方负责删除） */
export async function convertPptToPptxPath(pptPath: string): Promise<string | null> {
  if (process.platform !== 'win32' || !fs.existsSync(pptPath)) return null;
  const outPath = path.join(os.tmpdir(), `wb-ppt-${Date.now()}-${Math.random().toString(36).slice(2)}.pptx`);
  const ok = await savePresentationAsPptx(pptPath, outPath);
  if (!ok || !fs.existsSync(outPath)) {
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {
      /* ignore */
    }
    return null;
  }
  return outPath;
}
