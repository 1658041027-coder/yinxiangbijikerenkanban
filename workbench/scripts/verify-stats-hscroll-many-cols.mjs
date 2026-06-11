/**
 * Live web test: add many dimensions and verify horizontal scroll thumb.
 */
import { chromium } from 'playwright';

const BASE = process.env.WB_URL || 'http://localhost:5173';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '项目' }).click();
  await page.waitForSelector('.projects-page');

  if (await page.locator('.project-list-scroll .empty').first().isVisible().catch(() => false)) {
    await page.getByPlaceholder('新项目名称').fill('多列滚动测试');
    await page.getByRole('button', { name: '新建' }).click();
    await page.waitForTimeout(600);
  }

  await page.locator('.project-list-item').first().click();
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: '数据统计' }).click();
  await page.waitForSelector('.ledger-stats-table-hscroll');

  const addBtn = page.getByRole('button', { name: '+ 添加维度' });
  for (let i = 0; i < 8; i++) {
    if (await addBtn.isVisible()) await addBtn.click();
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(400);

  const metrics = await page.evaluate(() => {
    const wrap = document.querySelector('.ledger-stats-table-wrap');
    const bar = document.querySelector('.ledger-stats-table-hscroll');
    const table = document.querySelector('.ledger-stats-table');
    const inner = bar?.firstElementChild;
    return {
      colCount: table?.querySelectorAll('thead th').length ?? 0,
      tableWidth: table?.offsetWidth ?? 0,
      wrapClientWidth: wrap?.clientWidth ?? 0,
      innerWidth: inner?.getBoundingClientRect().width ?? 0,
      barHasThumb: (bar?.scrollWidth ?? 0) > (bar?.clientWidth ?? 0) + 1,
      needsScroll: (table?.offsetWidth ?? 0) > (wrap?.clientWidth ?? 0) + 1,
    };
  });
  console.log('many cols:', metrics);

  if (!metrics.needsScroll) {
    console.log('FAIL: expected overflow with many dimensions');
    process.exit(1);
  }

  await page.locator('.ledger-stats-table-hscroll').evaluate((el) => { el.scrollLeft = 200; });
  await page.waitForTimeout(100);
  const synced = await page.evaluate(() => ({
    wrap: document.querySelector('.ledger-stats-table-wrap')?.scrollLeft ?? 0,
    bar: document.querySelector('.ledger-stats-table-hscroll')?.scrollLeft ?? 0,
  }));
  console.log('sync:', synced);

  const ok = metrics.barHasThumb && synced.wrap > 0 && synced.bar > 0;
  console.log(ok ? 'PASS' : 'FAIL');
  process.exit(ok ? 0 : 1);
} catch (e) {
  console.error('FAIL:', e.message);
  process.exit(1);
} finally {
  await browser.close();
}
