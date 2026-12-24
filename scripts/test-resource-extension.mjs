import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { spawn } from 'node:child_process';
import { mkdir, writeFile, readFile, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const entryCount = Number(process.argv[2] ?? 1000);
assert.ok([100, 1000, 10000].includes(entryCount), 'Choose 100, 1000, or 10000 entries');
const lite = process.argv.includes('--lite');
const release = lite ? '0.1.0-preview-lite' : JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'output/resources', lite ? `lite-extension-${entryCount}` : entryCount === 1000 ? 'extension' : `extension-${entryCount}`);
await mkdir(output, { recursive: true });
const lockPath = path.join(root, '.test-data/resource-measurement.lock');
const lock = await open(lockPath, 'wx');
try {
  for (const channel of ['chrome', 'msedge']) {
    const context = await chromium.launchPersistentContext(path.join(root, '.test-data', `scale-${channel}-${Date.now()}`), { channel, headless: false, ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging'], viewport: { width: 1000, height: 760 } });
    const cdp = await context.browser().newBrowserCDPSession();
    const info = await cdp.send('SystemInfo.getProcessInfo'); const pid = info.processInfo.find(p => p.type === 'browser').id;
    const stage = path.join(output, `${channel}.stage`), stop = path.join(output, `${channel}-${Date.now()}.stop`), csv = path.join(output, `${channel}-memory.csv`);
    await writeFile(stage, 'browser-without-extension');
    const sampler = spawn('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/sample-memory.ps1'), '-RootPid', String(pid), '-OutputFile', csv, '-StageFile', stage, '-StopFile', stop], { windowsHide: true, stdio: 'inherit' });
    try {
      await delay(8000);
      const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'release', release, 'extension') });
      await writeFile(stage, 'setup-import');
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(`chrome-extension://${id}/index.html`);
      await page.getByLabel('主密码', { exact: true }).fill('scale test only master passphrase');
      await page.getByLabel('再次输入主密码', { exact: true }).fill('scale test only master passphrase');
      await page.getByRole('button', { name: '创建密码库', exact: true }).click();
      await page.getByRole('button', { name: '导入', exact: true }).click();
      await page.getByLabel('KeyRoam 文件').setInputFiles(path.join(root, `.test-data/scale/${entryCount}.keyroam`));
      await page.getByLabel('来源文件的主密码').fill('scale test only master passphrase');
      await page.getByRole('button', { name: '预览导入' }).click();
      await page.getByRole('button', { name: '确认导入', exact: true }).click();
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await page.getByRole('button', { name: '锁定', exact: true }).click();
      const samplesMs = [];
      for (let i = 0; i < 6; i++) {
        await page.getByLabel('主密码', { exact: true }).fill('scale test only master passphrase');
        await writeFile(stage, 'unlock'); const start = performance.now();
        await page.getByRole('button', { name: '解锁', exact: true }).click();
        await page.getByRole('heading', { name: '示例账号 0000', exact: true }).waitFor();
        if (i) samplesMs.push(performance.now() - start);
        assert.equal(await page.locator('.account-row').count(), lite ? 24 : 100);
        if (i < 5) await page.getByRole('button', { name: '锁定', exact: true }).click();
      }
      await writeFile(stage, 'unlocked-5s'); await delay(5000);
      await writeFile(stage, 'unlocked-30s'); await delay(25000);
      await writeFile(stage, 'interaction');
      const lastAccount = String(entryCount - 1).padStart(4, '0');
      await page.getByLabel('搜索账号或网站').fill(lastAccount);
      await page.getByRole('heading', { name: `示例账号 ${lastAccount}`, exact: true }).waitFor();
      await page.screenshot({ path: path.join(output, `${channel}-${entryCount}.png`) });
      await writeFile(stop, 'stop'); if (sampler.exitCode === null) await new Promise(resolve => sampler.once('exit', resolve));
      assert.deepEqual(errors, []);
      const lines = (await readFile(csv, 'utf8')).trim().split(/\r?\n/), keys = lines.shift().split(',');
      const stages = {};
      for (const line of lines) { const row = Object.fromEntries(line.split(',').map((v, i) => [keys[i], v])); const s = stages[row.stage] ?? { maxPrivateBytes: 0, lastPrivateBytes: 0, lastWorkingSetBytes: 0, samples: 0 }; s.maxPrivateBytes = Math.max(s.maxPrivateBytes, Number(row.privateBytes)); s.lastPrivateBytes = Number(row.privateBytes); s.lastWorkingSetBytes = Number(row.workingSetBytes); s.samples++; stages[row.stage] = s; }
      await writeFile(path.join(output, `${channel}.json`), JSON.stringify({ host: channel, entries: entryCount, samplesMs, medianMs: [...samplesMs].sort((a,b) => a-b)[2], maxMs: Math.max(...samplesMs), stages, errors, note: 'Whole isolated browser process tree, not extension-exclusive memory. A blank browser baseline and one management tab differ; debugger attachment affects worker lifetime. Natural suspension is tested separately by test-coordinator/long-idle.' }, null, 2));
      console.log(`${channel}: ${entryCount}-entry real UI unlock/search PASS; median ${[...samplesMs].sort((a,b) => a-b)[2].toFixed(2)} ms`);
    } finally { await writeFile(stop, 'stop'); await context.close(); }
  }
} finally { await lock.close(); await unlink(lockPath); }
