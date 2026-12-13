import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { isolatedDesktop } from './isolated-desktop.mjs';

const root = path.resolve(import.meta.dirname, '..');
const host = process.argv[2];
assert.ok(['desktop', 'chrome', 'msedge'].includes(host));
const desktop = host === 'desktop';
const profile = path.join(root, '.test-data', `idle-option-${host}-${Date.now()}`);
const output = path.join(root, 'output/idle-options');
await mkdir(output, { recursive: true });
const current = '.tools/artifacts/keyroam.exe';
const exe = desktop ? await isolatedDesktop(root, process.env.KEYROAM_PREVIOUS_EXE || current, 'idle-upgrade') : undefined;
const password = 'idle option sample only';
const errors = [];
let page, browser, app, context;
async function open() {
  if (desktop) {
    app = spawn(exe, [], { windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19386' } });
    for (let i = 0; i < 60 && !browser; i++) {
      browser = await chromium.connectOverCDP('http://127.0.0.1:19386').catch(() => undefined);
      if (!browser) await delay(250);
    }
    page = browser.contexts()[0].pages()[0];
  } else {
    context = await chromium.launchPersistentContext(profile, { channel: host, headless: true, ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging'] });
    const cdp = await context.browser().newBrowserCDPSession();
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'apps/extension/dist') });
    page = await context.newPage();
    await page.goto(`chrome-extension://${id}/index.html`);
  }
  page.on('pageerror', error => errors.push(error.message));
}
async function close() {
  if (context) { await context.close(); context = undefined; }
  if (app?.exitCode === null) {
    execFileSync('powershell.exe', ['-NoProfile', '-File', 'scripts/bookmark-window.ps1', '-ProcessId', String(app.pid), '-Action', 'Close'], { windowsHide: true });
    for (let i = 0; i < 50 && app.exitCode === null; i++) await delay(200);
    assert.equal(app.exitCode, 0);
  }
  if (browser) { await browser.close().catch(() => {}); browser = undefined; }
}
const action = name => page.getByRole('button', { name, exact: true });
const settings = async () => {
  if (await page.getByRole('checkbox', { name: '永不锁定' }).isVisible()) return;
  await action('设置').click();
};
async function unlock() {
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  await page.getByLabel('主密码', { exact: true }).fill(password);
  await action('解锁').click();
  await action('新增账号').waitFor();
}
async function save() {
  await action('保存锁定时间').click();
  await page.getByText('锁定时间已更新。', { exact: true }).first().waitFor();
  if (!desktop) await page.getByRole('dialog').waitFor({ state: 'detached' });
}
try {
  await open();
  await page.getByLabel('主密码', { exact: true }).fill(password);
  await page.getByLabel('再次输入主密码').fill(password);
  await action('创建密码库').click();
  await action('新增账号').waitFor();
  if (desktop) {
    await close(); await copyFile(path.join(root, current), exe); await open(); await unlock();
  }
  await settings();
  const minutes = () => page.getByLabel('闲置锁定（分钟）');
  const never = () => page.getByRole('checkbox', { name: '永不锁定' });
  assert.equal(await minutes().inputValue(), '15');
  assert.equal(await never().isChecked(), false);
  await minutes().fill('1'); await save();
  await settings(); await never().check(); assert.ok(await minutes().isDisabled());
  await page.screenshot({ path: path.join(output, `${host}-never.png`) });
  await save();
  if (!desktop) assert.equal(await page.evaluate(async () => !!(await globalThis.chrome.alarms.get('vault-expiry'))), false);
  await delay(65000);
  await settings(); assert.ok(await never().isChecked());
  if (!desktop) await action('关闭').click();
  await action('锁定').click(); await unlock();
  await close(); await open(); await unlock();
  await settings(); assert.ok(await never().isChecked());
  await never().uncheck(); await minutes().fill('1'); await save();
  if (!desktop) assert.equal(await page.evaluate(async () => !!(await globalThis.chrome.alarms.get('vault-expiry'))), true);
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor({ timeout: 80000 });
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, `${host}.json`), JSON.stringify({ passed: true, host, defaultMinutes: 15, remainedUnlockedAfter65Seconds: true, manualLock: true, restartLockedAndPreferencePersisted: true, switchedBackToOneMinuteAndLocked: true }, null, 2));
} finally {
  try { await close(); } finally { if (app?.exitCode === null) app.kill(); }
}
