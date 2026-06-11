export function stripHtml(html?: string) {
  if (!html) return '';
  if (!html.includes('<')) return html;
  const div = document.createElement('div');
  div.innerHTML = html;
  return (div.textContent || div.innerText || '').replace(/\s+/g, ' ').trim();
}

export function isHtmlContent(text?: string) {
  return Boolean(text && /<[a-z][\s\S]*>/i.test(text));
}
