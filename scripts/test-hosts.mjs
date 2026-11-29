import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

// Only disposable test profiles and locally built extension assets are used.
const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'output', 'host-smoke');
await mkdir(output, { recursive: true });
const results = [];
for (const channel of ['chrome', 'msedge']) {
  const context = await chromium.launchPersistentContext(path.join(root, '.test-data', `smoke-${channel}-${Date.now()}`), {
    channel,
    headless: false,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging'],
    viewport: { width: 1080, height: 820 },
  });
  try {
    const cdp = await context.browser().newBrowserCDPSession();
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'apps', 'extension', 'dist') });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (['error', 'warning'].includes(message.type())) errors.push(message.text()); });
    await page.goto(`chrome-extension://${id}/index.html`);
    await page.getByRole('heading', { name: /创建密码库|解锁密码库|密码库/ }).waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await page.screenshot({ path: path.join(output, `${channel}-dark.png`) });
    await page.getByRole('button', { name: '切换到浅色' }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
    await page.getByRole('button', { name: '关闭流光' }).click();
    assert.equal(await page.locator('.ambient').evaluate(el => getComputedStyle(el).animationName), 'none');
    await page.setViewportSize({ width: 390, height: 720 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: path.join(output, `${channel}-narrow.png`) });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('.ambient').evaluate(el => getComputedStyle(el).animationName), 'none');
    await page.goto(`chrome-extension://${id}/popup.html`);
    await page.getByRole('heading', { name: /创建密码库|解锁密码库|密码库/ }).waitFor();
    assert.deepEqual(errors, []);
    const version = await cdp.send('Browser.getVersion');
    results.push({ channel, version: version.product, result: 'PASS', errors, extensionId: id });
    await cdp.detach();
  } finally {
    await context.close();
  }
}
await writeFile(path.join(output, 'results.json'), JSON.stringify({ date: new Date().toISOString(), results }, null, 2));
console.log(JSON.stringify(results, null, 2));
