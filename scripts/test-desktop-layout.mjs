import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { isolatedDesktop } from './isolated-desktop.mjs';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'output/desktop-layout');
await mkdir(output, { recursive: true });
const exe = await isolatedDesktop(root, '.tools/artifacts/keyroam.exe', 'desktop-layout');
const app = spawn(exe, [], { windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19224' } });
const errors = [], sizes = [];
let browser, page;
const snap = name => page.screenshot({ path: path.join(output, `${name}.png`) });
async function resize(width, height) {
  const native = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/bookmark-window.ps1'), '-ProcessId', String(app.pid), '-Action', 'Resize', '-Width', String(width), '-Height', String(height)], { windowsHide: true, encoding: 'utf8' }));
  await delay(300);
  const viewport = await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: document.documentElement.clientHeight, dpr: globalThis.devicePixelRatio }));
  sizes.push({ native, viewport });
  return viewport;
}
async function noOverflow() {
  const overflowing = await page.evaluate(() => [...document.querySelectorAll('html, .desktop-sidebar, .vault-main, .account-browser, .account-list, .account-detail, dialog[open]')].filter(el => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.tagName));
  assert.deepEqual(overflowing, [], 'Visible panels must not clip horizontal content');
}
async function checkGleam(theme) {
  const content = page.locator('.desktop-content');
  const position = () => content.evaluate(el => new globalThis.DOMMatrix(getComputedStyle(el, '::before').transform).m41);
  const start = await position();
  await page.waitForFunction(x => Math.abs(new globalThis.DOMMatrix(getComputedStyle(document.querySelector('.desktop-content'), '::before').transform).m41 - x) > 60, start);
  // Record the actual WebView rendering at known phases for visual comparison in both themes.
  for (const [name, t] of [['start', 0], ['middle', 1800], ['end', 3600]]) {
    await content.evaluate((el, time) => {
      const animation = el.getAnimations({ subtree: true }).find(a => a.animationName === 'desktop-gleam');
      animation.pause(); animation.currentTime = time;
    }, t);
    await snap(`gleam-${theme}-${name}`);
  }
  await page.getByRole('button', { name: '关闭流光' }).click();
  assert.equal(await content.evaluate(el => getComputedStyle(el, '::before').content), 'none');
  await page.getByRole('button', { name: '开启流光' }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await content.evaluate(el => getComputedStyle(el, '::before').content), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
}
try {
  for (let i = 0; i < 60; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:19224'); break; } catch { await delay(300); } }
  assert.ok(browser);
  page = browser.contexts()[0].pages()[0];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (['error', 'warning'].includes(message.type())) errors.push(message.text()); });
  await page.getByRole('heading', { name: '创建密码库' }).waitFor();
  const narrow = await resize(510, 740);
  assert.ok(narrow.width <= 480, 'Probe must resize the real native window into the narrow layout');
  await noOverflow(); await snap('create-narrow');
  await page.getByLabel('主密码', { exact: true }).fill('desktop layout test passphrase');
  await page.keyboard.press('Tab');
  assert.equal(await page.getByLabel('再次输入主密码').evaluate(el => el === document.activeElement), true);
  await page.keyboard.type('different test passphrase');
  await page.keyboard.press('Enter');
  await page.getByText('两次输入的主密码不一致。', { exact: true }).waitFor();
  await snap('create-error');
  await page.getByLabel('再次输入主密码').fill('desktop layout test passphrase');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '新增账号', exact: true }).waitFor();
  await noOverflow(); await snap('empty-narrow');
  const wide = await resize(1280, 980);
  assert.ok(wide.width > 800, 'Wide probe must exercise the desktop sidebar and split view');
  for (const title of ['工作邮箱', '代码仓库', '研究资料', '家庭相册', '阅读笔记', '云盘备份', '设计素材', '项目文档', '测试专用的较长账号名称用于检查列表截断与详情换行']) {
    await page.getByRole('button', { name: '新增账号', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('名称', { exact: true }).fill(title);
    await dialog.getByLabel('默认登录名').fill('demo@example.test');
    await dialog.getByLabel('密码', { exact: true }).fill('synthetic-only-secret');
    await dialog.getByLabel('关联网站').fill('https://example.test');
    await dialog.getByLabel('备注').fill('仅用于窗口验证的假数据。');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: new RegExp(title) }).waitFor();
  }
  await page.getByRole('button', { name: /^工作邮箱/ }).click();
  await page.getByRole('heading', { name: '工作邮箱', exact: true }).waitFor();
  assert.equal(await page.locator('.account-row[aria-current="true"]').count(), 1);
  assert.match(await page.locator('.account-row[aria-current="true"]').textContent(), /工作邮箱/);
  await noOverflow(); await snap('accounts-dark');
  await checkGleam('dark');
  await page.getByRole('button', { name: '切换到浅色' }).click();
  await snap('accounts-light');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('点击窗口关闭按钮').waitFor();
  await noOverflow(); await snap('settings-light');
  await checkGleam('light');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await page.locator('.desktop-nav [aria-current="page"]').textContent(), '设置');
  assert.equal(await page.locator('main h1').evaluate(el => el === document.activeElement), true);
  await page.getByRole('button', { name: '密码库', exact: true }).click();
  await page.getByRole('heading', { name: '工作邮箱', exact: true }).waitFor();
  assert.equal(await page.locator('.desktop-nav [aria-current="page"]').textContent(), '密码库');
  await page.getByRole('button', { name: '切换到深色' }).click();
  await resize(510, 740);
  await noOverflow(); await snap('accounts-narrow');
  const list = page.locator('.account-list');
  assert.equal(await list.evaluate(el => el.scrollHeight > el.clientHeight), true, 'Long list needs its own scroll area');
  await page.getByRole('button', { name: /^测试专用的较长/ }).click();
  await page.getByRole('heading', { name: /^测试专用的较长/ }).waitFor();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await noOverflow(); await snap('edit-narrow');
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '密码库', exact: true }).click();
  const search = page.locator('.search input');
  assert.equal(await search.evaluate(el => el === document.activeElement), true);
  await search.fill('工作邮箱');
  await page.waitForFunction(() => document.querySelectorAll('.account-row').length === 1);
  await page.getByRole('heading', { name: '工作邮箱', exact: true }).waitFor();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('点击窗口关闭按钮').waitFor();
  await page.getByRole('button', { name: '密码库', exact: true }).click();
  await page.getByRole('heading', { name: '工作邮箱', exact: true }).waitFor();
  assert.equal(await search.inputValue(), '工作邮箱');
  await search.fill('不存在的条目');
  await page.waitForFunction(() => document.querySelectorAll('.account-row').length === 0);
  assert.equal(await page.locator('.account-detail input').count(), 0);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('点击窗口关闭按钮').waitFor();
  await noOverflow(); await snap('settings-narrow');
  await page.getByRole('button', { name: '锁定', exact: true }).click();
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '设置', exact: true }).count(), 0);
  assert.equal(await page.locator('.account-detail input').count(), 0);
  await page.getByLabel('主密码', { exact: true }).fill('wrong test passphrase');
  await page.keyboard.press('Enter');
  await page.getByRole('status').filter({ hasText: '密码不正确' }).waitFor();
  await noOverflow(); await snap('unlock-error-narrow');
  await page.getByLabel('主密码', { exact: true }).fill('desktop layout test passphrase');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '新增账号', exact: true }).waitFor();
  await resize(1280, 980);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('点击窗口关闭按钮').waitFor();
  await snap('settings-dark');
  await page.getByRole('button', { name: '密码库', exact: true }).click();
  await page.getByRole('button', { name: '切换到浅色' }).click();
  await page.reload();
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  assert.deepEqual(errors, []);
  execFileSync('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/bookmark-window.ps1'), '-ProcessId', String(app.pid), '-Action', 'Close'], { windowsHide: true });
  for (let i = 0; i < 40 && app.exitCode === null; i++) await delay(200);
  assert.equal(app.exitCode, 0);
  const result = { result: 'PASS', date: new Date().toISOString(), nativeWindowSizes: sizes, createMismatchAndKeyboard: true, selectionSearchAndEmpty: true, narrowScrollingAndDialogs: true, settingsNavigation: true, movingGleamBothThemes: true, lockedUiClearsCredentials: true, themePersistsAfterReload: true, errors, exitCode: app.exitCode };
  await writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  await writeFile(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), sizes, errors }, null, 2));
  throw error;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (app.exitCode === null) app.kill();
}
