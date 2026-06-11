/**
 * 验证电子书预览缓存：第二次打开应明显快于首次
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const BASE = process.env.VITE_URL || 'http://localhost:5175';
const STORAGE_KEY = 'personal-workbench-preview-v1';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

const name = readdirSync(root).find((n) => n.toLowerCase().endsWith('.azw3'));
if (!name) throw new Error('no azw3');

async function openAndMeasure(page, itemId) {
  await page.goto(BASE, { waitUntil: 'networkidle', timeout: 120000 });
  await page.evaluate(() => indexedDB.deleteDatabase('personal-workbench-ebook-preview-cache'));
  await page.reload({ waitUntil: 'networkidle' });

  const bytes = readFileSync(path.join(root, name));
  await page.evaluate(
    async ({ storageKey, itemTitle, itemId, buf }) => {
      const blob = new Blob([new Uint8Array(buf)], { type: 'application/vnd.amazon.mobi8+azw3' });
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
        updated_at: '2026-01-01T00:00:00.000Z',
        created_at: '2026-01-01T00:00:00.000Z',
      });
      localStorage.setItem(storageKey, JSON.stringify(state));
    },
    { storageKey: STORAGE_KEY, itemTitle: name, itemId, buf: [...bytes] },
  );

  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('button:has-text("知识库")').click();
  await page.locator('text=测试').first().click({ timeout: 8000 }).catch(() => undefined);

  const t0 = Date.now();
  await page.locator(`text=${name.slice(0, 6)}`).first().click({ timeout: 15000 });
  await page.waitForSelector('.knowledge-ebook-preview-host .ebook-chapter', { timeout: 120000 });
  const firstMs = Date.now() - t0;

  await page.locator('text=测试').first().click({ timeout: 3000 }).catch(() => undefined);
  const t1 = Date.now();
  await page.locator(`text=${name.slice(0, 6)}`).first().click({ timeout: 15000 });
  await page.waitForSelector('.knowledge-ebook-preview-host .ebook-chapter', { timeout: 120000 });
  const secondMs = Date.now() - t1;

  return { firstMs, secondMs };
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
try {
  const itemId = 'verify-cache-azw3';
  const { firstMs, secondMs } = await openAndMeasure(page, itemId);
  console.log(JSON.stringify({ firstMs, secondMs, faster: secondMs < firstMs * 0.5 }, null, 2));
  if (!(secondMs < firstMs * 0.5)) process.exit(1);
  console.log('OK: 缓存生效，二次打开更快');
} finally {
  await browser.close();
}
