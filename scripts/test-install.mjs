import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const appVersion = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const installer = path.join(root, 'release', appVersion, `KeyRoam-setup-${appVersion}.exe`);
const folder = path.join(root, '.test-data', `install-${Date.now()}`), output = path.join(root, 'output/install');
const env = { ...process.env, TEMP: path.join(root, '.tools/tmp'), TMP: path.join(root, '.tools/tmp') };
await mkdir(folder, { recursive: true }); await mkdir(output, { recursive: true });
const install = () => execFileSync(installer, ['/S', `/D=${folder}`], { windowsHide: true, env });
install();
const executable = path.join(folder, 'KeyRoam.exe');
assert.deepEqual(await readFile(executable), await readFile(path.join(root, '.tools/artifacts/keyroam.exe')));
const fixture = JSON.parse(await readFile(path.join(root, '.local-only/tests/fixtures/v1.json'), 'utf8'));
const vault = path.join(folder, 'keyroam-data/vault/current'); await mkdir(path.dirname(vault), { recursive: true });
await writeFile(vault, Buffer.from(fixture.fileHex, 'hex'));
install(); assert.deepEqual(await readFile(vault), Buffer.from(fixture.fileHex, 'hex'));
let app, browser, page;
const errors = [], external = [], navigation = [];
try {
  app = spawn(executable, [], { windowsHide: true, stdio: 'ignore', env: { ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19673' } });
  for (let i = 0; i < 60; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:19673'); break; } catch { await delay(300); } }
  assert.ok(browser);
  const context = browser.contexts()[0];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && !['tauri.localhost', 'ipc.localhost'].includes(url.hostname)) { external.push(url.origin); return route.abort(); }
    return route.continue();
  });
  page = context.pages()[0]; page.on('pageerror', e => errors.push(e.message));
  navigation.push({ event: 'attached', url: page.url() });
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigation.push({ event: 'navigation', url: frame.url() }); });
  page.on('requestfailed', request => navigation.push({ event: 'requestfailed', url: request.url(), error: request.failure()?.errorText }));
  // The CDP endpoint can be ready before the application's first navigation completes.
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  await page.reload(); await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  await page.getByLabel('主密码', { exact: true }).fill(fixture.password);
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await page.getByRole('heading', { name: '虚构账号', exact: true }).waitFor();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('点击窗口关闭按钮').selectOption('exit');
  await page.getByRole('button', { name: '保存桌面设置' }).click();
  await page.getByText('桌面设置已保存。', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: '密码库', exact: true }).click();
  await page.screenshot({ path: path.join(output, 'installed.png') });
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${app.pid}).CloseMainWindow()`], { windowsHide: true });
  for (let i = 0; i < 50 && app.exitCode === null; i++) await delay(200); assert.equal(app.exitCode, 0);
  await browser.close().catch(() => {}); browser = undefined;
  execFileSync(path.join(folder, 'Uninstall-KeyRoam.exe'), ['/S'], { windowsHide: true, env });
  const exists = async file => access(file).then(() => true, () => false);
  for (let i = 0; i < 50 && await exists(executable); i++) await delay(200);
  assert.equal(await exists(executable), false);
  assert.deepEqual(await readFile(vault), Buffer.from(fixture.fileHex, 'hex'));
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ folder, result: 'PASS', installedArtifactMatches: true, upgradePreservesVault: true, independentFixtureUnlock: true, externalProductRequests: external, errors, navigation, exitCode: app.exitCode, uninstallPreservesVault: true, webview2Missing: 'NOT_RUN' }, null, 2));
  console.log('PASS: isolated E-drive install, upgrade, real native unlock, normal exit, uninstall preserves vault');
} catch (error) {
  const state = await page?.evaluate(() => ({ url: document.URL, readyState: document.readyState, text: document.body?.innerText })).catch(() => undefined);
  await page?.screenshot({ path: path.join(output, 'failed-install.png') }).catch(() => {});
  await writeFile(path.join(output, 'failed-install.json'), JSON.stringify({ folder, result: 'FAIL', error: String(error), navigation, state, errors, external }, null, 2));
  throw error;
} finally { if (browser) await browser.close().catch(() => {}); if (app?.exitCode === null) app.kill(); }
