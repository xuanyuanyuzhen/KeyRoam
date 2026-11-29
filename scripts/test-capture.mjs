/* global chrome */
import assert from 'node:assert/strict';
import { cp, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:https';
import { chromium } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';
import { rawPopup } from './raw-popup.mjs';

const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, 'output/capture'); await mkdir(output, { recursive: true });
const server = createServer({ key: await readFile(path.join(root, '.test-data/tls/key.pem')), cert: await readFile(path.join(root, '.test-data/tls/cert.pem')) }, (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<!doctype html><title>Capture test</title><style>body{padding:50px;font:16px sans-serif}input,button{padding:12px;margin:6px}</style><form action="/next" method="get"><input id="user" autocomplete="username"><input id="pass" type="password"><button>Submit</button></form><script>${req.url.includes('spa') ? 'document.querySelector("form").onsubmit=e=>e.preventDefault()' : ''}</script>`); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const origin = `https://login.example.test:${server.address().port}`;
const testExtension = path.join(root, '.test-data', `capture-extension-${Date.now()}`);
await cp(path.join(root, 'apps/extension/dist'), testExtension, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(testExtension, 'manifest.json')));
assert.equal(manifest.host_permissions, undefined);
manifest.host_permissions = ['https://login.example.test/*'];
await writeFile(path.join(testExtension, 'manifest.json'), JSON.stringify(manifest));
const results = [];
try {
  for (const channel of ['chrome', 'msedge']) {
    const context = await chromium.launchPersistentContext(path.join(root, '.test-data', `capture-${channel}-${Date.now()}`), { channel, headless: false, ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging', '--ignore-certificate-errors', '--host-resolver-rules=MAP *.example.test 127.0.0.1'] });
    const errors = []; context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    try {
      const cdp = await context.browser().newBrowserCDPSession(), { id } = await cdp.send('Extensions.loadUnpacked', { path: testExtension });
      const manager = await context.newPage(); await manager.goto(`chrome-extension://${id}/index.html`);
      await manager.getByLabel('主密码', { exact: true }).fill('capture test master password'); await manager.getByLabel('再次输入主密码').fill('capture test master password'); await manager.getByRole('button', { name: '创建密码库', exact: true }).click(); await manager.getByRole('button', { name: '新增账号', exact: true }).waitFor();
      const website = await context.newPage(); await website.goto(`${origin}/spa`);
      const targetId = (await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] })).targetInfos.find(t => t.url === website.url()).targetId;
      const popup = async () => {
        await website.bringToFront(); await cdp.send('Extensions.triggerAction', { id, targetId });
        for (let i = 0; i < 40; i++) { const target = (await cdp.send('Target.getTargets')).targetInfos.find(t => t.type === 'page' && t.url === `chrome-extension://${id}/popup.html`); if (target) { const ui = await rawPopup(cdp, target.targetId); await ui.getByRole('heading', { name: '密码库', exact: true }).waitFor(); return ui; } await delay(100); } throw Error('Missing action popup');
      };
      const candidates = () => manager.evaluate(async () => (await chrome.storage.session.get('candidates')).candidates ?? []);
      await website.locator('#user').fill('captured-user'); await website.locator('#pass').fill('captured-secret'); await website.getByRole('button', { name: 'Submit' }).click();
      assert.equal((await candidates()).length, 0);
      let ui = await popup(); await ui.getByRole('button', { name: '开启本站记录' }).click(); await ui.getByRole('button', { name: '关闭本站记录' }).waitFor(); await ui.close();
      await website.getByRole('button', { name: 'Submit' }).click();
      for (let i = 0; i < 40 && !(await candidates()).length; i++) await delay(100);
      assert.equal((await candidates()).length, 1); assert.ok(!JSON.stringify(await candidates()).includes('captured-secret'));
      await website.getByRole('button', { name: 'Submit' }).click(); await delay(200); assert.equal((await candidates()).length, 1);
      ui = await popup(); await ui.getByRole('button', { name: '待确认 ·' }).click(); await ui.getByRole('dialog').getByRole('button', { name: '确认保存', exact: true }).click(); await ui.getByRole('heading', { name: 'login.example.test', exact: true }).waitFor();
      assert.equal((await candidates()).length, 0); await ui.close();
      await website.locator('#pass').fill('updated-secret'); await website.getByRole('button', { name: 'Submit' }).click();
      for (let i = 0; i < 40 && !(await candidates()).length; i++) await delay(100);
      ui = await popup(); await ui.getByRole('button', { name: '待确认 ·' }).click(); await ui.getByRole('dialog').getByRole('button', { name: '丢弃', exact: true }).click(); for (let i = 0; i < 40 && (await candidates()).length; i++) await delay(100); assert.equal((await candidates()).length, 0); await ui.close();
      await website.goto(`${origin}/navigate`); await delay(500); await website.locator('#user').fill('navigation-user'); await website.locator('#pass').fill('navigation-secret'); await website.getByRole('button', { name: 'Submit' }).click(); await website.waitForURL('**/next?');
      for (let i = 0; i < 40 && !(await candidates()).length; i++) await delay(100);
      assert.equal((await candidates()).length, 1); assert.equal((await candidates())[0].origin, origin);
      ui = await popup(); await ui.getByRole('button', { name: '关闭本站记录' }).click(); await ui.getByRole('button', { name: '开启本站记录' }).waitFor(); assert.equal((await candidates()).length, 0); await ui.close();
      await website.locator('#user').fill('must-not-record'); await website.locator('#pass').fill('disabled-secret'); await website.getByRole('button', { name: 'Submit' }).click(); await delay(300); assert.equal((await candidates()).length, 0);
      ui = await popup(); await ui.getByRole('button', { name: '开启本站记录' }).click(); await ui.getByRole('button', { name: '关闭本站记录' }).waitFor(); await ui.getByRole('button', { name: '锁定', exact: true }).click(); await ui.getByRole('heading', { name: '解锁密码库' }).waitFor(); await ui.close();
      await website.locator('#user').fill('locked-user'); await website.locator('#pass').fill('locked-secret'); await website.getByRole('button', { name: 'Submit' }).click(); await delay(200); assert.equal((await candidates()).length, 0);
      await manager.reload(); await manager.getByLabel('主密码', { exact: true }).fill('capture test master password'); await manager.getByRole('button', { name: '解锁', exact: true }).click(); await manager.getByRole('heading', { name: 'login.example.test', exact: true }).waitFor();
      await manager.screenshot({ path: path.join(output, `${channel}-saved.png`) }); assert.deepEqual(errors, []);
      results.push({ host: channel, testOnlyPregrantedOrigin: 'https://login.example.test/*', nativePermissionPrompt: 'NOT_RUN', disabledNoCapture: true, encryptedCandidate: true, duplicateSubmit: true, explicitConfirm: true, discard: true, navigationSourceRetained: true, disableClears: true, lockedRejects: true, errors });
      await writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2)); console.log(`${channel}: real capture submit/confirm/discard/navigation/disable/lock PASS (native permission prompt excluded)`);
    } finally { await context.close(); }
  }
} finally { server.close(); }
