/**
 * Live web app test for ledger stats horizontal scroll.
 * Run: node scripts/verify-stats-hscroll-live.mjs
 */
import { chromium } from 'playwright';

const BASE = process.env.WB_URL || 'http://localhost:5173';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.getByRole('button', { name: '项目' }).click();
  await page.waitForSelector('.projects-page', { timeout: 10000 });

  const empty = await page.locator('.project-list-scroll .empty').first().textContent().catch(() => '');
  if (empty?.includes('暂无项目')) {
    await page.getByPlaceholder('新项目名称').fill('滚动条测试项目');
    await page.getByRole('button', { name: '新建' }).click();
    await page.waitForTimeout(800);
  }

  const projectBtn = page.locator('.project-list-item').first();
  await projectBtn.waitFor({ state: 'visible', timeout: 8000 });
  await projectBtn.click();
  await page.waitForTimeout(1200);

  const statsBtn = page.getByRole('button', { name: '数据统计' });
  await statsBtn.waitFor({ state: 'visible', timeout: 10000 });
  await statsBtn.click();
  await page.waitForSelector('.ledger-stats-table-hscroll', { timeout: 10000 });
  await page.waitForTimeout(500);

  const metrics = await page.evaluate(() => {
    const wrap = document.querySelector('.ledger-stats-table-wrap');
    const bar = document.querySelector('.ledger-stats-table-hscroll');
    const table = document.querySelector('.ledger-stats-table');
    const block = document.querySelector('.ledger-stats-table-block');
    if (!wrap || !bar || !table || !block) return { error: 'elements missing' };
    const barRect = bar.getBoundingClientRect();
    const blockRect = block.getBoundingClientRect();
    const barStyle = getComputedStyle(bar);
    return {
      tableWidth: table.offsetWidth,
      wrapClientWidth: wrap.clientWidth,
      barHeight: barRect.height,
      barTop: Math.round(barRect.top),
      barBottom: Math.round(barRect.bottom),
      blockBottom: Math.round(blockRect.bottom),
      barVisible: barRect.height >= 10 && barRect.width > 0 && barRect.bottom <= blockRect.bottom + 2,
      barHasThumb: bar.scrollWidth > bar.clientWidth + 1,
      needsScroll: table.offsetWidth > wrap.clientWidth + 1,
      barDisplay: barStyle.display,
      barOverflowX: barStyle.overflowX,
      innerWidth: bar.firstElementChild?.getBoundingClientRect().width ?? 0,
    };
  });

  console.log('live web metrics:', JSON.stringify(metrics, null, 2));

  if (metrics.error) throw new Error(metrics.error);

  if (!metrics.needsScroll) {
    console.log('NOTE: table fits viewport in preview data; bar still rendered.');
  }

  await page.locator('.ledger-stats-table-hscroll').evaluate((el) => { el.scrollLeft = 150; });
  await page.waitForTimeout(100);

  const synced = await page.evaluate(() => ({
    wrapScrollLeft: document.querySelector('.ledger-stats-table-wrap')?.scrollLeft ?? 0,
    barScrollLeft: document.querySelector('.ledger-stats-table-hscroll')?.scrollLeft ?? 0,
  }));
  console.log('sync:', synced);

  const ok = metrics.barVisible
    && metrics.barHeight >= 10
    && (metrics.needsScroll ? metrics.barHasThumb : true)
    && (!metrics.needsScroll || synced.wrapScrollLeft > 0);

  console.log(ok ? 'PASS: web horizontal scrollbar' : 'FAIL: web horizontal scrollbar');
  process.exit(ok ? 0 : 1);
} catch (e) {
  console.error('FAIL:', e.message);
  process.exit(1);
} finally {
  await browser.close();
}
