/* global window, innerHeight, Event, PointerEvent */
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { isolatedDesktop } from './isolated-desktop.mjs';

const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, process.env.KEYROAM_BOOKMARK_OUTPUT || 'output/bookmark-refinement');
await mkdir(output, { recursive: true });
const exe = await isolatedDesktop(root, process.env.KEYROAM_BOOKMARK_ARTIFACT || '.tools/artifacts/keyroam.exe', 'bookmark', { resident: true });
const directory = path.dirname(exe), vaultFolder = path.join(directory, 'keyroam-data/vault');
await mkdir(vaultFolder, { recursive: true });
await copyFile(path.join(root, '.test-data/scale/1000.keyroam'), path.join(vaultFolder, 'current'));
const stage = path.join(output, 'stage'), stop = path.join(output, `stop-${Date.now()}`), csv = path.join(output, 'memory.csv');
let app, browser, sampler, handle, page;
const errors = [];
const nativeStates = [];
async function launch(args = []) {
  app = spawn(exe, args, { windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19713' } });
  for (let i = 0; i < 60; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:19713'); break; } catch { await delay(300); } }
  assert.ok(browser); page = browser.contexts()[0].pages()[0];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  handle = undefined;
  return page;
}
function native(action = 'Read') {
  const result = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/bookmark-window.ps1'), '-ProcessId', String(app.pid), '-Handle', String(handle ?? 0), '-Action', action], { windowsHide: true, encoding: 'utf8' }));
  handle = result.Handle; nativeStates.push({ action, ...result }); return result;
}
const close = () => native('Close');
const clipboardText = () => String(execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { windowsHide: true, encoding: 'utf8' })).trim();
async function waitClosedGeometry() {
  await page.waitForFunction(() => {
    const p = document.querySelector('.bm-panel');
    return innerWidth < 40 && innerHeight >= 80 && innerHeight <= 105 && (!p || p.hidden);
  });
}
async function waitOpenGeometry() {
  await page.waitForFunction(() => {
    const p = document.querySelector('.bm-panel');
    return p && !p.hidden && Number(getComputedStyle(p).opacity) > 0.99 && innerWidth > 250;
  });
}
async function settings(page, policy) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('点击窗口关闭按钮').selectOption(policy);
  assert.equal(await page.getByLabel('开机自启为书签').isChecked(), false);
  await page.getByRole('button', { name: '保存桌面设置' }).click();
  await page.getByText('桌面设置已保存。', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: '密码库', exact: true }).click();
}
try {
  await launch();
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  await page.getByLabel('主密码', { exact: true }).fill('scale test only master passphrase');
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await page.getByRole('heading', { name: '示例账号 0000', exact: true }).waitFor();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  assert.equal(await page.getByLabel('点击窗口关闭按钮').inputValue(), 'bookmark');
  assert.equal(await page.getByLabel('开机自启为书签').isChecked(), false);
  await page.getByLabel('闲置锁定（分钟）').fill('1');
  await page.getByRole('button', { name: '保存锁定时间' }).click();
  await page.getByText('锁定时间已更新。', { exact: true }).waitFor();
  await page.getByRole('button', { name: '密码库', exact: true }).click();

  await writeFile(stage, 'collapsing');
  sampler = spawn('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/sample-memory.ps1'), '-RootPid', String(app.pid), '-OutputFile', csv, '-StageFile', stage, '-StopFile', stop], { windowsHide: true, stdio: 'inherit' });
  close();
  let tab = page.locator('.bm-tab');
  await tab.waitFor();
  await waitClosedGeometry();
  assert.equal(app.exitCode, null);
  assert.equal(await page.locator('.account-detail input').count(), 0);
  assert.equal(await page.locator('.bm-panel input').count(), 1, 'Only the search input exists in bookmark DOM; passwords stay out of DOM');
  assert.equal(browser.contexts()[0].pages().length, 1);
  const firstNative = native();
  assert.ok(firstNative.Visible && !firstNative.Minimized && firstNative.Topmost, 'Collapsed tab must be visible and natively topmost');
  native('LowerAndCover');
  const afterCover = native();
  assert.ok(afterCover.Visible && !afterCover.Minimized && afterCover.Topmost, 'External z-order drift and focus loss must not leave tab covered');
  if (process.env.KEYROAM_BOOKMARK_REPRO_ONLY) {
    await writeFile(path.join(output, 'regression.json'), JSON.stringify({ firstNative, afterCover }, null, 2));
    console.log('PASS: native tab survives external z-order drift');
    process.exitCode = 0;
  } else {
    const closedW = firstNative.Right - firstNative.Left, closedH = firstNative.Bottom - firstNative.Top;
    const scale = closedH / (await page.evaluate(() => innerHeight));
    await page.screenshot({ path: path.join(output, 'bookmark-idle.png'), omitBackground: true });

    await page.waitForFunction(() => document.querySelector('.bm-count').textContent === '99+');
    // Click opens the pinned panel; panel and tab form a contiguous unit on the right edge.
    await tab.click();
    await waitOpenGeometry();
    assert.equal(await tab.getAttribute('aria-expanded'), 'true');
    await page.locator('.bm-card').first().waitFor();
    assert.equal(await page.locator('.bm-count').innerText(), '›');
    const layout = await page.evaluate(() => {
      const p = document.querySelector('.bm-panel').getBoundingClientRect(), t = document.querySelector('.bm-tab').getBoundingClientRect();
      return { panelRight: p.right, panelWidth: p.width, tabLeft: t.left, tabHeight: t.height, vw: innerWidth };
    });
    assert.ok(Math.abs(layout.panelRight - layout.tabLeft) <= 1, 'Panel right edge must touch the tab left edge');
    assert.ok(Math.abs(layout.panelWidth + 26 - layout.vw) <= 2);
    assert.ok(Math.abs(layout.tabHeight - 92) <= 2);
    const openNative = native();
    assert.equal(openNative.Right, firstNative.Right, 'Native right edge stays anchored to screen work-area right edge');
    assert.ok(openNative.Right - openNative.Left > closedW * 5, 'Native window expands to host panel and tab');
    await page.screenshot({ path: path.join(output, 'bookmark-panel-dark.png'), omitBackground: true });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await page.screenshot({ path: path.join(output, 'bookmark-panel-light.png'), omitBackground: true });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });

    // Copy account and password reach the real OS clipboard and show feedback.
    const firstCard = page.locator('.bm-card').first();
    const expectedUser = await firstCard.locator('.bm-user').innerText();
    const copyUserBtn = firstCard.locator('button.bm-copy').nth(0);
    await copyUserBtn.click();
    await copyUserBtn.filter({ hasText: '已复制' }).waitFor();
    assert.equal(clipboardText(), expectedUser, 'Copy account writes real OS clipboard');
    const copyPassBtn = firstCard.locator('button.bm-copy').nth(1);
    await copyPassBtn.click();
    await copyPassBtn.filter({ hasText: '已复制' }).waitFor();
    const copiedSecret = clipboardText();
    assert.ok(copiedSecret.length > 0 && copiedSecret !== expectedUser, 'Copy password writes real OS clipboard without rendering into DOM');
    assert.match(await page.locator('.bm-toast').innerText(), /已复制密码/);

    // Search box can take keyboard focus even inside WS_EX_NOACTIVATE window.
    await page.locator('.bm-search').click();
    await page.keyboard.type('0001');
    assert.equal(await page.locator('.bm-search').inputValue(), '0001');
    await page.waitForFunction(() => {
      const cards = [...document.querySelectorAll('.bm-card')];
      return cards.length > 0 && cards.every(c => c.textContent.includes('0001'));
    });

    // Escape closes panel and native window returns to slim tab size after animation.
    await page.keyboard.press('Escape');
    await waitClosedGeometry();
    const afterEscNative = native();
    assert.ok(Math.abs((afterEscNative.Right - afterEscNative.Left) - closedW) <= 2, 'Close animation shrinks native window back to tab width');

    // Rapid close/open race must never let a stale shrink clip the reopened panel.
    await tab.click(); await page.waitForFunction(() => !document.querySelector('.bm-panel').hidden);
    await tab.click(); await delay(30);
    await tab.click();
    await waitOpenGeometry();
    await page.evaluate(() => { const s = document.querySelector('.bm-search'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('.bm-close-btn').click();
    await waitClosedGeometry();
    await delay(150);

    // Dragging the tab moves position without toggling the panel (convert target screen coords each step).
    const beforeDrag = native();
    const startScreen = await page.evaluate(() => {
      const r = document.querySelector('.bm-tab').getBoundingClientRect();
      return { cx: window.screenX + r.x + r.width / 2, cy: window.screenY + r.y + r.height / 2 };
    });
    const startClient = await tab.boundingBox();
    await page.mouse.move(startClient.x + startClient.width / 2, startClient.y + startClient.height / 2);
    await page.mouse.down();
    for (let step = 1; step <= 8; step++) {
      const point = await page.evaluate(({ sx, sy }) => ({ x: sx - window.screenX, y: sy - window.screenY }), { sx: startScreen.cx, sy: startScreen.cy + step * 10 });
      await page.mouse.move(point.x, point.y);
      await delay(30);
    }
    await page.mouse.up();
    await delay(300);
    const afterDrag = native();
    assert.ok(Math.abs((afterDrag.Top - beforeDrag.Top) - 80 * scale) < 20 * scale, 'Dragging tab moves native anchor vertically');
    assert.equal(await page.locator('.bm-panel').isHidden(), true, 'Dragging tab must not open panel');

    // Pointer cancel never eats the following real click.
    await tab.evaluate(button => { button.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 77, button: 0, bubbles: true })); button.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 77, bubbles: true })); });
    await tab.click();
    await waitOpenGeometry();
    await page.locator('.bm-close-btn').click();
    await waitClosedGeometry();

    // Expand main window via panel button across repeated geometry states.
    for (let cycle = 0; cycle < 4; cycle++) {
      await tab.click();
      await waitOpenGeometry();
      await page.getByRole('button', { name: '主窗口', exact: true }).click();
      await page.getByRole('button', { name: '设置', exact: true }).waitFor();
      const expanded = native(cycle === 0 ? 'Cover' : 'Read');
      assert.equal(expanded.Topmost, false, 'An expanded vault must release the bookmark topmost flag');
      if (cycle === 0) assert.equal(expanded.CoveredByOrdinaryWindow, true, 'An ordinary overlapping window must be able to cover the vault');
      assert.ok(await page.evaluate(() => innerWidth) >= 600, 'Expanding restores a usable main window, including after minimizing');
      if (cycle === 1) { native('Maximize'); await delay(150); }
      if (cycle === 2) { native('Minimize'); await delay(150); }
      close();
      await tab.waitFor();
      await waitClosedGeometry();
      const bounds = native();
      assert.ok(bounds.Visible && !bounds.Minimized && !bounds.Maximized && bounds.Topmost, 'Repeated close from normal/maximized/minimized remains visible');
    }

    // Real one-minute idle lock switches floating panel into locked state.
    await page.mouse.move(-1, -1); await writeFile(stage, 'bookmark-idle'); await delay(65000);
    await tab.click();
    await page.getByText('密码库已锁定', { exact: true }).first().waitFor();
    await page.screenshot({ path: path.join(output, 'bookmark-locked.png'), omitBackground: true });
    await page.getByRole('button', { name: '解锁密码库' }).click();
    await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
    assert.equal(native().Topmost, false, 'An expanded locked vault must release topmost');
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
    await launch(['--bookmark']);
    tab = page.locator('.bm-tab');
    await tab.waitFor();
    await tab.click();
    await page.getByText('密码库已锁定', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: '解锁密码库' }).click();
    await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
    close(); for (let i = 0; i < 50 && app.exitCode === null; i++) await delay(200); assert.equal(app.exitCode, 0);
    assert.deepEqual(errors, []);
    await writeFile(path.join(output, 'results.json'), JSON.stringify({ result: 'PASS', defaultCloseToBookmark: true, singleWebview: true, noPlaintextDomWhileCollapsed: true, firstNative, afterCover, extendedNative: openNative, copyClipboardVerified: true, keyboardSearchVerified: true, dragPersistsWithoutClick: true, rapidToggleVerified: true, realOneMinuteLockInBookmark: true, directExitPreferencePersists: true, startupArgumentStartsCollapsedAndLocked: true, errors, directory }, null, 2));
    console.log('PASS: real close → mint tab/panel → copy/search/drag → timed lock → expand, single WebView, settings/exit, cold startup');
  }
} catch (error) {
  const viewport = await page?.evaluate(() => ({ width: innerWidth, height: document.documentElement.clientHeight })).catch(() => undefined);
  await page?.screenshot({ path: path.join(output, 'failure.png'), omitBackground: true }).catch(() => {});
  await writeFile(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), nativeStates, viewport, errors, directory }, null, 2));
  throw error;
} finally { await writeFile(stop, 'stop'); if (browser) await browser.close().catch(() => {}); if (app?.exitCode === null) app.kill(); if (sampler?.exitCode === null) await new Promise(resolve => sampler.once('exit', resolve)); }
