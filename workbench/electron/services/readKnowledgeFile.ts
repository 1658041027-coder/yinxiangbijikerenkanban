import fs from 'fs';
import path from 'path';
import { getFilesDir } from './paths.js';

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.epub': 'application/epub+zip',
  '.mobi': 'application/x-mobipocket-ebook',
  '.azw3': 'application/vnd.amazon.ebook',
  '.azw': 'application/vnd.amazon.ebook',
  '.kf8': 'application/vnd.amazon.ebook',
};

export function resolveKnowledgeFilePath(filePath: string) {
  const raw = (filePath || '').trim();
  if (!raw) return '';
  if (!raw.startsWith('file://')) return raw;
  try {
    const url = new URL(raw);
    let resolved = decodeURIComponent(url.pathname);
    if (process.platform === 'win32') {
      resolved = resolved.replace(/^\/+/, '').replace(/\//g, '\\');
    }
    return resolved;
  } catch {
    return raw.replace(/^file:\/\/\/?/i, '');
  }
}

export type ReadKnowledgeFileResult =
  | { ok: true; data: Buffer; mime: string; size: number }
  | { ok: false; error: string };

function resolveExistingKnowledgePath(filePath: string) {
  const resolved = resolveKnowledgeFilePath(filePath);
  if (!resolved) return '';
  if (fs.existsSync(resolved)) return resolved;
  const base = path.basename(resolved);
  if (!base) return resolved;
  const alt = path.join(getFilesDir(), base);
  if (fs.existsSync(alt)) return alt;
  return resolved;
}

/** 桌面版：从磁盘读取知识库原文件（二进制，经 IPC 传到渲染进程） */
export function readKnowledgeFileBytes(filePath: string): ReadKnowledgeFileResult {
  const resolved = resolveExistingKnowledgePath(filePath);
  if (!resolved || !fs.existsSync(resolved)) {
    return { ok: false, error: '原文件不存在，请尝试「替换文件」重新导入' };
  }
  try {
    const data = fs.readFileSync(resolved);
    const ext = path.extname(resolved).toLowerCase();
    return {
      ok: true,
      data: Buffer.from(data),
      mime: MIME_BY_EXT[ext] || 'application/octet-stream',
      size: data.length,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : '读取失败';
    return { ok: false, error: detail };
  }
}

/** @deprecated 保留别名，供旧调用方过渡 */
export const readKnowledgeFileBase64 = readKnowledgeFileBytes;
