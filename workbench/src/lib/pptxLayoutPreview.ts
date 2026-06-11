import JSZip from 'jszip';
import { escapeHtml } from '@/lib/knowledgeFilePreview';
import { wrapPptPreviewHtml } from '@/lib/pptPreviewShared';

type SlideSize = { widthEmu: number; heightEmu: number };
type ShapeTransform = {
  rotDeg: number;
  flipH: boolean;
  flipV: boolean;
};

type SlideElement = {
  left: number;
  top: number;
  width: number;
  height: number;
  text: string;
  imageSrc?: string;
  zIndex: number;
  transform: ShapeTransform;
};

function emuToPercent(value: number, total: number) {
  if (!total) return 0;
  return (value / total) * 100;
}

function parseShapeTransform(xfrm: Element): ShapeTransform {
  const rotRaw = Number.parseInt(xfrm.getAttribute('rot') || '0', 10) || 0;
  return {
    rotDeg: rotRaw / 60000,
    flipH: xfrm.getAttribute('flipH') === '1',
    flipV: xfrm.getAttribute('flipV') === '1',
  };
}

function buildTransformValue(transform: ShapeTransform) {
  const parts: string[] = [];
  if (transform.rotDeg) parts.push(`rotate(${transform.rotDeg}deg)`);
  if (transform.flipH) parts.push('scaleX(-1)');
  if (transform.flipV) parts.push('scaleY(-1)');
  return parts.join(' ');
}

function parseXfrm(spPr: Element | null): Pick<SlideElement, 'left' | 'top' | 'width' | 'height' | 'transform'> | null {
  if (!spPr) return null;
  const xfrm = Array.from(spPr.getElementsByTagName('*')).find((n) => n.localName === 'xfrm');
  if (!xfrm) return null;
  const off = Array.from(xfrm.children).find((n) => n.localName === 'off')
    ?? Array.from(xfrm.getElementsByTagName('*')).find((n) => n.localName === 'off');
  const ext = Array.from(xfrm.children).find((n) => n.localName === 'ext')
    ?? Array.from(xfrm.getElementsByTagName('*')).find((n) => n.localName === 'ext');
  if (!off || !ext) return null;
  const left = Number.parseInt(off.getAttribute('x') || '0', 10) || 0;
  const top = Number.parseInt(off.getAttribute('y') || '0', 10) || 0;
  const width = Number.parseInt(ext.getAttribute('cx') || '0', 10) || 0;
  const height = Number.parseInt(ext.getAttribute('cy') || '0', 10) || 0;
  if (width <= 0 || height <= 0) return null;
  return { left, top, width, height, transform: parseShapeTransform(xfrm) };
}

function extractTextFromTxBody(txBody: Element | null) {
  if (!txBody) return '';
  const parts: string[] = [];
  txBody.getElementsByTagName('*').forEach((node) => {
    if (node.localName === 't' && node.textContent) parts.push(node.textContent);
  });
  return parts.join('\n').trim();
}

function parseSlideSize(presentationXml: string): SlideSize {
  const doc = new DOMParser().parseFromString(presentationXml, 'application/xml');
  const sldSz = Array.from(doc.getElementsByTagName('*')).find((n) => n.localName === 'sldSz');
  const widthEmu = Number.parseInt(sldSz?.getAttribute('cx') || '9144000', 10) || 9144000;
  const heightEmu = Number.parseInt(sldSz?.getAttribute('cy') || '6858000', 10) || 6858000;
  return { widthEmu, heightEmu };
}

function parseEmbedId(node: Element) {
  const blip = Array.from(node.getElementsByTagName('*')).find((n) => n.localName === 'blip');
  if (!blip) return '';
  return blip.getAttribute('embed')
    || blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')
    || '';
}

async function buildRelMap(relXml: string) {
  const map = new Map<string, string>();
  if (!relXml) return map;
  const doc = new DOMParser().parseFromString(relXml, 'application/xml');
  doc.getElementsByTagName('*').forEach((node) => {
    if (node.localName !== 'Relationship') return;
    const id = node.getAttribute('Id') || '';
    const target = node.getAttribute('Target') || '';
    if (id && target) map.set(id, target);
  });
  return map;
}

async function resolveImageSrc(zip: JSZip, target: string) {
  const normalized = target.replace(/^\.\.\//, 'ppt/');
  const file = zip.file(normalized)
    || zip.file(`ppt/${target.replace(/^\.\.\/media\//, 'media/')}`);
  if (!file) return '';
  const base64 = await file.async('base64');
  const ext = normalized.split('.').pop()?.toLowerCase() || 'png';
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
    : ext === 'gif' ? 'image/gif'
      : ext === 'webp' ? 'image/webp'
        : 'image/png';
  return `data:${mime};base64,${base64}`;
}

async function extractSlideElements(
  zip: JSZip,
  slideXml: string,
  relXml: string,
  size: SlideSize,
): Promise<SlideElement[]> {
  const doc = new DOMParser().parseFromString(slideXml, 'application/xml');
  const relMap = await buildRelMap(relXml);
  const elements: SlideElement[] = [];
  let zIndex = 0;

  const nodes = Array.from(doc.getElementsByTagName('*')).filter(
    (n) => n.localName === 'sp' || n.localName === 'pic' || n.localName === 'graphicFrame',
  );

  for (const node of nodes) {
    const spPr = Array.from(node.children).find((c) => c.localName === 'spPr')
      ?? Array.from(node.getElementsByTagName('*')).find((c) => c.localName === 'spPr');
    const xfrm = parseXfrm(spPr ?? null);
    if (!xfrm) continue;

    const box: SlideElement = {
      ...xfrm,
      text: '',
      zIndex: zIndex++,
      transform: xfrm.transform,
    };

    if (node.localName === 'pic' || node.localName === 'graphicFrame') {
      const embed = parseEmbedId(node);
      const target = relMap.get(embed);
      if (target && /\.(png|jpe?g|gif|webp|bmp)$/i.test(target)) {
        box.imageSrc = await resolveImageSrc(zip, target);
      }
    } else {
      const txBody = Array.from(node.children).find((c) => c.localName === 'txBody')
        ?? Array.from(node.getElementsByTagName('*')).find((c) => c.localName === 'txBody');
      box.text = extractTextFromTxBody(txBody ?? null);
      if (!box.text && !box.imageSrc) continue;
    }

    if (box.imageSrc || box.text) elements.push(box);
  }

  return elements;
}

function renderSlideCanvas(index: number, size: SlideSize, elements: SlideElement[]) {
  const layer = elements.map((el) => {
    const outerStyle = [
      `left:${emuToPercent(el.left, size.widthEmu).toFixed(4)}%`,
      `top:${emuToPercent(el.top, size.heightEmu).toFixed(4)}%`,
      `width:${emuToPercent(el.width, size.widthEmu).toFixed(4)}%`,
      `height:${emuToPercent(el.height, size.heightEmu).toFixed(4)}%`,
      `z-index:${el.zIndex}`,
    ].join(';');

    if (el.imageSrc) {
      const transform = buildTransformValue(el.transform);
      const imgStyle = [
        'display:block',
        'width:100%',
        'height:100%',
        'object-fit:fill',
        transform ? `transform:${transform}` : '',
        'transform-origin:center center',
      ].filter(Boolean).join(';');
      return `<div class="ppt-shape ppt-shape--image" style="${outerStyle}"><div class="ppt-shape-inner"><img src="${el.imageSrc}" alt="" style="${imgStyle}" /></div></div>`;
    }

    const transform = buildTransformValue(el.transform);
    const textStyle = [
      'position:absolute',
      'inset:0',
      transform ? `transform:${transform}` : '',
      'transform-origin:center center',
    ].filter(Boolean).join(';');
    const text = escapeHtml(el.text).replace(/\n/g, '<br />');
    return `<div class="ppt-shape ppt-shape--text" style="${outerStyle}"><div class="ppt-shape-text" style="${textStyle}">${text}</div></div>`;
  }).join('');

  return `<section class="ppt-slide ppt-slide--canvas">
    <h4>第 ${index + 1} 页</h4>
    <div class="ppt-slide-stage" style="aspect-ratio:${size.widthEmu} / ${size.heightEmu};">
      <div class="ppt-slide-layer">${layer || '<p class="ppt-slide-empty">（空白页）</p>'}</div>
    </div>
  </section>`;
}

export async function buildPptxLayoutPreviewHtml(file: File) {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const presentationXml = await zip.file('ppt/presentation.xml')?.async('text') || '';
  const size = parseSlideSize(presentationXml);

  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)\.xml/)?.[1] || 0) - Number(b.match(/slide(\d+)\.xml/)?.[1] || 0));

  const slides = await Promise.all(slideFiles.map(async (name, index) => {
    const slideXml = await zip.file(name)?.async('text') || '';
    const relName = name.replace('slides/slide', 'slides/_rels/slide').replace('.xml', '.xml.rels');
    const relXml = await zip.file(relName)?.async('text') || '';
    const elements = await extractSlideElements(zip, slideXml, relXml, size);
    return renderSlideCanvas(index, size, elements);
  }));

  if (!slides.length) {
    return '<div class="office-preview"><p>PPT 文件解析失败。</p></div>';
  }
  return wrapPptPreviewHtml(`<div data-ppt-layout="canvas-v2">${slides.join('')}</div>`);
}
