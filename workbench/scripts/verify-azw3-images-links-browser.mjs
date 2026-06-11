/**
 * 浏览器内验证 AZW3：图片可显示、目录链接可跳转
 */
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const BASE = process.env.VITE_URL || 'http://localhost:5175';
const STORAGE_KEY = 'personal-workbench-preview-v1';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

function findAzw3() {
  const name = readdirSync(root).find((n) => n.toLowerCase().endsWith('.azw3'));
  if (!name) throw new Error('未找到 .azw3 测试文件');
  return { name, path: path.join(root, name) };
}

function startFileServer(filePath) {
  return new Promise((resolve) => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/vnd.amazon.mobi8+azw3', 'Access-Control-Allow-Origin': '*' });
      createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ server, url: `http://127.0.0.1:${port}/book.azw3` });
    });
  });
}

async function main() {
  const { name, path: filePath } = findAzw3();
  statSync(filePath);
  const { server, url: bookUrl } = await startFileServer(filePath);

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  try {
    await page.goto(BASE, { waitUntil: 'networkidle', timeout: 120000 });
    await page.locator('button:has-text("知识库")').click();

    await page.evaluate(
      async ({ storageKey, itemTitle, itemId, bookUrl: fetchUrl }) => {
        const res = await fetch(fetchUrl);
        const blob = await res.blob();
        await new Promise((resolve, reject) => {
          const req = indexedDB.open('personal-workbench-knowledge-blobs', 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
          };
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('files', 'readwrite');
            tx.oncomplete = () => { db.close(); resolve(undefined); };
            tx.onerror = () => reject(tx.error);
            tx.objectStore('files').put(blob, itemId);
          };
        });

        const defaults = {
          levels: [{ id: 'level-high', name: '高' }],
          importantNotes: [], tasks: [], todos: [], meetings: [], projects: [],
          modules: [], moduleColumns: [], moduleRows: [], projectNotes: [],
          problemCategories: [], problems: [], quizCategories: [], quiz: [],
        };
        const state = { ...defaults, ...JSON.parse(localStorage.getItem(storageKey) || '{}') };
        if (!state.knowledgeFolders?.length) {
          state.knowledgeFolders = [{ id: 'vf1', parent_id: '', name: '测试', created_at: new Date().toISOString() }];
        }
        state.knowledgeItems = (state.knowledgeItems || []).filter((it) => it.title !== itemTitle);
        state.knowledgeItems.unshift({
          id: itemId,
          folder_id: state.knowledgeFolders[0].id,
          title: itemTitle,
          item_type: 'file',
          file_ext: '.azw3',
          file_path: `workbench-blob://${itemId}`,
          content_html: '<div data-faithful-ebook="1"></div>',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        localStorage.setItem(storageKey, JSON.stringify(state));
      },
      { storageKey: STORAGE_KEY, itemTitle: name, itemId: 'verify-azw3-img', bookUrl },
    );

    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('button:has-text("知识库")').click();
    await page.locator('text=测试').first().click({ timeout: 8000 }).catch(() => undefined);
    await page.locator(`text=${name.slice(0, 6)}`).first().click({ timeout: 15000 });
    await page.waitForSelector('.knowledge-ebook-preview-host img', { timeout: 90000 });

    const result = await page.evaluate(() => {
      const host = document.querySelector('.knowledge-ebook-preview-host');
      if (!host) return { error: 'no host' };
      const imgs = [...host.querySelectorAll('img')];
      const titlepage = imgs.find((img) => /titlepage/i.test(img.alt || ''));
      const jumpLinks = [...host.querySelectorAll('a[data-mobi-jump]')];
      let scrollChanged = false;
      let picked = -1;
      for (let i = 0; i < jumpLinks.length; i += 1) {
        const link = jumpLinks[i];
        const chapterId = link.getAttribute('data-mobi-chapter');
        const selector = link.getAttribute('data-mobi-selector');
        if (!chapterId || !selector) continue;
        const chapterRoot = host.querySelector(
          `[data-ebook-chapter="${CSS.escape(chapterId)}"] .ebook-chapter-html`,
        );
        const dest = chapterRoot?.querySelector(selector);
        if (!dest) continue;
        const before = host.scrollTop;
        link.click();
        scrollChanged = host.scrollTop !== before || dest.getBoundingClientRect().top < host.getBoundingClientRect().top + 80;
        picked = i;
        if (scrollChanged) break;
      }
      return {
        imgCount: imgs.length,
        titlepageSrc: titlepage?.getAttribute('src')?.slice(0, 40) || '',
        titlepageComplete: titlepage?.complete ?? false,
        titlepageNaturalWidth: titlepage?.naturalWidth ?? 0,
        jumpLinkCount: jumpLinks.length,
        scrollChanged,
        pickedLink: picked,
      };
    });

    console.log(JSON.stringify({ file: name, ...result }, null, 2));

    const ok = result.titlepageNaturalWidth > 0
      && result.jumpLinkCount > 0
      && result.scrollChanged
      && result.pickedLink >= 0;
    if (!ok) {
      console.error('FAIL');
      process.exit(1);
    }
    console.log('OK: 图片与目录跳转');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
