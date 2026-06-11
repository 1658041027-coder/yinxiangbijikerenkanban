/** 验证 PPTX 不被误判为 EPUB 路由 */

function isOfficeDocumentExt(ext) {
  return ['.docx', '.doc', '.pptx', '.ppt', '.xlsx', '.xls'].includes(ext.toLowerCase());
}

function isEbookExt(ext) {
  return ['.epub', '.mobi', '.azw3', '.azw', '.kf8'].includes(ext.toLowerCase());
}

function isLikelyEbookKnowledgeItem(item) {
  const html = item.content_html || '';
  return html.includes('data-faithful-ebook') || html.includes('ebook-chapter');
}

function shouldUseEpubNativeViewer(item) {
  const ext = (item.file_ext || '').toLowerCase();
  const title = (item.title || '').toLowerCase();
  const path = (item.file_path || '').toLowerCase();
  return ext === '.epub' || title.includes('.epub') || path.includes('.epub');
}

function shouldUseMobiFaithfulPreview(item) {
  const ext = (item.file_ext || '').toLowerCase();
  return ['.mobi', '.azw3', '.azw', '.kf8'].includes(ext);
}

function shouldResolveEbookPreviewRoute(item) {
  const ext = (item.file_ext || '').toLowerCase();
  if (isOfficeDocumentExt(ext)) return false;
  if (isEbookExt(ext) || isLikelyEbookKnowledgeItem(item)) return true;
  if (shouldUseEpubNativeViewer(item) || shouldUseMobiFaithfulPreview(item)) return true;
  const title = (item.title || '').toLowerCase();
  const path = (item.file_path || '').toLowerCase();
  if (title.includes('.epub') || title.includes('.mobi') || title.includes('.azw3')) return true;
  if (path.includes('.epub') || path.includes('.mobi') || path.includes('.azw3')) return true;
  return false;
}

const pptxItem = {
  title: '季度汇报.pptx',
  item_type: 'file',
  file_ext: '.pptx',
  file_path: 'D:/docs/季度汇报.pptx',
  content_html: '<div class="office-preview ppt-preview">...</div>',
};

if (shouldResolveEbookPreviewRoute(pptxItem)) {
  console.error('FAIL: PPTX 不应走电子书路由');
  process.exit(1);
}

const pptItem = {
  title: '旧版演示.ppt',
  item_type: 'file',
  file_ext: '.ppt',
  file_path: 'workbench-blob://abc',
  content_html: '',
};

if (shouldResolveEbookPreviewRoute(pptItem)) {
  console.error('FAIL: PPT 不应走电子书路由');
  process.exit(1);
}

console.log('OK: PPT/PPTX 路由逻辑正确');
