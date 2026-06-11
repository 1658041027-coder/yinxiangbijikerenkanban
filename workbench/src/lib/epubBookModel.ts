/** EPUB 书籍模型：foliate 解析 ZIP/OPF/spine，按章加载 blob URL 供 iframe 渲染 */

export type EpubChapter = {
  index: number;
  label: string;
  href: string;
};

export type EpubBookMeta = {
  title: string;
  author: string;
  fileName: string;
};

export type EpubBookSession = {
  meta: EpubBookMeta;
  chapters: EpubChapter[];
  loadChapterBlobUrl(index: number): Promise<string>;
  unloadChapter(index: number): void;
  destroy(): void;
};

type FoliateTocItem = {
  label?: string;
  href?: string;
  subitems?: FoliateTocItem[];
  children?: FoliateTocItem[];
};

type FoliateSection = {
  id?: string;
  linear?: string;
  load?: () => Promise<string>;
  unload?: () => void;
};

type FoliateMetadata = {
  title?: string | Record<string, string>;
  author?: Array<{ name?: string | Record<string, string> }>;
  creator?: Array<{ name?: string | Record<string, string> }>;
};

type FoliateBook = {
  metadata?: FoliateMetadata;
  sections?: FoliateSection[];
  toc?: FoliateTocItem[];
  destroy?: () => void;
};

function pickLocalizedText(value: string | Record<string, string> | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  const first = Object.values(value).find((v) => typeof v === 'string' && v.trim());
  return typeof first === 'string' ? first.trim() : '';
}

function pickContributorName(entry: { name?: string | Record<string, string> } | undefined) {
  if (!entry) return '';
  return pickLocalizedText(entry.name);
}

function pickAuthor(metadata: FoliateMetadata | undefined) {
  const authors = metadata?.author || metadata?.creator;
  if (!authors?.length) return '';
  return pickContributorName(authors[0]);
}

function chapterLabelsFromToc(sections: FoliateSection[], toc: FoliateTocItem[] | undefined) {
  const labels: string[] = sections.map((_, i) => `第 ${i + 1} 章`);
  const hrefToIndex = new Map<string, number>();
  for (let i = 0; i < sections.length; i += 1) {
    const href = (sections[i].id || '').split('#')[0];
    if (href) hrefToIndex.set(href, i);
  }

  const walk = (items: FoliateTocItem[] | undefined) => {
    if (!items) return;
    for (const item of items) {
      const href = item.href?.split('#')[0];
      const text = item.label?.trim();
      if (href && text) {
        const idx = hrefToIndex.get(href);
        if (idx != null) labels[idx] = text;
      }
      walk(item.subitems || item.children);
    }
  };
  walk(toc);
  return labels;
}

async function isZipEpub(file: File) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b;
}

export async function openEpubBookModel(file: File): Promise<EpubBookSession> {
  if (!(await isZipEpub(file))) {
    throw new Error('不是有效的 EPUB（ZIP）文件');
  }

  const { makeBook } = await import('foliate-js/view.js');
  const book = (await makeBook(file)) as FoliateBook;

  const readable = (book.sections || []).filter(
    (section) => section.linear !== 'no' && typeof section.load === 'function',
  );
  if (!readable.length) {
    book.destroy?.();
    throw new Error('EPUB 没有可阅读的章节（spine 为空）');
  }

  const labels = chapterLabelsFromToc(readable, book.toc);
  const chapters: EpubChapter[] = readable.map((section, index) => ({
    index,
    label: labels[index] || `第 ${index + 1} 章`,
    href: section.id || '',
  }));

  const meta: EpubBookMeta = {
    title: pickLocalizedText(book.metadata?.title) || file.name,
    author: pickAuthor(book.metadata),
    fileName: file.name,
  };

  let activeChapter = -1;

  return {
    meta,
    chapters,
    async loadChapterBlobUrl(index: number) {
      const section = readable[index];
      if (!section?.load) throw new Error('章节不存在');
      const url = await section.load();
      if (!url) throw new Error('章节 HTML 加载失败');
      activeChapter = index;
      return url;
    },
    unloadChapter(index: number) {
      const section = readable[index];
      section?.unload?.();
      if (activeChapter === index) activeChapter = -1;
    },
    destroy() {
      for (const section of readable) section.unload?.();
      book.destroy?.();
    },
  };
}
