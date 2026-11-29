import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, copyFile, writeFile, readFile, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { isolatedDesktop } from './isolated-desktop.mjs';

const entries = Number(process.argv.find(a => a.startsWith('--entries='))?.split('=')[1] ?? 1000); assert.ok([100, 1000, 10000].includes(entries));
const variant = process.argv.find(a => a.startsWith('--label='))?.split('=')[1]; if (variant) assert.match(variant, /^[a-z0-9-]+$/);
const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, 'output/resources', variant ?? (process.argv.includes('--native') ? (entries === 1000 ? 'native' : `native-${entries}`) : process.argv.includes('--after') ? 'after' : 'before')); await mkdir(output, { recursive: true });
const lockPath = path.join(root, '.test-data/resource-measurement.lock');
const lock = await open(lockPath, 'wx').catch(() => { throw new Error('Another resource measurement is active; run sizes sequentially to avoid CDP and load interference.'); });
const exe = await isolatedDesktop(root, '.tools/artifacts/keyroam.exe', 'resources'), directory = path.dirname(exe);
await mkdir(path.join(directory, 'keyroam-data/vault'), { recursive: true });
await copyFile(path.join(root, `.test-data/scale/${entries}.keyroam`), path.join(directory, 'keyroam-data/vault/current'));
const app = spawn(exe, [], { windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19623' } });
const stage = path.join(output, 'desktop.stage'), stop = path.join(output, `stop-${Date.now()}`), csv = path.join(output, 'desktop-memory.csv');
await writeFile(stage, 'starting');
const sampler = spawn('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/sample-memory.ps1'), '-RootPid', String(app.pid), '-OutputFile', csv, '-StageFile', stage, '-StopFile', stop], { windowsHide: true, stdio: 'inherit' });
let browser;
try {
  for (let i = 0; i < 60; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:19623'); break; } catch { await delay(300); } } assert.ok(browser);
  const page = browser.contexts()[0].pages()[0]; const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.getByRole('heading', { name: '解锁密码库' }).waitFor(); await writeFile(stage, 'locked-idle'); await delay(10000);
  const samples = [];
  for (let i = 0; i < 6; i++) {
    await page.getByLabel('主密码', { exact: true }).fill('scale test only master passphrase');
    await writeFile(stage, 'unlock'); const start = performance.now();
    await page.getByRole('button', { name: '解锁', exact: true }).click(); await page.getByRole('heading', { name: '示例账号 0000', exact: true }).waitFor();
    const elapsed = performance.now() - start; if (i > 0) samples.push(elapsed);
    assert.ok(await page.locator('.account-row').count() <= 100);
    if (i < 5) { await page.getByRole('button', { name: '锁定', exact: true }).click(); await page.getByRole('heading', { name: '解锁密码库' }).waitFor(); }
  }
  await writeFile(stage, 'unlocked-5s'); await delay(5000);
  await writeFile(stage, 'unlocked-30s'); await delay(25000);
  await writeFile(stage, 'unlocked-60s'); await delay(30000);
  await writeFile(stage, 'interaction');
  const last = String(entries - 1).padStart(4, '0');
  await page.getByLabel('搜索账号或网站').fill(last); await page.getByRole('heading', { name: `示例账号 ${last}`, exact: true }).waitFor();
  await page.screenshot({ path: path.join(output, '1000-search.png') });
  await page.getByRole('button', { name: '锁定', exact: true }).click(); await page.getByRole('heading', { name: '解锁密码库' }).waitFor();
  await writeFile(stage, 'relocked-30s'); await delay(30000);
  await writeFile(stop, 'stop'); if (sampler.exitCode === null) await new Promise(resolve => sampler.once('exit', resolve)); assert.equal(sampler.exitCode, 0);
  const lines = (await readFile(csv, 'utf8')).trim().split(/\r?\n/); const headers = lines.shift().replaceAll('"', '').split(','); const data = lines.map(line => Object.fromEntries(line.replaceAll('"', '').split(',').map((v, i) => [headers[i], v])));
  const stages = {};
  for (const row of data) { const key = row.Stage ?? row.stage; const previous = stages[key] ?? { maxPrivateBytes: 0, lastPrivateBytes: 0, lastWorkingSetBytes: 0, samples: 0 }; const p = Number(row.PrivateBytes ?? row.privateBytes); previous.maxPrivateBytes = Math.max(previous.maxPrivateBytes, p); previous.lastPrivateBytes = p; previous.lastWorkingSetBytes = Number(row.WorkingSetBytes ?? row.workingSetBytes); previous.samples++; stages[key] = previous; }
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'desktop.json'), JSON.stringify({ entries, samplesMs: samples, medianMs: [...samples].sort((a,b)=>a-b)[2], stages, errors, runtime: browser.version(), rootDirectory: directory, note: 'Full UI unlock, warm median of 5 after 1 warm-up; sampled private memory includes WebView2 descendants. 50ms sampling plus process enumeration overhead may miss the true transient peak.' }, null, 2));
  console.log(JSON.stringify({ medianMs: [...samples].sort((a,b)=>a-b)[2], stages }, null, 2));
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${app.pid}).CloseMainWindow()`], { windowsHide: true });
  for (let i = 0; i < 50 && app.exitCode === null; i++) await delay(200); assert.equal(app.exitCode, 0);
} finally { await writeFile(stop, 'stop'); if (browser) await browser.close().catch(() => {}); if (app.exitCode === null) app.kill(); await lock.close(); await unlink(lockPath); }
