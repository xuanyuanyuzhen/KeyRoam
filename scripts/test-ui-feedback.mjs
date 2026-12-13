import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'output/ui-feedback');
await mkdir(output, { recursive: true });
const result = await build({
  configFile: false, logLevel: 'error',
  build: { write: false, lib: { entry: path.join(root, 'packages/ui/src/app.ts'), name: 'VaultUI', formats: ['iife'] } },
});
const bundle = (Array.isArray(result) ? result[0] : result).output.find(part => part.type === 'chunk').code;
const css = await readFile(path.join(root, 'packages/ui/src/style.css'), 'utf8');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 520 } });
  await page.route('http://review.test/popup.html', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><div id="app"></div></html>',
  }));
  await page.goto('http://review.test/popup.html');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const site = 'https://example.test';
    const rows = Array.from({ length: 8 }, (_, index) => ({
      id: String(index), title: '测试邮箱 ' + index, username: 'user' + index,
      sites: [{ origin: site, usernameOverride: null }], password: 'fixture-' + index, notes: '', matched: true,
    }));
    const clipboard = [];
    Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async value => clipboard.push(value) } });
    const fixture = globalThis.fixture = { clipboard, reads: [], hold: false, searches: [], holdSearch: false, state: 'UNLOCKED' };
    const api = {
      cancel() {},
      onEvent(handler) { fixture.notify = handler; },
      async call(method, args) {
        if (method === 'status') return { state: fixture.state, revision: '1', lockMinutes: 15 };
        if (method === 'site.context') return { origin: site };
        if (method === 'record.status') return { enabled: false };
        if (method === 'record.list') return [];
        if (method === 'list') {
          if (fixture.holdSearch) await new Promise(resolve => fixture.searches.push(resolve));
          const matches = rows.filter(row => row.title.includes(args.query));
          return { rows: matches, total: matches.length, page: 1, pageSize: 24 };
        }
        if (method === 'get') {
          if (fixture.hold) await new Promise(resolve => fixture.reads.push(resolve));
          return rows[Number(args.id)];
        }
      },
    };
    globalThis.VaultUI.mountVault(document.querySelector('#app'), api, 'extension', 'test');
  });
  const detail = page.locator('.account-detail');
  const row = page.locator('.account-row');
  await detail.getByRole('heading', { name: '测试邮箱 0' }).waitFor();
  const fill = await page.locator('.row-fill').first().boundingBox();
  assert.ok(fill && fill.y + fill.height < 520);
  assert.equal(await page.locator('button button').count(), 0);
  await page.screenshot({ path: path.join(output, 'popup-first-screen.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let primary = page.getByRole('button', { name: '新增账号' });
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await page.getByRole('button', { name: '切换到浅色' }).click();
    await page.mouse.move(0, 0);
    const rest = await primary.evaluate(el => getComputedStyle(el).backgroundColor);
    await primary.hover();
    assert.notEqual(await primary.evaluate(el => getComputedStyle(el).backgroundColor), rest);
  }
  await page.locator('input[type=search]').focus();
  await page.keyboard.press('Tab');
  assert.equal(await row.first().evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineOffset), '-2px');

  // Resolve an earlier clipboard read and an earlier selection after the newest selection.
  await page.evaluate(() => { globalThis.fixture.hold = true; });
  await detail.getByRole('button', { name: '复制密码' }).click();
  await row.nth(1).click();
  assert.equal(await detail.getAttribute('aria-busy'), 'true');
  assert.equal(await detail.evaluate(el => el.inert), true);
  await row.nth(2).click();
  await page.waitForFunction(() => globalThis.fixture.reads.length === 3);
  await page.evaluate(() => {
    const fixture = globalThis.fixture;
    fixture.hold = false;
    for (const resolve of fixture.reads.reverse()) resolve();
  });
  await detail.getByRole('heading', { name: '测试邮箱 2' }).waitFor();
  assert.deepEqual(await page.evaluate(() => globalThis.fixture.clipboard), []);
  await detail.getByRole('button', { name: '复制密码' }).click();
  await detail.getByRole('button', { name: '已复制' }).waitFor();
  assert.deepEqual(await page.evaluate(() => globalThis.fixture.clipboard), ['fixture-2']);
  await detail.getByRole('button', { name: '复制密码' }).waitFor();
  // Let the latest search win even when an earlier result arrives afterwards.
  const search = page.locator('input[type=search]');
  await page.evaluate(() => { globalThis.fixture.holdSearch = true; });
  await search.fill('3');
  await page.waitForFunction(() => globalThis.fixture.searches.length === 1);
  await search.fill('4');
  await page.waitForFunction(() => globalThis.fixture.searches.length === 2);
  await page.evaluate(() => globalThis.fixture.searches.pop()());
  await detail.getByRole('heading', { name: '测试邮箱 4' }).waitFor();
  await page.evaluate(() => {
    globalThis.fixture.searches.pop()();
    globalThis.fixture.holdSearch = false;
  });
  assert.equal(await row.count(), 1);
  assert.equal(await row.locator('strong').textContent(), '测试邮箱 4');
  assert.equal(await detail.locator('h2').textContent(), '测试邮箱 4');
  assert.equal(await page.locator('.account-list').getAttribute('aria-busy'), null);
  await search.fill('不存在');
  await detail.getByRole('heading', { name: '没有匹配的账号' }).waitFor();
  assert.equal(await detail.locator('input').count(), 0);

  await page.getByRole('button', { name: '设置' }).click();
  await page.locator('dialog').evaluate(el => { globalThis.originalDialog = el; });
  await page.getByRole('button', { name: '修改主密码' }).click();
  assert.ok(await page.locator('dialog').evaluate(el => el === globalThis.originalDialog));
  assert.ok(await page.getByLabel('新主密码', { exact: true }).evaluate(el => el === document.activeElement));
  assert.equal(await page.locator('dialog').evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('dialog').count(), 0);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // The previous page must not reappear when a search resolves after lock.
  await page.evaluate(() => { globalThis.fixture.holdSearch = true; });
  await search.fill('6');
  await page.waitForFunction(() => globalThis.fixture.searches.length === 1);
  await primary.click();
  await page.getByLabel('密码', { exact: true }).fill('fixture-only');
  await page.getByRole('button', { name: '显示密码', exact: true }).click();
  await page.getByRole('button', { name: '隐藏密码', exact: true }).waitFor();
  await page.locator('dialog').evaluate(async el => {
    await Promise.allSettled(el.getAnimations().map(t => t.finished));
  });
  const exit = await page.evaluate(() => {
    const d = document.querySelector('dialog');
    [...d.querySelectorAll('button')].find(b => b.textContent === '取消').click();
    const fading = d.isConnected && !d.open && d.inert && d.getAnimations().some(t => t.transitionProperty === 'opacity');
    globalThis.fixture.state = 'LOCKED';
    globalThis.fixture.notify('locked');
    return { fading, dialogs: document.querySelectorAll('dialog').length, inputs: document.querySelectorAll('.vault-surface input').length };
  });
  assert.deepEqual(exit, { fading: true, dialogs: 0, inputs: 0 });
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  await page.evaluate(() => globalThis.fixture.searches.pop()());
  assert.equal(await row.count(), 0);
  assert.equal(await detail.count(), 0);
  assert.equal(await page.getByRole('heading', { name: '解锁密码库' }).count(), 1);
  console.log('PASS: first fill at y=' + Math.round(fill.y) + ', hover, focus, stale reads/searches, post-lock results, local copy, dialog reuse, reduced motion and immediate lock during exit.');
} finally {
  await browser.close();
}
