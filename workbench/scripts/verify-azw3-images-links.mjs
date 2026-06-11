/**
 * 验证 AZW3 预览：图片 blob URL、目录跳转 data 属性
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const name = readdirSync(root).find((n) => n.toLowerCase().endsWith('.azw3'));
if (!name) {
  console.error('未找到 .azw3 测试文件');
  process.exit(1);
}

const bytes = readFileSync(path.join(root, name));
const file = new File([bytes], name, { type: 'application/vnd.amazon.mobi8+azw3' });

const { buildEbookPreviewHtml } = await import('../src/lib/ebookPreview.ts');
const html = await buildEbookPreviewHtml(file);

const imgData = (html.match(/src="data:image\/[^"]+"/g) || []).length;
const imgBlob = (html.match(/src="blob:[^"]+"/g) || []).length;
const dataMobiJump = (html.match(/data-mobi-jump/g) || []).length;
const hasRecindex = /recindex=/i.test(html);
const titlepageImg = /<img[^>]*\btitlepage\b[^>]*>/i.test(html);
const titlepageHasInline = /<img[^>]*\btitlepage\b[^>]*src="(?:data:image|blob:)/i.test(html);

const ok = (imgData > 0 || imgBlob > 0) && dataMobiJump > 0 && !hasRecindex && titlepageHasInline;
console.log(JSON.stringify({
  file: name,
  htmlLen: html.length,
  imgData,
  imgBlob,
  dataMobiJump,
  hasRecindex,
  titlepageImg,
  titlepageHasInline,
  ok,
}, null, 2));

process.exit(ok ? 0 : 1);
