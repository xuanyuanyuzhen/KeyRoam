import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Buffer } from 'node:buffer';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, copyFile, readFile, writeFile, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { isolatedDesktop } from './isolated-desktop.mjs';

const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, 'output/latency');
await mkdir(output, { recursive: true });
const lockPath = path.join(root, '.test-data/resource-measurement.lock');
const lock = await open(lockPath, 'wx');
const password = 'scale test only master passphrase', fixture = path.join(root, '.test-data/scale/1000.keyroam');
const results = [];
async function importSetup(page) {
  await page.getByRole('button', { name: '导入', exact: true }).click();
  await page.getByLabel('KeyRoam 文件').setInputFiles(fixture);
  await page.getByLabel('来源文件的主密码').fill(password);
}
async function measure(page, host) {
  const errors = [], samples = { search: [], export: [], copyLoginAcknowledged: [], importPreview: [], importUnchangedCommit: [] };
  page.on('pageerror', error => errors.push(error.message));
  const timed = async (name, iteration, operation) => {
    const start = performance.now(); await operation();
    if (iteration > 0) samples[name].push(performance.now() - start);
  };
  for (let iteration = 0; iteration < 6; iteration++) {
    await timed('search', iteration, async () => {
      await page.getByLabel('搜索账号或网站').fill('0999');
      await page.getByRole('heading', { name: '示例账号 0999', exact: true }).waitFor();
      assert.equal(await page.locator('.account-row').count(), 1);
    });
    await timed('export', iteration, async () => {
      const pending = page.waitForEvent('download');
      await page.getByRole('button', { name: '导出', exact: true }).click();
      const download = await pending, file = path.join(output, `${host}-${iteration}.keyroam`);
      await download.saveAs(file);
      assert.ok((await readFile(file)).subarray(0, 8).equals(Buffer.from('KEYROAM\0')));
    });
    await timed('copyLoginAcknowledged', iteration, async () => {
      await page.getByRole('button', { name: '复制登录名', exact: true }).click();
      await page.getByText('已复制登录名。', { exact: true }).first().waitFor();
    });
    await importSetup(page);
    await timed('importPreview', iteration, async () => {
      await page.getByRole('button', { name: '预览导入', exact: true }).click();
      await page.getByRole('dialog', { name: '确认导入' }).getByText('新增 0 条，相同 1000 条，需要选择 0 条。', { exact: true }).waitFor();
    });
    await timed('importUnchangedCommit', iteration, async () => {
      await page.getByRole('button', { name: '确认导入', exact: true }).click();
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await page.getByRole('heading', { name: '示例账号 0999', exact: true }).waitFor();
    });
    await page.getByLabel('搜索账号或网站').fill('0000');
    await page.getByRole('heading', { name: '示例账号 0000', exact: true }).waitFor();
  }
  assert.deepEqual(errors, []);
  await page.screenshot({ path: path.join(output, `${host}.png`) });
  const timings = Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, { samplesMs: values, medianMs: [...values].sort((a,b) => a-b)[2], maxMs: Math.max(...values) }]));
  results.push({ host, entries: 1000, timings, errors });
  await writeFile(path.join(output, 'management.json'), JSON.stringify({ results, note: 'Real UI, 1 warm-up + 5 samples. Includes automation and local file-save overhead. Import is the same 1000-entry source (no changes), not fresh bulk-add latency. Copy measures UI acknowledgement after the actual clipboard write; does not read the clipboard.' }, null, 2));
  console.log(`${host}: 1000-entry search/export/copy/import UI latency PASS`);
}
try {
  for (const channel of ['chrome', 'msedge']) {
    const context = await chromium.launchPersistentContext(path.join(root, '.test-data', `latency-${channel}-${Date.now()}`), { channel, headless: false, ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging'], viewport: { width: 1000, height: 760 }, acceptDownloads: true });
    try {
      const cdp = await context.browser().newBrowserCDPSession();
      const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'release', JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version, 'extension') });
      const page = await context.newPage(); await page.goto(`chrome-extension://${id}/index.html`);
      await page.getByLabel('主密码', { exact: true }).fill(password); await page.getByLabel('再次输入主密码').fill(password);
      await page.getByRole('button', { name: '创建密码库', exact: true }).click();
      await importSetup(page); await page.getByRole('button', { name: '预览导入', exact: true }).click();
      await page.getByRole('button', { name: '确认导入', exact: true }).click();
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await page.getByRole('heading', { name: '示例账号 0000', exact: true }).waitFor();
      await measure(page, channel);
    } finally { await context.close(); }
  }
  const executable = await isolatedDesktop(root, '.tools/artifacts/keyroam.exe', 'latency');
  const vault = path.join(path.dirname(executable), 'keyroam-data/vault'); await mkdir(vault, { recursive: true });
  await copyFile(fixture, path.join(vault, 'current'));
  const app = spawn(executable, [], { windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19683' } });
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:19683'); break; } catch { await delay(300); } }
    assert.ok(browser); const page = browser.contexts()[0].pages()[0];
    await page.getByLabel('主密码', { exact: true }).fill(password); await page.getByRole('button', { name: '解锁', exact: true }).click();
    await page.getByRole('heading', { name: '示例账号 0000', exact: true }).waitFor();
    await measure(page, 'desktop');
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${app.pid}).CloseMainWindow()`], { windowsHide: true });
    for (let i = 0; i < 50 && app.exitCode === null; i++) await delay(200); assert.equal(app.exitCode, 0);
  } finally { if (browser) await browser.close().catch(() => {}); if (app.exitCode === null) app.kill(); }
} finally { await lock.close(); await unlink(lockPath); }
