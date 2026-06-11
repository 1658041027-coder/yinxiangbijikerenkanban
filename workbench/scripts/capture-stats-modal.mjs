import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const out = join(__dirname, '.verify-tmp');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
await page.goto('http://localhost:5173');
await page.getByRole('button', { name: '项目' }).click();
await page.waitForSelector('.projects-page');
if (await page.locator('.project-list-item').count() === 0) {
  await page.getByPlaceholder('新项目名称').fill('截图测试');
  await page.getByRole('button', { name: '新建' }).click();
  await page.waitForTimeout(500);
}
await page.locator('.project-list-item').first().click();
await page.waitForTimeout(800);
await page.getByRole('button', { name: '数据统计' }).click();
await page.waitForSelector('.ledger-stats-modal-overlay');
const addBtn = page.getByRole('button', { name: '+ 添加维度' });
for (let i = 0; i < 5; i++) {
  if (await addBtn.isVisible()) await addBtn.click();
}
await page.waitForTimeout(500);

const metrics = await page.evaluate(() => {
  const block = document.querySelector('.ledger-stats-table-block');
  const shell = document.querySelector('.ledger-stats-table-shell');
  const bar = document.querySelector('.ledger-stats-table-hscroll');
  const wrap = document.querySelector('.ledger-stats-table-wrap');
  const results = document.querySelector('.ledger-stats-results');
  const footer = document.querySelector('.ledger-stats-modal-footer');
  const br = (el) => el ? el.getBoundingClientRect() : null;
  return {
    block: br(block),
    shell: br(shell),
    bar: br(bar),
    wrap: br(wrap),
    results: br(results),
    footer: br(footer),
    barExists: !!bar,
    barStyle: bar ? getComputedStyle(bar).height : null,
    barDisplay: bar ? getComputedStyle(bar).display : null,
    barInViewport: bar ? (() => { const r = bar.getBoundingClientRect(); return r.bottom <= window.innerHeight && r.height > 0; })() : false,
  };
});
console.log(JSON.stringify(metrics, null, 2));
await page.screenshot({ path: join(out, 'modal-full.png'), fullPage: false });
const block = page.locator('.ledger-stats-table-block');
await block.screenshot({ path: join(out, 'table-block.png') });
console.log('screenshots saved');
await browser.close();
