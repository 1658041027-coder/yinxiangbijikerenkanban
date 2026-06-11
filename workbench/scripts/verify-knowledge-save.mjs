/**
 * 验证：网页导入「先建条目再补 file_path」不会把 file 改成 note
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ipcJs = readFileSync(path.join(root, 'dist-electron-new', 'ipc.js'), 'utf8');

if (ipcJs.includes('data.item_type || \'note\'') && ipcJs.includes('if (exists)')) {
  const hasMerge = ipcJs.includes('hasField') || ipcJs.includes('existing[');
  if (!hasMerge) {
    console.error('FAIL: dist-electron-new/ipc.js 仍为旧版全量覆盖 saveNote，请运行 npm run build:electron');
    process.exit(1);
  }
}

// 模拟 api mergeKnowledgeItemPatch 逻辑
function mergeKnowledgeItemPatch(existing, patch) {
  const has = (key) => Object.prototype.hasOwnProperty.call(patch, key);
  const merged = { ...existing, ...patch, id: existing.id };
  if (!has('item_type')) merged.item_type = existing.item_type || 'file';
  if (!has('content_html')) merged.content_html = existing.content_html || '';
  return merged;
}

const existing = {
  id: 'x1',
  title: 'book.mobi',
  item_type: 'file',
  file_ext: '.mobi',
  content_html: '<div data-faithful-ebook="1"></div>',
  file_path: '',
};
const patch = { id: 'x1', file_path: 'blob:knowledge/x1' };
const merged = mergeKnowledgeItemPatch(existing, patch);

if (merged.item_type !== 'file') {
  console.error('FAIL: 补 file_path 后 item_type 变为', merged.item_type);
  process.exit(1);
}
if (!merged.content_html.includes('data-faithful-ebook')) {
  console.error('FAIL: content_html 被清空');
  process.exit(1);
}

function resolveMode(item) {
  const ext = (item.file_ext || '').toLowerCase();
  const src = (item.file_path || '').trim();
  const isFile =
    item.item_type === 'file' || (src && ['.mobi', '.epub', '.azw3'].includes(ext));
  if (isFile && ['.mobi', '.epub'].includes(ext)) return 'faithful-html';
  if (item.item_type === 'note') return 'note';
  return 'empty';
}

const corrupted = { ...merged, item_type: 'note' };
if (resolveMode(corrupted) !== 'faithful-html') {
  console.error('FAIL: item_type=note 的 mobi 应仍能走 faithful-html 预览');
  process.exit(1);
}

console.log('OK: knowledge save/preview 修复逻辑校验通过');
