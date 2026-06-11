import fs from 'fs';
import path from 'path';
import type { TextSection } from './textSections.js';

function stripHtml(html: string) {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeMediaType(mediaType: string) {
  return (mediaType || '').split(';', 1)[0].trim().toLowerCase();
}

function isSpineChapterItem(mediaType: string, href: string) {
  const base = normalizeMediaType(mediaType);
  if (['application/xhtml+xml', 'text/html'].includes(base)) return true;
  if (base === 'application/xml') {
    const p = href.toLowerCase().split('#', 1)[0];
    return /\.(xhtml|html?|htm)$/.test(p);
  }
  return false;
}

async function extractEpubSections(filePath: string): Promise<TextSection[]> {
  const { initEpubFile } = await import('@lingo-reader/epub-parser/dist/index.node.mjs');
  const epub = await initEpubFile(filePath);
  const sections: TextSection[] = [];
  let chapterIdx = 0;
  try {
    for (const item of epub.getSpine()) {
      if (!isSpineChapterItem(item.mediaType, item.href)) continue;
      const ch = await epub.loadChapter(item.id);
      const text = stripHtml(ch.html || '');
      if (text) sections.push({ kind: 'chapter', chapter: chapterIdx, text });
      chapterIdx += 1;
    }
  } finally {
    epub.destroy();
  }
  return sections;
}

async function extractMobiFamilySections(filePath: string, ext: string): Promise<TextSection[]> {
  const useKf8 = ext === '.azw3' || ext === '.azw';
  const mod = await import('@lingo-reader/mobi-parser/dist/index.node.mjs');
  const reader = useKf8
    ? await mod.initKf8File(filePath)
    : await mod.initMobiFile(filePath);
  const sections: TextSection[] = [];
  try {
    let chapterIdx = 0;
    for (const item of reader.getSpine()) {
      const ch = reader.loadChapter(item.id);
      if (!ch?.html) continue;
      const text = stripHtml(ch.html);
      if (text) sections.push({ kind: 'chapter', chapter: chapterIdx, text });
      chapterIdx += 1;
    }
  } finally {
    reader.destroy();
  }
  return sections;
}

export async function extractEbookTextSections(filePath: string): Promise<TextSection[]> {
  const normalized = (filePath || '').trim();
  if (!normalized || !fs.existsSync(normalized)) return [];
  const ext = path.extname(normalized).toLowerCase();
  try {
    if (ext === '.epub') return await extractEpubSections(normalized);
    if (['.mobi', '.azw', '.azw3'].includes(ext)) {
      return await extractMobiFamilySections(normalized, ext);
    }
  } catch (err) {
    console.warn('[ebook-text-extract] failed', normalized, err);
  }
  return [];
}
