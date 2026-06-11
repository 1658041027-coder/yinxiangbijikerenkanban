import type { KnowledgeItemRow } from '@/lib/knowledgeFilePreview';

/** 桌面版 EPUB/MOBI/AZW3 与网页版一致：走 KnowledgeEpubViewer / 忠实 HTML，不走额外分支 */
export function shouldUseWebStyleEbookPreviewOnDesktop(_item: KnowledgeItemRow) {
  return false;
}
