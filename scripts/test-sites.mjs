import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
/* global window */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import path from 'node:path';
import { chromium } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';
import { rawPopup } from './raw-popup.mjs';

const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, 'output/sites'); await mkdir(output, { recursive: true });
const html = variant => `<!doctype html><meta charset="utf-8"><title>Isolated test login</title><style>body{font:16px sans-serif;padding:40px}form{margin:20px}input,button{padding:12px;margin:8px}#decoy{display:none}</style><h1>Synthetic login</h1><form id="login"><input id="username" autocomplete="username"><input id="password" type="password" autocomplete="current-password"><input id="decoy" type="password"><button>Submit</button></form>${variant === 'multi' ? '<form id="other"><input id="user2" autocomplete="username"><input id="pass2" type="password"><button>Submit two</button></form>' : ''}<script>window.submissions=0;window.events=0;document.addEventListener('submit',e=>{e.preventDefault();submissions++});document.addEventListener('input',()=>events++);</script>`;
const server = createServer({ key: await readFile(path.join(root, '.test-data/tls/key.pem')), cert: await readFile(path.join(root, '.test-data/tls/cert.pem')) }, (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html(req.url.includes('multi') ? 'multi' : 'single')); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const port = server.address().port;
const origin = `https://login.example.test:${port}`, results = [];
try {
  for (const channel of ['chrome', 'msedge']) {
    const context = await chromium.launchPersistentContext(path.join(root, '.test-data', `sites-${channel}-${Date.now()}`), { channel, headless: false, ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging', '--ignore-certificate-errors', '--host-resolver-rules=MAP *.example.test 127.0.0.1'], viewport: { width: 1100, height: 850 } });
    const errors = [];
    context.on('page', p => { p.on('pageerror', e => errors.push(e.message)); });
    try {
      const cdp = await context.browser().newBrowserCDPSession(); const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'apps/extension/dist') });
      const manager = await context.newPage(); await manager.goto(`chrome-extension://${id}/index.html`);
      await manager.getByLabel('主密码', { exact: true }).fill('website test master password'); await manager.getByLabel('再次输入主密码').fill('website test master password');
      await manager.getByRole('button', { name: '创建密码库', exact: true }).click(); await manager.getByRole('button', { name: '新增账号', exact: true }).click();
      let dialog = manager.getByRole('dialog'); await dialog.getByLabel('名称', { exact: true }).fill('Site Account'); await dialog.getByLabel('默认登录名').fill('default-user'); await dialog.getByLabel('密码', { exact: true }).fill('fake-password'); await dialog.getByLabel('关联网站').fill(`${origin} | site-user`); await dialog.getByRole('button', { name: '保存', exact: true }).click(); await manager.getByRole('heading', { name: 'Site Account' }).waitFor();
      const website = await context.newPage(); await website.goto(`${origin}/single`);
      const tabTargets = (await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] })).targetInfos;
      const targetId = tabTargets.find(t => t.url === website.url())?.targetId;
      assert.ok(targetId, JSON.stringify(tabTargets));
      const openPopup = async () => {
        await website.bringToFront(); await cdp.send('Extensions.triggerAction', { id, targetId });
        for (let i = 0; i < 50; i++) { const target = (await cdp.send('Target.getTargets')).targetInfos.find(t => t.type === 'page' && t.url === `chrome-extension://${id}/popup.html`); if (target) { const popup = await rawPopup(cdp, target.targetId); await popup.getByRole('heading', { name: '密码库', exact: true }).waitFor(); return popup; } await delay(100); }
        throw Error('Actual action popup did not open: ' + JSON.stringify((await cdp.send('Target.getTargets', { filter: [{}] })).targetInfos.map(t => ({ type: t.type, url: t.url, id: t.targetId }))) + ' pages=' + context.pages().map(p => p.url()));
      };
      let popup = await openPopup(); await popup.getByText('匹配当前网站', { exact: true }).waitFor();
      await popup.getByRole('button', { name: '填写', exact: true }).click();
      await popup.getByRole('dialog').getByText('Site Account · site-user', { exact: true }).waitFor();
      await popup.getByRole('dialog').getByRole('button', { name: '确认填写', exact: true }).click();
      assert.equal(await website.locator('#username').inputValue(), 'site-user'); assert.equal(await website.locator('#password').inputValue(), 'fake-password'); assert.equal(await website.locator('#decoy').inputValue(), '');
      assert.equal(await website.evaluate(() => window.submissions), 0); assert.equal(await website.evaluate(() => window.events), 2);
      await website.screenshot({ path: path.join(output, `${channel}-filled.png`) }); await popup.close();
      let latency;
      if (process.argv.includes('--latency')) {
        const samples = { openAndMatch: [], identifyAndConfirmFill: [] };
        for (let i = 0; i < 6; i++) {
          await website.goto(`${origin}/single`);
          let start = performance.now(); popup = await openPopup();
          await popup.getByText('匹配当前网站', { exact: true }).waitFor();
          if (i > 0) samples.openAndMatch.push(performance.now() - start);
          start = performance.now();
          await popup.getByRole('button', { name: '填写到当前网站' }).click();
          await popup.getByRole('dialog').getByRole('button', { name: '确认填写', exact: true }).click();
          await website.waitForFunction(() => document.querySelector('#username').value === 'site-user' && document.querySelector('#password').value === 'fake-password');
          if (i > 0) samples.identifyAndConfirmFill.push(performance.now() - start);
          assert.equal(await website.evaluate(() => window.submissions), 0);
          await popup.close();
        }
        latency = { entries: 1, timings: Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, { samplesMs: values, medianMs: [...values].sort((a,b) => a-b)[2], maxMs: Math.max(...values) }])), note: 'Real native action popup and isolated HTTPS form; 1 warm-up + 5 samples, including CDP automation/polling and confirmation click. Single account, not a bulk-vault benchmark.' };
      }
      await website.goto(`${origin}/multi`); popup = await openPopup(); await popup.getByRole('button', { name: '填写到当前网站' }).click(); dialog = popup.getByRole('dialog');
      assert.equal(await dialog.getByLabel('目标字段').inputValue(), ''); await dialog.getByLabel('目标字段').selectOption({ index: 2 }); await dialog.getByRole('button', { name: '确认填写', exact: true }).click();
      assert.equal(await website.locator('#password').inputValue(), ''); assert.equal(await website.locator('#pass2').inputValue(), 'fake-password'); await popup.close();
      await website.goto(`${origin}/single`); popup = await openPopup(); await popup.getByRole('button', { name: '填写到当前网站' }).click();
      await website.locator('#password').evaluate(e => e.replaceWith(e.cloneNode()));
      await popup.getByRole('dialog').getByRole('button', { name: '确认填写', exact: true }).click(); await popup.getByRole('dialog').getByText('页面或字段已经变化，请重新识别。').waitFor(); assert.equal(await website.locator('#password').inputValue(), ''); await popup.close();
      await website.goto(`https://similar.example.test:${port}/single`); popup = await openPopup();
      assert.equal(await popup.getByRole('button', { name: '填写到当前网站' }).count(), 0);
      await popup.getByRole('button', { name: '关联当前网站' }).click(); await popup.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
      assert.equal(await popup.getByRole('button', { name: '填写到当前网站' }).count(), 0);
      await popup.getByRole('button', { name: '关联当前网站' }).click(); await popup.getByRole('dialog').getByLabel('本站登录名（留空使用默认）').fill('second-site'); await popup.getByRole('dialog').getByRole('button', { name: '确认关联' }).click(); await popup.getByRole('button', { name: '填写到当前网站' }).waitFor();
      await popup.screenshot({ path: path.join(output, `${channel}-popup.png`) });
      assert.deepEqual(errors, []); results.push({ host: channel, actualActionPopup: true, matched: true, usernameOverride: true, noAutoSubmit: true, hiddenIgnored: true, explicitMultiGroup: true, replacedFieldRejected: true, unboundRejected: true, confirmAndCancelBinding: true, errors, ...(latency ? { latency } : {}) });
      await writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2)); console.log(`${channel}: real action popup, exact origin, fill groups and changed-field rejection PASS`);
    } finally { await context.close(); }
  }
} finally { server.close(); }
