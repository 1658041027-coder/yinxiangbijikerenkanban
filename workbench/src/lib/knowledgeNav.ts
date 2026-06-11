import type { SearchJumpTarget } from '@/lib/searchJump';

export type KnowledgeFocus = {
  itemId: string;
  highlightQuery?: string;
  pdfPage?: number;
} & SearchJumpTarget;
