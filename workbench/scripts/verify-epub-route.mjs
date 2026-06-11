/**
 * 验证 EPUB（标题无 .epub 后缀）走原生阅读器而非 MOBI 解析
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const name = readdirSync(root).find((n) => n.toLowerCase().endsWith('.epub'));
if (!name) {
  console.error('no epub');
  process.exit(1);
}

const bytes = readFileSync(path.join(root, name));
const file = new File([bytes], name.replace(/\.epub$/i, ''), { type: 'application/epub+zip' });

const { sniffEbookFormatFromFile } = await import('../src/lib/ebookPreview.ts');
const { resolveEbookPreviewRoute, shouldUseMobiFaithfulPreview } = await import('../src/lib/knowledgeFilePreview.ts');

const fmt = await sniffEbookFormatFromFile(file);
const item = {
  id: 't1',
  title: '《都-市-武-圣》（校对版全本）作者：河-帅',
  item_type: 'file',
  file_ext: '',
  file_path: 'workbench-blob://t1',
  content_html: '<div data-faithful-ebook="1"></div>',
  updated_at: '2026-01-01',
};
const route = await resolveEbookPreviewRoute(item);
const mobi = shouldUseMobiFaithfulPreview(item);

console.log(JSON.stringify({ file: name, fmt, route, mobi, ok: fmt === 'epub' && route === 'epub-native' && !mobi }, null, 2));
process.exit(fmt === 'epub' && route === 'epub-native' && !mobi ? 0 : 1);
