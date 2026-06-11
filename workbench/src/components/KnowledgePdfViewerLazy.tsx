import type { KnowledgeItemRow } from '@/lib/knowledgeFilePreview';
import { KnowledgePdfViewer } from '@/components/KnowledgePdfViewer';

/** 直接引用，避免懒加载分包导致「PDF 加载中」长时间空白 */
export function KnowledgePdfViewerLazy({
  item,
  hint,
  initialPage,
}: {
  item: KnowledgeItemRow;
  hint?: string;
  initialPage?: number;
}) {
  return <KnowledgePdfViewer item={item} hint={hint} initialPage={initialPage} />;
}
