/**
 * 用真实 EPUB 验证：误标 note + 损坏缓存 → EPUB 阅读器（通过本地 HTTP 提供文件，避免 localStorage 爆掉）
 */
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const BASE = process.env.VITE_URL || 'http://localhost:5175';
const STORAGE_KEY = 'personal-workbench-preview-v1';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const epubPath = path.join(root, '《都-市-武-圣》（校对版全本）作者：河-帅.epub');
const ITEM_TITLE = '《都-市-武-圣》（校对版本全本）作者：河-帅';
const ITEM_ID = 'verify-real-epub';

const brokenHtml = `<div class="office-preview ebook-preview" data-faithful-ebook="1"><header class="ebook-meta"><h2 class="ebook-title">${ITEM_TITLE}</h2></header><div class="ebook-body"><section class="ebook-chapter"><h3 class="ebook-chapter-title">第1章</h3><div class="ebook-chapter-html">version="1.0" encoding="utf-8" ?&gt;</div></section></div></div>`;

function startEpubServer() {
  return new Promise((resolve) => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/epub+zip', 'Access-Control-Allow-Origin': '*' });
      createReadStream(epubPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ server, url: `http://127.0.0.1:${port}/book.epub` });
    });
  });
}

async function main() {
  statSync(epubPath);
  const { server, url: epubUrl } = await startEpubServer();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  try {
    await page.goto(BASE, { waitUntil: 'networkidle', timeout: 120000 });
    await page.locator('button:has-text("知识库")').click();

    await page.evaluate(
      async ({ storageKey, itemTitle, broken, itemId, epubUrl: fetchUrl }) => {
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
          state.knowledgeFolders = [{ id: 'vf1', parent_id: '', name: '312', created_at: new Date().toISOString() }];
        }
        state.knowledgeItems = (state.knowledgeItems || []).filter((it) => it.title !== itemTitle);
        state.knowledgeItems.unshift({
          id: itemId,
          folder_id: state.knowledgeFolders[0].id,
          title: itemTitle,
          item_type: 'note',
          file_ext: '',
          file_path: `workbench-blob://${itemId}`,
          content_html: broken,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        localStorage.setItem(storageKey, JSON.stringify(state));
      },
      { storageKey: STORAGE_KEY, itemTitle: ITEM_TITLE, broken: brokenHtml, itemId: ITEM_ID, epubUrl },
    );

    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('button:has-text("知识库")').click();
    await page.waitForTimeout(800);
    await page.locator('text=312').first().click({ timeout: 8000 }).catch(() => undefined);
    await page.locator(`text=${ITEM_TITLE.slice(0, 8)}`).first().click({ timeout: 15000 });
    await page.waitForTimeout(15000);

    const ui = await page.evaluate(() => {
      const card = document.querySelector('.knowledge-preview-card');
      const text = (card?.textContent || '').replace(/\s+/g, ' ').trim();
      return {
        hasEpubApp: Boolean(card?.querySelector('.knowledge-epub-app')),
        hasXmlLeak: text.includes('version="1.0" encoding="utf-8"'),
        hasChapterNav: Boolean(card?.querySelector('.knowledge-epub-chapter-list, .knowledge-epub-sidebar')),
        snippet: text.slice(0, 300),
      };
    });

    console.log('UI:', ui);
    if (ui.hasXmlLeak) {
      console.error('FAIL: 仍显示损坏的 XML 碎片');
      process.exit(1);
    }
    if (!ui.hasEpubApp) {
      console.error('FAIL: 未进入 EPUB 阅读器');
      process.exit(1);
    }
    console.log('OK: 真实 EPUB 已走阅读器，无 XML 碎片');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
