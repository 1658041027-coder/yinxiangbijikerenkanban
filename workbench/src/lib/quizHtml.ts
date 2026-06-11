/** 将题库 HTML 字段转为纯文本（列表预览、搜索用） */
export function quizHtmlToPlainText(html: string): string {
  const raw = (html || '').trim();
  if (!raw) return '';
  if (!/[<&]/.test(raw)) return raw.replace(/\s+/g, ' ').trim();
  if (typeof DOMParser === 'undefined') {
    return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const parts: string[] = [];
  doc.body.querySelectorAll('img[src]').forEach((img) => {
    const alt = img.getAttribute('alt')?.trim();
    parts.push(alt ? `[图片:${alt}]` : '[图片]');
  });
  const text = (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
  if (text) parts.unshift(text);
  return parts.join(' ').trim();
}

/** Excel 导出单元格：已嵌入图片时不输出占位文字，仅保留正文 */
export function quizHtmlToExcelCellText(html: string): string {
  const raw = (html || '').trim();
  if (!raw) return '';
  if (!/[<&]/.test(raw)) return raw.replace(/\s+/g, ' ').trim();
  if (typeof DOMParser === 'undefined') {
    return raw
      .replace(/<img\b[^>]*>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  doc.body.querySelectorAll('img').forEach((img) => img.remove());
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}

/** 题干/选项是否为空（允许仅图片） */
export function isQuizHtmlEmpty(html: string): boolean {
  const raw = (html || '').trim();
  if (!raw) return true;
  if (!/[<&]/.test(raw)) return !raw.trim();
  if (typeof DOMParser === 'undefined') return !quizHtmlToPlainText(raw);
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  if (doc.body.querySelector('img[src]')) return false;
  return !(doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}

export function isQuizHtmlContent(html: string): boolean {
  return /[<&]/.test(html || '');
}
