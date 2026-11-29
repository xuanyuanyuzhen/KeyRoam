import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { isolatedDesktop } from './isolated-desktop.mjs';

const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, 'output/bookmark');
await mkdir(output, { recursive: true });
const exe = await isolatedDesktop(root, '.tools/artifacts/keyroam.exe', 'bookmark', { resident: true });
const directory = path.dirname(exe), vaultFolder = path.join(directory, 'keyroam-data/vault');
await mkdir(vaultFolder, { recursive: true });
await copyFile(path.join(root, '.test-data/scale/1000.keyroam'), path.join(vaultFolder, 'current'));
const stage = path.join(output, 'stage'), stop = path.join(output, `stop-${Date.now()}`), csv = path.join(output, 'memory.csv');
let app, browser, sampler;
const errors = [];
async function launch(args = []) {
  app = spawn(exe, args, { windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19713' } });
  for (let i = 0; i < 60; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:19713'); break; } catch { await delay(300); } }
  assert.ok(browser); const page = browser.contexts()[0].pages()[0];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  return page;
}
const close = () => execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${app.pid}).CloseMainWindow()`], { windowsHide: true });
async function settings(page, policy) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('点击窗口关闭按钮').selectOption(policy);
  assert.equal(await page.getByLabel('开机自启为书签').isChecked(), false);
  await page.getByRole('button', { name: '保存桌面设置' }).click();
  await page.getByText('桌面设置已保存。', { exact: true }).first().waitFor();
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
}
try {
  let page = await launch();
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  await page.getByLabel('主密码', { exact: true }).fill('scale test only master passphrase');
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await page.getByRole('heading', { name: '示例账号 0000', exact: true }).waitFor();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  assert.equal(await page.getByLabel('点击窗口关闭按钮').inputValue(), 'bookmark');
  assert.equal(await page.getByLabel('开机自启为书签').isChecked(), false);
  await page.screenshot({ path: path.join(output, 'settings.png') });
  await page.getByLabel('闲置锁定（分钟）').fill('1');
  await page.getByRole('button', { name: '保存锁定时间' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await writeFile(stage, 'collapsing');
  sampler = spawn('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/sample-memory.ps1'), '-RootPid', String(app.pid), '-OutputFile', csv, '-StageFile', stage, '-StopFile', stop], { windowsHide: true, stdio: 'inherit' });
  close(); await page.getByRole('button', { name: '展开 KeyRoam' }).waitFor();
  assert.equal(app.exitCode, null);
  assert.equal(await page.locator('.account-detail input').count(), 0);
  assert.equal(browser.contexts()[0].pages().length, 1);
  const width = await page.evaluate(() => innerWidth);
  assert.ok(width >= 24 && width <= 60, 'Bookmark must remain a narrow clickable strip at host DPI');
  await page.mouse.move(0, 0); await delay(200);
  const idleOpacity = await page.locator('.desktop-bookmark').evaluate(e => Number(getComputedStyle(e).opacity));
  await page.screenshot({ path: path.join(output, 'bookmark-idle.png'), omitBackground: true });
  await page.getByRole('button', { name: '展开 KeyRoam' }).hover(); await delay(200);
  const hoverOpacity = await page.locator('.desktop-bookmark').evaluate(e => Number(getComputedStyle(e).opacity));
  assert.ok(hoverOpacity > idleOpacity);
  await page.screenshot({ path: path.join(output, 'bookmark-hover.png'), omitBackground: true });
  await page.mouse.move(0, 0); await writeFile(stage, 'bookmark-idle'); await delay(65000);
  await page.getByRole('button', { name: '展开 KeyRoam' }).click();
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  assert.ok(await page.evaluate(() => innerWidth) >= 380);
  await writeFile(stage, 'expanded-locked');
  await page.getByLabel('主密码', { exact: true }).fill('scale test only master passphrase');
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await page.getByRole('heading', { name: '示例账号 0000', exact: true }).waitFor();
  await settings(page, 'exit');
  assert.equal((await readFile(path.join(directory, 'keyroam-data/desktop.preferences'), 'utf8')).trim(), 'exit');
  close(); for (let i = 0; i < 50 && app.exitCode === null; i++) await delay(200); assert.equal(app.exitCode, 0);
  await writeFile(stop, 'stop'); if (sampler.exitCode === null) await new Promise(resolve => sampler.once('exit', resolve));
  await browser.close().catch(() => {}); browser = undefined;
  page = await launch(['--bookmark']);
  await page.getByRole('button', { name: '展开 KeyRoam' }).waitFor();
  await page.getByRole('button', { name: '展开 KeyRoam' }).click();
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  close(); for (let i = 0; i < 50 && app.exitCode === null; i++) await delay(200); assert.equal(app.exitCode, 0);
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ result: 'PASS', defaultCloseToBookmark: true, singleWebview: true, noPlaintextDomWhileCollapsed: true, idleOpacity, hoverOpacity, realOneMinuteLockInBookmark: true, directExitPreferencePersists: true, startupArgumentStartsCollapsedAndLocked: true, loginAutostartDefaultsOff: true, nativeTrayMenuClick: 'MANUAL', realWindowsLogin: 'NOT_RUN', errors, directory }, null, 2));
  console.log('PASS: real close → bookmark → timed lock → expand, single WebView, settings/exit, cold startup');
} finally { await writeFile(stop, 'stop'); if (browser) await browser.close().catch(() => {}); if (app?.exitCode === null) app.kill(); }
