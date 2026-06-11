/** 验证 MOBI 路由：不误进 EPUB 阅读器，误标 note 仍能识别 */
function isMobiFamilyExt(ext) {
  return ['.mobi', '.azw3', '.azw', '.kf8'].includes(ext.toLowerCase());
}

function isLikelyEbook(html) {
  return html.includes('data-faithful-ebook') || !html.trim();
}

function shouldUseEpubNativeViewer(item) {
  const ext = (item.file_ext || '').toLowerCase();
  const src = (item.file_path || '').trim();
  const html = item.content_html || '';
  const title = (item.title || '').toLowerCase();
  if (isMobiFamilyExt(ext)) return false;
  const looksLikeEpub = ext === '.epub' || title.includes('.epub');
  if (looksLikeEpub) return Boolean(src) || isLikelyEbook(html);
  if (!src) return false;
  if (title.includes('.mobi') || title.includes('.azw3')) return false;
  if (!ext) return false;
  return isLikelyEbook(html);
}

function shouldUseMobiFaithfulPreview(item) {
  const ext = (item.file_ext || '').toLowerCase();
  if (isMobiFamilyExt(ext)) return true;
  const title = (item.title || '').toLowerCase();
  if (title.includes('.mobi') || title.includes('.azw3')) return true;
  const src = (item.file_path || '').trim();
  if (!src) return false;
  const looksLikeEpub = ext === '.epub' || title.includes('.epub');
  if (looksLikeEpub) return false;
  return isLikelyEbook(item.content_html || '');
}

const mobiNote = {
  title: '都市武圣.mobi',
  item_type: 'note',
  file_ext: '',
  file_path: 'workbench-blob://x1',
  content_html: '<div data-faithful-ebook="1"></div>',
};

if (shouldUseEpubNativeViewer(mobiNote)) {
  console.error('FAIL: MOBI 误路由到 EPUB 阅读器');
  process.exit(1);
}
if (!shouldUseMobiFaithfulPreview(mobiNote)) {
  console.error('FAIL: MOBI 未进入 faithful 预览');
  process.exit(1);
}

const mobiNoExt = {
  title: '都市武圣',
  item_type: 'note',
  file_ext: '',
  file_path: 'workbench-blob://x2',
  content_html: '<div data-faithful-ebook="1"></div>',
};

if (shouldUseEpubNativeViewer(mobiNoExt)) {
  console.error('FAIL: 无扩展名 MOBI 误进 EPUB 阅读器');
  process.exit(1);
}
if (!shouldUseMobiFaithfulPreview(mobiNoExt)) {
  console.error('FAIL: 无扩展名 MOBI 未识别');
  process.exit(1);
}

console.log('OK: MOBI 路由逻辑正确');
