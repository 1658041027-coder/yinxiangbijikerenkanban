import fs from 'fs';
import os from 'os';
import path from 'path';
import { net, protocol } from 'electron';
import { pathToFileURL } from 'url';
import { getFilesDir } from './paths.js';
import { resolveKnowledgeFilePath } from './readKnowledgeFile.js';

const SCHEME = 'knowledge-file';

function allowedRoots() {
  return [
    path.resolve(getFilesDir()),
    path.resolve(path.join(os.tmpdir(), 'wb-office-pdf-cache')),
  ];
}

function isAllowedKnowledgeFilePath(filePath: string) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) return false;
  return allowedRoots().some((root) => {
    const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
    return resolved === root || resolved.startsWith(prefix);
  });
}

function resolvePreviewPath(raw: string) {
  const decoded = decodeURIComponent((raw || '').trim());
  if (!decoded) return '';
  const resolved = path.resolve(resolveKnowledgeFilePath(decoded));
  if (!isAllowedKnowledgeFilePath(resolved)) return '';
  return resolved;
}

/** 须在 app.whenReady 之前调用 */
export function registerKnowledgeFileScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        bypassCSP: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ]);
}

/** 注册 knowledge-file:// 协议，供 PDF.js 直接按路径流式读取，避免整文件 IPC */
export function registerKnowledgeFileProtocol() {
  protocol.handle(`${SCHEME}`, async (request) => {
    try {
      const url = new URL(request.url);
      const filePath = resolvePreviewPath(url.searchParams.get('path') || '');
      if (!filePath) {
        return new Response('Forbidden', { status: 403 });
      }
      return net.fetch(pathToFileURL(filePath).href);
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  });
}

export function buildKnowledgeFilePreviewUrl(filePath: string) {
  const normalized = (filePath || '').trim().replace(/\\/g, '/');
  if (!normalized) return '';
  return `${SCHEME}://preview/?path=${encodeURIComponent(normalized)}`;
}
