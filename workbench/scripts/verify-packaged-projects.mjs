/**
 * Smoke test packaged Electron app project module.
 */
import { _electron as electron } from 'playwright';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const exe = join(__dirname, '../release-new/win-unpacked/个人工作台.exe');

const app = await electron.launch({ executablePath: exe, args: ['.'] });
const page = await app.firstWindow();
await page.waitForLoadState('domcontentloaded');
await page.waitForTimeout(2500);

const logs = [];
page.on('console', (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));

await page.getByRole('button', { name: '项目' }).click();
await page.waitForTimeout(1500);

const before = await page.evaluate(async () => {
  const count = document.querySelectorAll('.project-list-item').length;
  const empty = document.querySelector('.project-list-scroll .empty')?.textContent?.trim() || '';
  const mainVisible = !!document.querySelector('.projects-page-main');
  let listError = '';
  try {
    const list = await window.workbench?.projects.list();
    return { count, empty, mainVisible, apiCount: list?.length ?? -1, listError };
  } catch (e) {
    listError = e instanceof Error ? e.message : String(e);
    return { count, empty, mainVisible, apiCount: -1, listError };
  }
});
console.log('before create:', before);

await page.getByPlaceholder('新项目名称').fill('exe测试项目');
await page.getByRole('button', { name: '新建' }).click();
await page.waitForTimeout(2000);

const after = await page.evaluate(() => ({
  count: document.querySelectorAll('.project-list-item').length,
  mainVisible: !!document.querySelector('.projects-page-main'),
  selected: document.querySelector('.project-list-item.active')?.textContent?.trim() || '',
  header: document.querySelector('.project-info-summary-card')?.textContent?.slice(0, 40) || '',
}));
console.log('after create:', after);
console.log('logs:', logs.slice(-20));

await app.close();
const ok = after.count > 0 && after.mainVisible;
console.log(ok ? 'PASS packaged projects' : 'FAIL packaged projects');
process.exit(ok ? 0 : 1);
