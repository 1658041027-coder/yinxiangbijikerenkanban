/**
 * 用真实 AZW3 验证知识库预览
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
      { storageKey: STORAGE_KEY, itemTitle: name, itemId: 'verify-azw3', bookUrl },
    );

    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('button:has-text("知识库")').click();
    await page.waitForTimeout(600);
    await page.locator('text=测试').first().click({ timeout: 8000 }).catch(() => undefined);
    await page.locator(`text=${name.slice(0, 6)}`).first().click({ timeout: 15000 });
    await page.waitForTimeout(60000);

    const ui = await page.evaluate(() => {
      const card = document.querySelector('.knowledge-preview-card');
      const text = (card?.textContent || '').replace(/\s+/g, ' ').trim();
      return {
        hasWarning: Boolean(card?.querySelector('.office-warning')),
        hasChapter: Boolean(card?.querySelector('.ebook-chapter')),
        hasEbookHost: Boolean(card?.querySelector('.knowledge-ebook-preview-host')),
        textLen: text.length,
        snippet: text.slice(0, 400),
      };
    });

    console.log('file:', name);
    console.log('UI:', ui);

    if (ui.hasWarning && !ui.hasChapter) {
      console.error('FAIL: 仅显示错误提示，未解析出章节');
      process.exit(1);
    }
    if (!ui.hasChapter && ui.textLen < 100) {
      console.error('FAIL: 预览内容过少');
      process.exit(1);
    }
    console.log('OK: AZW3 预览成功');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
