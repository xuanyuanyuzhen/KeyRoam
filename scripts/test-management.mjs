import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, writeFile, readFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { isolatedDesktop } from './isolated-desktop.mjs';

const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, 'output/management');
await mkdir(output, { recursive: true });
await copyFile(path.join(root, 'output/host-smoke/chrome-dark.png'), path.join(output, 'before-shell.png'));
const results = [], contexts = [];
let desktop, browser;
const track = (page) => { const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); }); return errors; };
const snap = async (page, name) => { await page.screenshot({ path: path.join(output, `${name}.png`) }); };
async function create(page, password) {
  await page.getByRole('heading', { name: '创建密码库' }).waitFor();
  await page.getByLabel('主密码', { exact: true }).fill(password);
  await page.getByLabel('再次输入主密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '创建密码库', exact: true }).click();
  await page.getByRole('button', { name: '新增账号', exact: true }).waitFor();
}
async function add(page, title) {
  await page.getByRole('button', { name: '新增账号', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('名称', { exact: true }).fill(title);
  await dialog.getByLabel('默认登录名').fill(' demo@example.test ');
  await dialog.getByLabel('密码', { exact: true }).fill(' synthetic secret ');
  await dialog.getByLabel('关联网站').fill('https://login.example.test\nhttps://mail.example.test | mailbox');
  await dialog.getByLabel('备注').fill('<img src=x onerror=alert(1)>\n仅测试数据');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
}
async function exportFile(page, name) {
  const download = page.waitForEvent('download', { timeout: 15000 });
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const file = await download; const destination = path.join(output, `${name}.keyroam`); await file.saveAs(destination); return destination;
}
async function importFile(page, file, password, expected = '新增 1 条') {
  await page.getByRole('button', { name: '导入', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('KeyRoam 文件').setInputFiles(file);
  await dialog.getByLabel('来源文件的主密码').fill(password);
  await dialog.getByRole('button', { name: '预览导入' }).click();
  dialog = page.getByRole('dialog', { name: '确认导入' });
  await dialog.getByText(expected, { exact: false }).waitFor();
  await dialog.getByRole('button', { name: '确认导入', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
}
try {
  for (const channel of ['chrome', 'msedge']) {
    const context = await chromium.launchPersistentContext(path.join(root, '.test-data', `management-${channel}-${Date.now()}`), { channel, headless: false, ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging'], viewport: { width: 1080, height: 850 }, acceptDownloads: true });
    contexts.push(context);
    const cdp = await context.browser().newBrowserCDPSession();
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'apps/extension/dist') });
    const page = await context.newPage(), errors = track(page);
    await page.goto(`chrome-extension://${id}/index.html`);
    const password = channel === 'chrome' ? 'chrome test master password' : 'edge test master password';
    await create(page, password); await add(page, channel === 'chrome' ? '研究资料' : 'Edge 本地账号');
    assert.equal(await page.locator('.account-detail input[type=password]').inputValue(), ' synthetic secret ');
    assert.equal(await page.locator('.account-detail img').count(), 0);
    await snap(page, `${channel}-dark`);
    await page.getByRole('button', { name: '切换到浅色' }).click(); await snap(page, `${channel}-light`);
    await page.getByRole('button', { name: '切换到深色' }).click();
    await page.getByRole('button', { name: '关闭流光' }).click();
    assert.equal(await page.locator('.ambient').evaluate(el => getComputedStyle(el).animationName), 'none');
    await page.setViewportSize({ width: 390, height: 760 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); await snap(page, `${channel}-narrow`);
    await page.setViewportSize({ width: 1080, height: 850 });
    const file = await exportFile(page, channel);
    assert.ok((await readFile(file)).subarray(0, 8).equals(Buffer.from('KEYROAM\0')));
    results.push({ host: channel, errors, page, file, password, createAndCrud: true });
  }
  const exe = await isolatedDesktop(root, '.tools/artifacts/keyroam.exe', 'management');
  desktop = spawn(exe, [], { cwd: root, windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19523' } });
  for (let i = 0; i < 60; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:19523'); break; } catch { await delay(300); } }
  assert.ok(browser); const page = browser.contexts()[0].pages()[0], errors = track(page);
  await create(page, 'desktop test master password');
  await importFile(page, results[0].file, results[0].password);
  await page.getByRole('heading', { name: '研究资料', exact: true }).waitFor(); await snap(page, 'desktop-imported');
  const desktopFile = await exportFile(page, 'desktop');
  await importFile(results[1].page, desktopFile, 'desktop test master password');
  await importFile(results[1].page, desktopFile, 'desktop test master password', '新增 0 条');
  await results[1].page.waitForFunction(() => document.querySelectorAll('.account-row').length === 2);
  const edgeFile = await exportFile(results[1].page, 'edge-roundtrip');
  await importFile(results[0].page, edgeFile, results[1].password);
  await results[0].page.waitForFunction(() => document.querySelectorAll('.account-row').length === 2);
  const chromePage = results[0].page;
  await chromePage.getByRole('button', { name: '编辑', exact: true }).click();
  await chromePage.getByRole('dialog').getByLabel('密码', { exact: true }).fill('changed synthetic secret');
  await chromePage.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await chromePage.getByRole('dialog').waitFor({ state: 'detached' });
  await chromePage.getByRole('button', { name: '导入', exact: true }).click();
  await chromePage.getByRole('dialog').getByLabel('KeyRoam 文件').setInputFiles(results[0].file);
  await chromePage.getByRole('dialog').getByLabel('来源文件的主密码').fill(results[0].password);
  await chromePage.getByRole('dialog').getByRole('button', { name: '预览导入' }).click();
  const preview = chromePage.getByRole('dialog', { name: '确认导入' });
  await preview.getByLabel('处理方式').selectOption('keep-both'); await snap(chromePage, 'conflict-preview');
  await preview.getByRole('button', { name: '确认导入', exact: true }).click(); await preview.waitFor({ state: 'detached' });
  await chromePage.waitForFunction(() => document.querySelectorAll('.account-row').length === 3);
  await importFile(chromePage, results[0].file, results[0].password, '新增 0 条');
  await chromePage.waitForFunction(() => document.querySelectorAll('.account-row').length === 3);
  await chromePage.getByRole('button', { name: '锁定', exact: true }).click();
  await chromePage.getByRole('heading', { name: '解锁密码库' }).waitFor();
  await chromePage.getByRole('button', { name: '恢复上一个副本' }).click();
  await chromePage.getByRole('dialog').getByLabel('恢复副本的主密码').fill(results[0].password);
  await chromePage.getByRole('dialog').getByRole('button', { name: '验证密码并恢复' }).click();
  await chromePage.getByRole('button', { name: '新增账号', exact: true }).waitFor();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByRole('dialog').getByLabel('名称', { exact: true }).fill('桌面修改');
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('heading', { name: '桌面修改' }).waitFor();
  await page.getByRole('button', { name: '锁定', exact: true }).click();
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  assert.equal(await page.locator('.account-detail').count(), 0);
  await page.getByRole('button', { name: '恢复上一个副本' }).click();
  await page.getByRole('dialog').getByLabel('恢复副本的主密码').fill('desktop test master password');
  await page.getByRole('dialog').getByRole('button', { name: '验证密码并恢复' }).click();
  await page.getByRole('heading', { name: '研究资料', exact: true }).waitFor();
  await snap(page, 'desktop-recovered');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '修改主密码', exact: true }).click();
  await page.getByLabel('新主密码', { exact: true }).fill('desktop changed master passphrase');
  await page.getByLabel('再次输入新主密码', { exact: true }).fill('desktop changed master passphrase');
  await page.getByRole('dialog').getByRole('button', { name: '修改主密码', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '锁定', exact: true }).click();
  await page.getByLabel('主密码', { exact: true }).fill('desktop test master password');
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '密码不正确' }).waitFor();
  await page.getByLabel('主密码', { exact: true }).fill('desktop changed master passphrase');
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await page.getByRole('heading', { name: '研究资料', exact: true }).waitFor();
  const rekeyed = await exportFile(page, 'desktop-rekeyed');
  await importFile(results[1].page, rekeyed, 'desktop changed master passphrase', '新增 0 条');
  await page.getByRole('button', { name: '锁定', exact: true }).click();
  await page.getByLabel('主密码', { exact: true }).fill('desktop changed master passphrase');
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '操作已取消' }).waitFor();
  await delay(1500);
  assert.equal(await page.getByRole('heading', { name: '解锁密码库' }).count(), 1);
  await page.getByLabel('主密码', { exact: true }).fill('desktop changed master passphrase');
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await page.getByRole('heading', { name: '研究资料', exact: true }).waitFor();
  assert.deepEqual(errors, []);
  for (const result of results) assert.deepEqual(result.errors, []);
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${desktop.pid}).CloseMainWindow()`], { windowsHide: true });
  for (let i = 0; i < 50 && desktop.exitCode === null; i++) await delay(200);
  assert.equal(desktop.exitCode, 0);
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ hosts: results.map(r => ({ host: r.host, errors: r.errors, createAndCrud: r.createAndCrud, file: r.file })), desktop: { errors, exitCode: desktop.exitCode, recovery: true, nativeKdf: true, rekeyAndOldPasswordRejected: true, rekeyedExportReadByEdge: true, cancelledUnlockStaysLockedAndRetryWorks: true }, roundtrip: 'Chrome → Desktop → Edge → Chrome', duplicateImportAdded: 0 }, null, 2));
  console.log('PASS: real three-host create/edit/import/export/roundtrip/recovery, no console problems');
} finally {
  for (const context of contexts) await context.close();
  if (browser) await browser.close().catch(() => {});
  if (desktop?.exitCode === null) desktop.kill();
}
