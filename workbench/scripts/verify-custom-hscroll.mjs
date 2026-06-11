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
  await page.getByPlaceholder('新项目名称').fill('滚动条测试');
  await page.getByRole('button', { name: '新建' }).click();
  await page.waitForTimeout(500);
}
await page.locator('.project-list-item').first().click();
await page.waitForTimeout(800);
await page.getByRole('button', { name: '数据统计' }).click();
await page.waitForSelector('.ledger-stats-modal-overlay');
for (let i = 0; i < 5; i++) {
  const addBtn = page.getByRole('button', { name: '+ 添加维度' });
  if (await addBtn.isVisible()) await addBtn.click();
}
await page.waitForTimeout(600);

const before = await page.evaluate(() => {
  const rail = document.querySelector('.ledger-stats-hscroll-rail');
  const thumb = document.querySelector('.ledger-stats-hscroll-thumb');
  const wrap = document.querySelector('.ledger-stats-table-wrap');
  const tr = thumb?.getBoundingClientRect();
  const rr = rail?.getBoundingClientRect();
  return {
    railExists: !!rail,
    thumbExists: !!thumb,
    railHeight: rr?.height ?? 0,
    thumbWidth: tr?.width ?? 0,
    needsScroll: (wrap?.scrollWidth ?? 0) > (wrap?.clientWidth ?? 0) + 1,
    wrapScrollLeft: wrap?.scrollLeft ?? 0,
  };
});

const thumb = page.locator('.ledger-stats-hscroll-thumb');
const box = await thumb.boundingBox();
if (box) {
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2);
  await page.mouse.up();
}
await page.waitForTimeout(200);

const after = await page.evaluate(() => ({
  wrapScrollLeft: document.querySelector('.ledger-stats-table-wrap')?.scrollLeft ?? 0,
}));
console.log('before:', before);
console.log('after drag:', after);
await page.locator('.ledger-stats-table-shell').screenshot({ path: join(out, 'custom-scroll.png') });
const ok = before.railExists && before.thumbExists && before.railHeight >= 20
  && (!before.needsScroll || (before.thumbWidth >= 40 && after.wrapScrollLeft > 0));
console.log(ok ? 'PASS custom scrollbar' : 'FAIL');
await browser.close();
process.exit(ok ? 0 : 1);
