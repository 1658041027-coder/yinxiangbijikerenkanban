/**
 * Verifies ledger stats table horizontal scrollbar (matches production markup).
 * Run: node scripts/verify-stats-hscroll.mjs
 */
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const COL_COUNT = 12;
const COL_WIDTH = 140;
const TABLE_WIDTH = COL_COUNT * COL_WIDTH;
const colsHtml = Array.from({ length: COL_COUNT }, () => `<col style="width:${COL_WIDTH}px" />`).join('');
const headHtml = Array.from({ length: COL_COUNT }, (_, i) => `<th>列${i + 1}</th>`).join('');
const rowHtml = Array.from({ length: COL_COUNT }, (_, i) => `<td>数据${i + 1}</td>`).join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8" />
<link rel="stylesheet" href="file:///${join(__dirname, '../src/styles/global.css').replace(/\\/g, '/')}" />
<style>
body { margin: 0; background: #f3f4f6; }
.modal-card-ledger-stats {
  width: min(1120px, calc(100vw - 48px));
  height: min(88vh, 920px);
  min-height: min(680px, calc(100vh - 64px));
  max-height: calc(100vh - 48px);
  display: flex; flex-direction: column; overflow: hidden;
  margin: 24px auto; background: #fff; border-radius: 12px;
}
.modal-body.ledger-stats-modal-body {
  flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column;
  padding: 12px 28px 8px; gap: 14px;
}
.ledger-stats-config-scroll { flex-shrink: 0; max-height: 46%; height: 220px; overflow: auto; }
.config-box { height: 200px; background: #fafafa; }
</style></head><body>
<div class="modal-card-ledger-stats">
  <div class="modal-body ledger-stats-modal-body">
    <div class="ledger-stats-config-scroll"><div class="config-box"></div></div>
    <div class="ledger-stats-results">
      <div class="ledger-view-stats-summary"><span class="ledger-stat-chip">合计 <strong>962</strong> 份</span></div>
      <div class="ledger-stats-table-block" id="block">
        <div class="ledger-stats-table-shell">
          <div class="ledger-stats-table-wrap" id="wrap">
            <div class="ledger-stats-table-scroll-inner" style="width:${TABLE_WIDTH}px;min-width:${TABLE_WIDTH}px">
              <table class="ledger-stats-table" style="width:${TABLE_WIDTH}px;min-width:${TABLE_WIDTH}px">
                <colgroup>${colsHtml}</colgroup>
                <thead><tr>${headHtml}</tr></thead>
                <tbody><tr>${rowHtml}</tr></tbody>
              </table>
            </div>
          </div>
        </div>
        <div class="ledger-stats-table-hscroll" id="hscroll">
          <div class="ledger-stats-table-hscroll-inner" style="width:${TABLE_WIDTH}px"></div>
        </div>
      </div>
    </div>
  </div>
</div>
<script>
  const wrap = document.getElementById('wrap');
  const bar = document.getElementById('hscroll');
  let syncing = false;
  wrap.addEventListener('scroll', () => {
    if (syncing) return;
    syncing = true;
    bar.scrollLeft = wrap.scrollLeft;
    syncing = false;
  });
  bar.addEventListener('scroll', () => {
    if (syncing) return;
    syncing = true;
    wrap.scrollLeft = bar.scrollLeft;
    syncing = false;
  });
</script>
</body></html>`;

const outDir = join(__dirname, '.verify-tmp');
mkdirSync(outDir, { recursive: true });
const htmlPath = join(outDir, 'production-markup.html');
writeFileSync(htmlPath, html);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto(`file:///${htmlPath.replace(/\\/g, '/')}`);

const before = await page.evaluate(() => {
  const wrap = document.getElementById('wrap');
  const bar = document.getElementById('hscroll');
  const block = document.getElementById('block');
  const barRect = bar.getBoundingClientRect();
  const blockRect = block.getBoundingClientRect();
  return {
    tableWidth: wrap.querySelector('table').offsetWidth,
    wrapClientWidth: wrap.clientWidth,
    barVisible: barRect.height >= 12 && barRect.bottom <= blockRect.bottom + 1,
    barHasThumb: bar.scrollWidth > bar.clientWidth + 1,
    barOverflowX: getComputedStyle(bar).overflowX,
    wrapOverflowX: getComputedStyle(wrap).overflowX,
  };
});

await page.locator('#hscroll').evaluate((el) => { el.scrollLeft = 200; });
const afterScroll = await page.evaluate(() => ({
  wrapScrollLeft: document.getElementById('wrap').scrollLeft,
  barScrollLeft: document.getElementById('hscroll').scrollLeft,
}));

console.log('before:', before);
console.log('after scroll sync:', afterScroll);

const ok = before.barVisible
  && before.barHasThumb
  && before.tableWidth > before.wrapClientWidth
  && before.barOverflowX === 'scroll'
  && before.wrapOverflowX === 'auto'
  && afterScroll.wrapScrollLeft > 0
  && afterScroll.barScrollLeft > 0;

console.log(ok ? 'PASS: horizontal scrollbar works' : 'FAIL');
await browser.close();
process.exit(ok ? 0 : 1);
