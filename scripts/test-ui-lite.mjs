import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';

// Run from each checkout with --before or --after. Only an in-memory, synthetic store is used.
const root = path.resolve(import.meta.dirname, '..');
const before = process.argv.includes('--before');
const output = path.join(root, 'output/playwright/lite-v1', before ? 'before' : 'after');
await mkdir(output, { recursive: true });
const modules = ['ui/src/app', 'vault/src/index', 'crypto/src/envelope'];
const result = await build({
  configFile: false, logLevel: 'error',
  plugins: [{ name: 'fixture', resolveId(id) { if (id.endsWith('fixture')) return '\0fixture'; },
    load(id) { if (id === '\0fixture') return modules.map(name => `export * from ${JSON.stringify(path.join(root, 'packages', name + '.ts').replaceAll('\\', '/'))}`).join('\n'); } }],
  build: { write: false, lib: { entry: 'fixture', name: 'Demo', formats: ['iife'] } },
});
const bundle = (Array.isArray(result) ? result[0] : result).output.find(part => part.type === 'chunk').code;
const css = await readFile(path.join(root, 'packages/ui/src/style.css'), 'utf8');
const desktop = await readFile(path.join(root, 'apps/desktop/src/desktop.css'), 'utf8');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const metrics = { chrome: browser.version(), entries: 5000, samples: [] };
const errors = [];
async function open(platform, width, height, size) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce', locale: 'zh-CN' });
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><div id="app"></div></html>' }));
  await page.goto(`http://localhost/${platform === 'popup' ? 'popup' : 'index'}.html`);
  await page.addStyleTag({ content: css + (platform === 'desktop' ? desktop : '') });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(async ({ size, platform }) => {
    const { Vault, dispatch, importKey, encryptPayload, mountVault } = globalThis.Demo;
    const origin = 'https://mail.example.test';
    const names = ['工作邮箱', '设计资料库', '团队日历', '代码仓库', '家庭相册', '旅行笔记', '云盘备份', '在线书房', '会议室预订', '摄影社区'];
    const hosts = ['mail', 'design', 'calendar', 'git', 'photo', 'travel', 'drive', 'books', 'meet', 'camera'];
    const time = '2026-12-01T00:00:00.000Z';
    async function syntheticStore() {
      const entries = Array.from({ length: size }, (_, i) => ({
        id: globalThis.crypto.randomUUID(), title: size > 100 ? `账号 ${String(i).padStart(4, '0')}` : names[i % names.length] + (i >= 10 ? ` ${i}` : ''),
        username: ['lin', 'jane', 'alex'][i % 3] + (i >= 10 ? i : '') + '@example.test', password: 'synthetic-only',
        notes: '仅用于界面预览的示例账号。', createdAt: time, updatedAt: time,
        sites: [{ origin: platform === 'popup' ? origin : `https://${hosts[i % hosts.length]}.example.test`, usernameOverride: null }],
      }));
      const key = globalThis.crypto.getRandomValues(new Uint8Array(32));
      const bytes = await encryptPayload({ schemaVersion: 1, vaultId: globalThis.crypto.randomUUID(), entries, importAliases: [] }, await importKey(key), new Uint8Array(16));
      const vault = new Vault({ read: async () => ({ revision: 'test', bytes }) });
      const ticket = await vault.beginKdf('unlock');
      await vault.finishKdf(ticket.id, key);
      return vault;
    }
    const vault = await syntheticStore();
    const state = globalThis.probe = { responseBytes: 0 };
    const api = { cancel() {}, onEvent(fn) { state.notify = fn; }, async call(method, args) {
      if (method === 'site.context') return { origin: platform === 'popup' ? origin : undefined };
      if (method === 'record.status') return { enabled: false };
      if (method === 'record.list') return [];
      if (method === 'desktop.settings') return { closeToBookmark: true, autostart: false };
      const value = await dispatch(vault, { method, args });
      if (method === 'list') state.responseBytes = new globalThis.TextEncoder().encode(JSON.stringify(value)).length;
      return value;
    } };
    mountVault(document.querySelector('#app'), api, platform === 'desktop' ? 'desktop' : 'extension', 'test');
  }, { size, platform });
  await page.locator('.account-detail h2').waitFor();
  return page;
}
const snap = (page, name) => page.screenshot({ path: path.join(output, name + '.png') });
async function measure(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize, embedderHeapUsedSize } = await cdp.send('Runtime.getHeapUsage');
  const result = await page.evaluate(() => ({ rows: document.querySelectorAll('.account-row').length,
    elements: document.querySelectorAll('#app *').length, responseBytes: globalThis.probe.responseBytes,
    visibleRows: [...document.querySelectorAll('.account-row')].filter(row => row.getBoundingClientRect().bottom <= row.closest('.account-list').getBoundingClientRect().bottom + 1).length }));
  await cdp.detach();
  return { ...result, usedSize, embedderHeapUsedSize };
}
async function checkWidth(page, width, height) {
  await page.setViewportSize({ width, height });
  const overflow = await page.evaluate(() => [...document.querySelectorAll('html, #app, .desktop-sidebar, .vault-main, .account-browser, .account-list, .account-detail, .pager, .toolbar')].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.tagName));
  assert.deepEqual(overflow, [], `overflow at ${width}: ${overflow}`);
}
try {
  for (let run = 0; run < 3; run++) {
    const page = await open('desktop', 1000, 760, metrics.entries);
    const sample = await measure(page);
    metrics.samples.push(sample);
    if (!before) {
      assert.equal(sample.rows, 24);
      assert.ok(sample.elements < 200 && sample.responseBytes < 8192);
    }
    if (run === 0) {
      await snap(page, 'large');
      if (!before) {
        await page.getByRole('button', { name: '下一页', exact: true }).click();
        await page.getByRole('heading', { name: '账号 0024' }).waitFor();
        await page.locator('.account-row').nth(4).click();
        await page.getByRole('heading', { name: '账号 0028' }).waitFor();
        await page.locator('.nav-settings').click();
        await page.locator('.settings-page').waitFor();
        await page.locator('.nav-vault').click();
        await page.getByRole('heading', { name: '账号 0028' }).waitFor();
        assert.equal(await page.locator('.account-row[aria-current]').count(), 1);
        await page.getByRole('button', { name: '上一页', exact: true }).click();
        await page.getByRole('heading', { name: '账号 0000' }).waitFor();
        const jump = page.getByLabel('跳转到页码');
        await jump.fill('209'); await jump.press('Enter');
        await page.getByRole('heading', { name: '账号 4992' }).waitFor();
        assert.equal(await page.locator('.account-row').count(), 8);
        assert.ok(await page.getByRole('button', { name: '下一页' }).isDisabled());
        await page.keyboard.press('Control+k');
        assert.equal(await page.locator('[type=search]').evaluate(el => document.activeElement === el), true);
        await page.locator('[type=search]').fill('4999');
        await page.getByRole('heading', { name: '账号 4999' }).waitFor();
        assert.equal(await page.locator('.account-row').count(), 1);
        await page.locator('[type=search]').fill('');
        await page.locator('.pager:visible').waitFor();
        await page.getByRole('heading', { name: '账号 0000' }).waitFor();
        await checkWidth(page, 380, 540);
        await snap(page, 'large-narrow');
        await page.locator('.nav-lock').click();
        await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
        assert.equal(await page.locator('.account-row, .credential').count(), 0);
        await snap(page, 'locked-narrow');
      }
    }
    await page.close();
  }
  const desk = await open('desktop', 1000, 760, 10);
  await desk.getByRole('button', { name: /^工作邮箱/ }).click();
  await desk.getByRole('heading', { name: '工作邮箱' }).waitFor();
  await snap(desk, 'desktop');
  await desk.locator('.theme').click(); await snap(desk, 'light');
  await desk.locator('.theme').click();
  for (const width of [1280, 820, 801, 740, 681, 680, 540, 390, 380]) await checkWidth(desk, width, 540);
  await snap(desk, 'narrow');
  await desk.close();
  const popup = await open('popup', 390, 520, 8);
  const rect = await popup.locator('.row-fill').first().boundingBox();
  metrics.firstFillY = Math.round(rect.y);
  if (!before) assert.ok(metrics.firstFillY < 300);
  await snap(popup, 'popup'); await popup.close();
  const management = await open('extension', 1100, 780, 10);
  await snap(management, 'management');
  if (!before) for (const width of [920, 760, 601, 560, 390, 340]) await checkWidth(management, width, 620);
  await management.close();
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'metrics.json'), JSON.stringify(metrics, null, 2));
  console.log(metrics);
} finally { await browser.close(); }
