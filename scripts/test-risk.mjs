import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { URL } from 'node:url';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { isolatedDesktop } from './isolated-desktop.mjs';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'output', 'risk');
await mkdir(output, { recursive: true });
const results = [];
const quick = process.argv.includes('--quick');
const resultFile = path.join(output, quick ? 'results-quick.json' : 'results.json');
const server = createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><title>Synthetic origin</title><h1>Isolated test page</h1>'); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const testUrl = `http://127.0.0.1:${server.address().port}`;

async function monitor(pid, host) {
  const run = `${host}-${Date.now()}`;
  const stageFile = path.join(output, `${run}.stage`);
  const stopFile = path.join(output, `${run}.stop`);
  const csv = path.join(output, `${run}-memory.csv`);
  const child = spawn('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/sample-memory.ps1'), '-RootPid', String(pid), '-OutputFile', csv, '-StageFile', stageFile, '-StopFile', stopFile], { windowsHide: true, stdio: 'inherit' });
  return {
    stage: async (name, ms = 0) => { await writeFile(stageFile, name); if (ms) await delay(ms); },
    stop: async () => {
      await writeFile(stopFile, 'stop');
      if (child.exitCode === null) await new Promise(resolve => child.once('exit', resolve));
      assert.equal(child.exitCode, 0, 'Memory sampler failed');
      return csv;
    },
  };
}

async function algorithms(page, host, sampler) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (['error', 'warning'].includes(msg.type())) errors.push(msg.text()); });
  const requests = [];
  page.on('request', request => { const url = new URL(request.url()); if (['http:', 'https:'].includes(url.protocol) && !['tauri.localhost', 'ipc.localhost'].includes(url.hostname)) requests.push(request.url()); });
  await page.locator('#run').waitFor();
  await sampler.stage('idle', 1500);
  await sampler.stage('kdf');
  await page.getByRole('button', { name: '验证算法和存储' }).click();
  await page.waitForFunction(() => { const text = document.querySelector('#result').textContent; return text.startsWith('{') || text.startsWith('FAIL'); }, null, { timeout: 60000 });
  const text = await page.locator('#result').textContent();
  assert.ok(!text.startsWith('FAIL'), text);
  const result = JSON.parse(text);
  assert.equal(result.crypto.independentArgon2, true);
  await page.screenshot({ path: path.join(output, `${host}.png`) });
  console.log(`${host}: algorithm vectors, cancellation, IndexedDB PASS; ${quick ? 'quick regression' : 'collecting 5/30/60s memory samples'}`);
  await sampler.stage(quick ? 'after-quick' : 'after-5s', quick ? 500 : 5000);
  if (!quick) {
    await sampler.stage('after-30s', 25000);
    await sampler.stage('after-60s', 30000);
  }
  await sampler.stage('lifecycle');
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  return { ...result, errors, productNetworkRequests: requests };
}

try {
  for (const channel of ['chrome', 'msedge']) {
    const profile = path.join(root, '.test-data', `risk-${channel}-${Date.now()}`);
    const launch = () => chromium.launchPersistentContext(profile, { channel, headless: false, ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging'], viewport: { width: 1000, height: 760 } });
    let context = await launch();
    let sampler;
    try {
      const cdp = await context.browser().newBrowserCDPSession();
      const info = await cdp.send('SystemInfo.getProcessInfo');
      sampler = await monitor(info.processInfo.find(p => p.type === 'browser').id, channel);
      await sampler.stage('browser-without-extension', 3000);
      const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'experiments/risk/dist') });
      const page = await context.newPage();
      await page.goto(`chrome-extension://${id}/index.html`);
      const result = await algorithms(page, channel, sampler);
      const second = await context.newPage();
      await second.goto(page.url());
      await page.evaluate(() => window.probe.acquire());
      assert.equal(await second.evaluate(() => window.probe.acquire().catch(e => e.message)), 'BUSY');
      await page.close();
      await delay(300);
      await second.evaluate(() => window.probe.acquire());
      await second.evaluate(() => window.probe.release());
      const seeded = await second.evaluate(() => chrome.runtime.sendMessage({ type: 'seed' }));
      assert.equal(seeded.ok, true);
      const site = await context.newPage();
      await site.goto(testUrl);
      await site.waitForFunction(() => !!document.documentElement.dataset.probe);
      assert.deepEqual(JSON.parse(await site.locator('html').getAttribute('data-probe')), { sessionDenied: true, messageDenied: true });
      // Actual worker termination, preserving storage.session for the new worker instance.
      const session = await context.newCDPSession(second);
      let workerVersion;
      session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => { for (const v of versions) if (v.scriptURL === `chrome-extension://${id}/background.js` && v.runningStatus === 'running') workerVersion = v.versionId; });
      await session.send('ServiceWorker.enable');
      for (let i = 0; i < 20 && !workerVersion; i++) await delay(100);
      assert.ok(workerVersion, 'Must locate the real extension service worker');
      await session.send('ServiceWorker.stopWorker', { versionId: workerVersion });
      const restored = await second.evaluate(() => chrome.runtime.sendMessage({ type: 'status' }));
      assert.notEqual(restored.bootId, seeded.bootId);
      assert.equal(restored.unlocked, true);
      if (quick) {
        assert.equal(await second.evaluate(() => window.probe.clockProbe().rollbackAndSuspendDivergence), true);
        await second.evaluate(async () => {
          const { probe } = await chrome.storage.session.get('probe');
          probe.deadline.last.wall += 10_000;
          await chrome.storage.session.set({ probe });
        });
        assert.equal((await second.evaluate(() => chrome.runtime.sendMessage({ type: 'status' }))).unlocked, false);
      }
      await second.evaluate(() => chrome.storage.session.set({ probe: { fakeKey: Array(32).fill(7), expires: Date.now() - 1 } }));
      assert.equal((await second.evaluate(() => chrome.runtime.sendMessage({ type: 'status' }))).unlocked, false);
      await second.evaluate(() => chrome.runtime.sendMessage({ type: 'seed' }));
      await session.detach();
      const memoryCsv = await sampler.stop(); sampler = undefined;
      const version = context.browser().version();
      await context.close();
      context = await launch();
      const restartCdp = await context.browser().newBrowserCDPSession();
      await restartCdp.send('Extensions.loadUnpacked', { path: path.join(root, 'experiments/risk/dist') });
      const reopened = await context.newPage();
      await reopened.goto(`chrome-extension://${id}/index.html`);
      assert.equal((await reopened.evaluate(() => chrome.runtime.sendMessage({ type: 'status' }))).unlocked, false);
      results.push({ host: channel, version, ...result, leases: true, contentIsolation: true, workerRestart: true, expiry: true, browserRestartLocked: true, idleSuspendTested: false, clockAnomalyTested: quick, memoryCsv });
      await writeFile(resultFile, JSON.stringify(results, null, 2));
      console.log(`${channel}: lifecycle and access isolation PASS`);
    } finally { if (sampler) await sampler.stop(); await context.close(); }
  }
  const executable = await isolatedDesktop(root, '.tools/artifacts/keyroam-risk.exe', 'desktop-risk');
  const app = spawn(executable, [], { cwd: root, windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19223' } });
  let browser;
  let sampler;
  try {
    for (let i = 0; i < 40; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:19223'); break; } catch { await delay(500); } }
    assert.ok(browser, 'WebView2 is required');
    sampler = await monitor(app.pid, 'webview2');
    const page = browser.contexts()[0].pages()[0];
    const result = await algorithms(page, 'webview2', sampler);
    const memoryCsv = await sampler.stop(); sampler = undefined;
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${app.pid}).CloseMainWindow()`], { windowsHide: true });
    for (let i = 0; i < 30 && app.exitCode === null; i++) await delay(200);
    assert.equal(app.exitCode, 0);
    results.push({ host: 'webview2', version: browser.version(), ...result, exitCode: app.exitCode, memoryCsv });
  } finally { if (sampler) await sampler.stop(); if (browser) await browser.close().catch(() => {}); if (app.exitCode === null) app.kill(); }
  await writeFile(resultFile, JSON.stringify(results, null, 2));
  // Summaries use raw measured totals, not an unsupported attribution to the extension alone.
  for (const result of results) {
    const rows = (await readFile(result.memoryCsv, 'utf8')).trim().split(/\r?\n/).slice(1).map(line => line.split(','));
    result.memory = Object.fromEntries([...new Set(rows.map(row => row[1]))].map(stage => {
      const samples = rows.filter(row => row[1] === stage).map(row => Number(row[2]));
      return [stage, { lastPrivateBytes: samples.at(-1), maxPrivateBytes: Math.max(...samples), count: samples.length }];
    }));
  }
  await writeFile(resultFile, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
} finally { await new Promise(resolve => server.close(resolve)); }
