import type { KnowledgeItemRow } from '@/lib/knowledgeFilePreview';
import { buildPdfCacheKey, getCachedPdfDocument } from '@/lib/pdfDocumentCache';
import { loadKnowledgePdfDocument } from '@/lib/knowledgePdfLoad';
import { ensurePdfPageReady } from '@/lib/pdfPageBitmapCache';
import { DEFAULT_PDF_PREVIEW_SCALE } from '@/lib/pdfPageRender';
import { warmPdfWorker } from '@/lib/pdfJs';

const FIRST_PAGE_PRIORITY = 5500;

export function warmKnowledgePdfPreview(item: KnowledgeItemRow, file?: File): void {
  void warmKnowledgePdfPreviewAsync(item, file).catch(() => {});
}

/** 点击/导入时：仅预热第 1 页，其余页后台加载，不阻塞打开预览 */
export async function warmKnowledgePdfPreviewAsync(item: KnowledgeItemRow, file?: File): Promise<void> {
  await warmPdfWorker();

  const cacheKey = buildPdfCacheKey(item);
  const cached = getCachedPdfDocument(cacheKey);
  const doc = cached || await loadKnowledgePdfDocument(item, { file });

  void ensurePdfPageReady(doc, cacheKey, DEFAULT_PDF_PREVIEW_SCALE, 1, FIRST_PAGE_PRIORITY);
}
