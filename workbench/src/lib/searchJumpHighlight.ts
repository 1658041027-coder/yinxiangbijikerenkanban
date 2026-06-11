const MARK_CLASS = 'search-jump-mark';

function unwrapMarks(root: ParentNode) {
  root.querySelectorAll(`mark.${MARK_CLASS}`).forEach((el) => {
    const parent = el.parentNode;
    if (!parent) return;
    parent.replaceChild(document.createTextNode(el.textContent || ''), el);
    parent.normalize();
  });
}

export function highlightQueryInElement(root: HTMLElement | null, query: string): boolean {
  if (!root || !query.trim()) return false;
  unwrapMarks(root);

  const needle = query.trim();
  const needleLower = needle.toLowerCase();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.textContent?.trim()) continue;
    if (node.parentElement?.closest(`mark.${MARK_CLASS}`)) continue;
    textNodes.push(node);
  }

  for (const node of textNodes) {
    const text = node.textContent || '';
    const idx = text.toLowerCase().indexOf(needleLower);
    if (idx < 0) continue;
    const range = document.createRange();
    range.setStart(node, idx);
    range.setEnd(node, idx + needle.length);
    const mark = document.createElement('mark');
    mark.className = MARK_CLASS;
    try {
      range.surroundContents(mark);
      mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return true;
    } catch {
      /* 跨节点边界时跳过 */
    }
  }
  return false;
}
