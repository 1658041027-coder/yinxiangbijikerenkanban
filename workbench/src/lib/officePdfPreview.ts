import { isDesktopRuntime } from '@/lib/api';
import { canOpenKnowledgeFileExternally, normalizeKnowledgeExt, type KnowledgeItemRow } from '@/lib/knowledgeFilePreview';

export const OFFICE_PDF_PREVIEW_EXTS = ['.docx', '.doc', '.pptx', '.ppt'] as const;

export function isOfficePdfPreviewExt(ext: string) {
  return (OFFICE_PDF_PREVIEW_EXTS as readonly string[]).includes(ext.toLowerCase());
}

const DESKTOP_HIGH_FIDELITY_OFFICE_EXTS = ['.ppt', '.pptx', '.doc', '.docx'] as const;

/**
 * 桌面版 Office 高保真预览：本机 Word/WPS、PowerPoint/WPS 导出 PDF，版式与原件一致。
 * 默认对 .doc / .docx / .ppt / .pptx 启用。
 * 设 localStorage「wb-office-pdf-preview」=「0」可关闭并回退 docx-preview 简版 HTML。
 */
export function shouldUseOfficePdfPreview(item: KnowledgeItemRow) {
  if (!isDesktopRuntime()) return false;
  if (!canOpenKnowledgeFileExternally(item)) return false;
  const ext = normalizeKnowledgeExt(item);
  if (typeof localStorage !== 'undefined' && localStorage.getItem('wb-office-pdf-preview') === '0') {
    return false;
  }
  return (DESKTOP_HIGH_FIDELITY_OFFICE_EXTS as readonly string[]).includes(ext);
}

/** 网页版无法解析的旧 Office 格式（.ppt / .doc） */
export function shouldShowOfficeWebLimitHint(item: KnowledgeItemRow) {
  if (isDesktopRuntime()) return false;
  const ext = normalizeKnowledgeExt(item);
  if (ext !== '.ppt' && ext !== '.doc') return false;
  return Boolean((item.file_path || '').trim());
}
