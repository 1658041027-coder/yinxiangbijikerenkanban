import fs from 'fs';
import os from 'os';
import path from 'path';
import { saveDocumentAsDocx } from './officeComExport.js';

/** Windows + 已安装 Word/WPS 时，将 .doc 转为 OpenXML 缓冲区 */
export async function convertDocToDocxBuffer(docPath: string): Promise<Buffer | null> {
  if (process.platform !== 'win32' || !fs.existsSync(docPath)) return null;

  const outPath = path.join(os.tmpdir(), `wb-doc-${Date.now()}-${Math.random().toString(36).slice(2)}.docx`);
  try {
    const ok = await saveDocumentAsDocx(docPath, outPath);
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
