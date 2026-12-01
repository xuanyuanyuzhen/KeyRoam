import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { isolatedDesktop } from './isolated-desktop.mjs';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'output', 'desktop-smoke');
await mkdir(output, { recursive: true });
const exe = await isolatedDesktop(root, '.tools/artifacts/keyroam.exe', 'desktop-smoke');
const app = spawn(exe, [], {
  cwd: root, windowsHide: true, stdio: 'ignore',
  env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: path.join(root, '.test-data', 'webview-smoke'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19222',
  },
});
let exited = false;
app.once('exit', () => { exited = true; });
app.once('error', error => { console.error(error); exited = true; });
let browser;
try {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (exited) throw new Error('Desktop exited before WebView2 became ready');
    try { browser = await chromium.connectOverCDP('http://127.0.0.1:19222'); break; }
    catch { await delay(500); }
  }
  assert.ok(browser, 'WebView2 CDP must be ready');
  const context = browser.contexts()[0];
  let page = context.pages()[0];
  if (!page) page = await context.waitForEvent('page');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (['error', 'warning'].includes(message.type())) errors.push(message.text()); });
  await page.getByRole('heading', { name: '创建密码库' }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: '创建密码库' }).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.screenshot({ path: path.join(output, 'desktop-dark.png') });
  await page.getByRole('button', { name: '切换到浅色' }).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.getByRole('button', { name: '关闭流光' }).click();
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'));
  await page.screenshot({ path: path.join(output, 'desktop-light.png') });
  assert.deepEqual(errors, []);
  const version = browser.version();
  // Close the real native window normally; do not treat killing the process as an exit test.
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${app.pid}).CloseMainWindow()`], { windowsHide: true });
  for (let attempt = 0; attempt < 30 && !exited; attempt++) await delay(200);
  assert.ok(exited, 'Native application must exit after closing its window');
  assert.equal(app.exitCode, 0);
  const result = { date: new Date().toISOString(), result: 'PASS', version, executableBytes: (await stat(exe)).size, exitCode: app.exitCode, errors };
  await writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (!exited) app.kill();
}
