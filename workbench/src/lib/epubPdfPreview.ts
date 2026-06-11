/** 将 EPUB 解析出的 HTML 转为 PDF blob URL，供 iframe 预览（与原生 PDF 相同方式） */

const MAX_PDF_CHAPTERS = 20;

function truncateForPdf(html: string) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div id="epub-pdf-root">${html}</div>`, 'text/html');
  const root = doc.getElementById('epub-pdf-root');
  if (!root) return html;

  const body = root.querySelector('.ebook-body');
  if (!body) return html;

  const sections = [...body.querySelectorAll(':scope > .ebook-chapter, :scope > section.ebook-chapter')];
  if (sections.length <= MAX_PDF_CHAPTERS) return html;

  for (let i = sections.length - 1; i >= MAX_PDF_CHAPTERS; i -= 1) {
    sections[i].remove();
  }
  const note = doc.createElement('p');
  note.className = 'ebook-truncated office-warning';
  note.textContent = `PDF 预览仅包含前 ${MAX_PDF_CHAPTERS} 章，完整内容请切换到「文档」模式。`;
  body.appendChild(note);
  return root.innerHTML;
}

export async function buildHtmlPdfBlobUrl(html: string, fileName: string): Promise<string> {
  const trimmed = html.trim();
  if (!trimmed) throw new Error('无可用正文');

  const { default: html2pdf } = await import('html2pdf.js');
  const content = truncateForPdf(trimmed);

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = [
    'position:fixed',
    'left:-12000px',
    'top:0',
    'width:794px',
    'padding:24px 32px',
    'background:#fff',
    'color:#111',
    'font-family:"Microsoft YaHei UI","PingFang SC",sans-serif',
    'font-size:14px',
    'line-height:1.75',
    'box-sizing:border-box',
  ].join(';');
  host.innerHTML = content;
  document.body.appendChild(host);

  try {
    const blob = (await html2pdf()
      .set({
        margin: [12, 14, 12, 14],
        filename: `${fileName.replace(/\.[^.]+$/, '') || 'book'}.pdf`,
        image: { type: 'jpeg', quality: 0.92 },
        html2canvas: {
          scale: 1.25,
          useCORS: true,
          logging: false,
          backgroundColor: '#ffffff',
        },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css', 'legacy'] },
      })
      .from(host)
      .outputPdf('blob')) as Blob;

    if (!blob?.size) throw new Error('PDF 生成为空');
    return URL.createObjectURL(blob);
  } finally {
    host.remove();
  }
}

export function revokePdfBlobUrl(url: string) {
  if (url.startsWith('blob:')) URL.revokeObjectURL(url);
}
