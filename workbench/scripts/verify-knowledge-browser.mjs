/**
 * 浏览器验证：误存为 note 的 mobi 条目在知识库中不应出现纯空白预览
 */
import { chromium } from 'playwright';

const BASE = process.env.VITE_URL || 'http://localhost:5175';
const STORAGE_KEY = 'personal-workbench-preview-v1';
const ITEM_TITLE = 'verify-corrupt.mobi';

async function seedAndInject(page) {
  return page.evaluate(
    async ({ storageKey, itemTitle }) => {
      const stubHtml = '<div data-faithful-ebook="1" hidden></div>';
      const mobiHead = new Uint8Array(78);
      mobiHead.set([0x42, 0x4f, 0x4f, 0x4b], 60);
      const blob = new Blob([mobiHead], { type: 'application/octet-stream' });
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });

      const defaults = {
        levels: [{ id: 'level-high', name: '高' }],
        importantNotes: [],
        tasks: [],
        todos: [],
        meetings: [],
        projects: [],
        modules: [],
        moduleColumns: [],
        moduleRows: [],
        projectNotes: [],
        problemCategories: [],
        problems: [],
        quizCategories: [],
        quiz: [],
      };
      let state;
      try {
        state = { ...defaults, ...JSON.parse(localStorage.getItem(storageKey) || '{}') };
      } catch {
        state = { ...defaults };
      }
      if (!state.knowledgeFolders?.length) {
        state.knowledgeFolders = [{ id: 'vf1', parent_id: '', name: '验证', created_at: new Date().toISOString() }];
      }
      state.knowledgeItems = (state.knowledgeItems || []).filter((it) => it.title !== itemTitle);
      state.knowledgeItems.unshift({
        id: 'verify-corrupt-mobi',
        folder_id: state.knowledgeFolders[0].id,
        title: itemTitle,
        item_type: 'note',
        file_ext: '.mobi',
        file_path: dataUrl,
        content_html: stubHtml,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      localStorage.setItem(storageKey, JSON.stringify(state));
      return state.knowledgeFolders[0].id;
    },
    { storageKey: STORAGE_KEY, itemTitle: ITEM_TITLE },
  );
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  await page.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.locator('button:has-text("知识库")').click({ timeout: 10000 });
  await page.waitForTimeout(500);
  const folderId = await seedAndInject(page);
  await page.reload({ waitUntil: 'networkidle', timeout: 60000 });
  await page.locator('button:has-text("知识库")').click({ timeout: 10000 });
  await page.waitForTimeout(1000);

  await page.locator('text=验证').first().click({ timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  await page.locator(`text=${ITEM_TITLE}`).first().click({ timeout: 15000 });
  await page.waitForTimeout(5000);

  const ui = await page.evaluate(() => {
    const card = document.querySelector('.knowledge-preview-card');
    const empty = card?.querySelector('.preview-box.empty');
    const epub = card?.querySelector('.knowledge-epub-app');
    const ebook = card?.querySelector('.knowledge-ebook-preview-host, .knowledge-faithful-preview--ebook');
    const warn = card?.querySelector('.office-warning');
    const loading = card?.querySelector('.knowledge-epub-text-loading')
      || (card?.textContent || '').includes('正在加载');
    const text = (card?.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      hasCard: Boolean(card),
      blank: Boolean(empty) && !epub && !ebook && !warn && text.length < 30,
      hasEpub: Boolean(epub),
      hasEbook: Boolean(ebook),
      hasWarn: Boolean(warn),
      hasLoading: Boolean(loading),
      textLen: text.length,
      snippet: text.slice(0, 120),
    };
  });

  console.log('UI check:', ui);
  await browser.close();

  if (!ui.hasCard) {
    console.error('FAIL: 未找到预览卡片');
    process.exit(1);
  }
  if (ui.blank) {
    console.error('FAIL: 右侧仍为纯空白（note 模式 + stub）');
    process.exit(1);
  }
  if (!ui.hasEpub && !ui.hasEbook && !ui.hasWarn && !ui.hasLoading && ui.textLen < 40) {
    console.error('FAIL: 预览区无实质内容');
    process.exit(1);
  }

  console.log('OK: 误存为 note 的 mobi 已走电子书预览路径（非空白笔记）');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
