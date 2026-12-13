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
  assert.ok(browser); const page = browser.contexts()[0].pages()[0];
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
async function settings(page, policy) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('点击窗口关闭按钮').selectOption(policy);
  assert.equal(await page.getByLabel('开机自启为书签').isChecked(), false);
  await page.getByRole('button', { name: '保存桌面设置' }).click();
  await page.getByText('桌面设置已保存。', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: '密码库', exact: true }).click();
}
try {
  page = await launch();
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
  await page.getByText('锁定时间已更新。', { exact: true }).waitFor();
  await writeFile(stage, 'collapsing');
  sampler = spawn('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/sample-memory.ps1'), '-RootPid', String(app.pid), '-OutputFile', csv, '-StageFile', stage, '-StopFile', stop], { windowsHide: true, stdio: 'inherit' });
  close(); await page.getByRole('button', { name: '展开 KeyRoam' }).waitFor();
  assert.equal(app.exitCode, null);
  assert.equal(await page.locator('.account-detail input').count(), 0);
  assert.equal(browser.contexts()[0].pages().length, 1);
  const firstNative = native();
  assert.ok(firstNative.Visible && !firstNative.Minimized && firstNative.Topmost, 'Collapsed bookmark must be visible and natively topmost');
  native('LowerAndCover');
  const afterCover = native();
  assert.ok(afterCover.Visible && !afterCover.Minimized && afterCover.Topmost, 'External z-order drift and focus loss must not leave bookmark covered');
  if (process.env.KEYROAM_BOOKMARK_REPRO_ONLY) {
    await writeFile(path.join(output, 'regression.json'), JSON.stringify({ firstNative, afterCover }, null, 2));
    console.log('PASS: native bookmark survives external z-order drift');
    process.exitCode = 0;
  } else {
  const width = await page.evaluate(() => innerWidth);
  assert.ok(width >= 24 && width <= 60, 'Bookmark must remain a narrow clickable strip at host DPI');
  assert.ok(await page.evaluate(() => document.documentElement.clientHeight) <= 80, 'Bookmark is shorter than the previous 108px window');
  await page.mouse.move(-1, -1); await delay(200);
  const ribbon = page.locator('.bookmark-ribbon');
  const idleWidth = await ribbon.evaluate(e => e.getBoundingClientRect().width);
  const extendedWidth = idleWidth * 64 / 36;
  assert.ok(Math.abs(idleWidth - width) <= 1, 'The resting ribbon must fit inside the native viewport at host zoom');
  const idleOpacity = await ribbon.evaluate(e => Number(getComputedStyle(e).opacity));
  await page.screenshot({ path: path.join(output, 'bookmark-idle.png'), omitBackground: true });
  const bookmark = page.getByRole('button', { name: '展开 KeyRoam' });
  await bookmark.evaluate((button, targetWidth) => {
    globalThis.bookmarkFrames = new Promise(resolve => {
      button.addEventListener('pointerenter', () => {
        const shape = button.querySelector('.bookmark-ribbon'), start = globalThis.performance.now(), frames = [];
        const sample = () => {
          const ms = globalThis.performance.now() - start;
          frames.push({ ms, width: shape.getBoundingClientRect().width, viewport: innerWidth });
          if (ms >= 600 || (frames.at(-1).width >= targetWidth - 0.03 && innerWidth >= targetWidth - 1)) resolve(frames);
          else globalThis.requestAnimationFrame(sample);
        };
        globalThis.requestAnimationFrame(sample);
      }, { once: true });
    });
  }, extendedWidth);
  await bookmark.hover();
  const frames = await page.evaluate(() => globalThis.bookmarkFrames);
  const intermediate = frames.filter(f => f.width > idleWidth + 0.1 && f.width < extendedWidth - 0.1 && f.viewport >= f.width - 1);
  assert.ok(intermediate.length >= 2 && intermediate[0].ms < 200, 'Hover must start sliding immediately with multiple visible intermediate widths');
  assert.ok(Math.abs(frames.at(-1).width - extendedWidth) <= 0.1);
  assert.ok(Math.abs(frames.at(-1).width - frames.at(-1).viewport) <= 1, 'The extended ribbon must fit inside the native viewport');
  await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.bookmark-suffix')).opacity) === 1);
  const hoverOpacity = await ribbon.evaluate(e => Number(getComputedStyle(e).opacity));
  assert.equal(await page.locator('.bookmark-suffix').evaluate(e => Number(getComputedStyle(e).opacity)), 1);
  assert.ok(hoverOpacity > idleOpacity);
  const extendedNative = native();
  assert.ok(extendedNative.Right - extendedNative.Left > firstNative.Right - firstNative.Left, 'Hover must extend the actual native window to the left');
  assert.equal(extendedNative.Right, firstNative.Right);
  assert.equal(extendedNative.Bottom - extendedNative.Top, firstNative.Bottom - firstNative.Top);
  assert.ok(await ribbon.evaluate(e => Number.parseFloat(getComputedStyle(e).borderTopLeftRadius)) >= 5);
  await page.screenshot({ path: path.join(output, 'bookmark-hover.png'), omitBackground: true });
  await page.mouse.move(-1, -1);
  await page.waitForFunction(([idle, full]) => {
    const w = document.querySelector('.bookmark-ribbon').getBoundingClientRect().width;
    return w > idle + 0.1 && w < full - 0.1;
  }, [idleWidth, extendedWidth]);
  // Re-enter during retraction: the stale shrink must never clip the reopened ribbon.
  await page.mouse.move(width / 2, 32);
  await page.waitForFunction(full => document.querySelector('.bookmark-ribbon').getBoundingClientRect().width >= full - 0.03, extendedWidth);
  await page.mouse.move(-1, -1);
  await page.waitForFunction(w => innerWidth <= w + 1 && Number(getComputedStyle(document.querySelector('.bookmark-suffix')).opacity) === 0, width);
  for (let cycle = 0; cycle < 4; cycle++) {
    await bookmark.click(); await page.getByRole('button', { name: '设置', exact: true }).waitFor();
    const expanded = native(cycle === 0 ? 'Cover' : 'Read');
    assert.equal(expanded.Topmost, false, 'An expanded vault must release the bookmark topmost flag');
    if (cycle === 0) assert.equal(expanded.CoveredByOrdinaryWindow, true, 'An ordinary overlapping window must be able to cover the vault');
    assert.ok(await page.evaluate(() => innerWidth) >= 600, 'Expanding restores a usable main window, including after minimizing');
    if (cycle === 1) { native('Maximize'); await delay(150); }
    if (cycle === 2) { native('Minimize'); await delay(150); }
    close(); await bookmark.waitFor();
    const bounds = native();
    assert.ok(bounds.Visible && !bounds.Minimized && !bounds.Maximized && bounds.Topmost, 'Repeated close from normal/maximized/minimized remains visible');
    assert.ok(bounds.Right > bounds.Left && bounds.Bottom > bounds.Top);
  }
  await page.mouse.move(-1, -1); await writeFile(stage, 'bookmark-idle'); await delay(65000);
  await page.getByRole('button', { name: '展开 KeyRoam' }).click();
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  assert.equal(native().Topmost, false, 'An expanded locked vault must also release topmost');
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
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ result: 'PASS', defaultCloseToBookmark: true, singleWebview: true, noPlaintextDomWhileCollapsed: true, firstNative, afterCover, extendedNative, hoverFrames: frames, reversesOnReentry: true, repeatedCollapse: true, idleOpacity, hoverOpacity, realOneMinuteLockInBookmark: true, directExitPreferencePersists: true, startupArgumentStartsCollapsedAndLocked: true, loginAutostartDefaultsOff: true, nativeTrayMenuClick: 'MANUAL', userScreenshotTool: 'NOT_RUN', realWindowsLogin: 'NOT_RUN', errors, directory }, null, 2));
  console.log('PASS: real close → bookmark → timed lock → expand, single WebView, settings/exit, cold startup');
  }
} catch (error) {
  const viewport = await page?.evaluate(() => ({ width: innerWidth, height: document.documentElement.clientHeight })).catch(() => undefined);
  await page?.screenshot({ path: path.join(output, 'failure.png'), omitBackground: true }).catch(() => {});
  await writeFile(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), nativeStates, viewport, errors, directory }, null, 2));
  throw error;
} finally { await writeFile(stop, 'stop'); if (browser) await browser.close().catch(() => {}); if (app?.exitCode === null) app.kill(); if (sampler?.exitCode === null) await new Promise(resolve => sampler.once('exit', resolve)); }
