import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { connectRaw } from './raw-cdp.mjs';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'output/risk');
await mkdir(output, { recursive: true });
const results = [];
for (const [name, exe, port] of [
  ['chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 19321],
  ['edge', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 19322],
]) {
  const profile = path.join(root, '.test-data', `idle-${name}-${Date.now()}`);
  const app = spawn(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let cdp;
  try {
    for (let i = 0; i < 40; i++) {
      try { const response = await fetch(`http://127.0.0.1:${port}/json/version`); cdp = await connectRaw((await response.json()).webSocketDebuggerUrl); break; }
      catch { await delay(250); }
    }
    assert.ok(cdp, 'Isolated browser CDP is required');
    const measure = async () => {
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
      const ids = processInfo.map(p => p.id).join(',');
      const samples = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-Process -Id ${ids} -ErrorAction SilentlyContinue | Select-Object Id,PrivateMemorySize64,WorkingSet64 | ConvertTo-Json -Compress; exit 0`], { windowsHide: true, encoding: 'utf8' }));
      return { privateBytes: samples.reduce((s, p) => s + p.PrivateMemorySize64, 0), workingSetBytes: samples.reduce((s, p) => s + p.WorkingSet64, 0), processes: samples };
    };
    await delay(3000);
    const baseline = await measure();
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'experiments/risk/dist') });
    const { targetId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${id}/index.html` });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await delay(1000);
    const seeded = await cdp.send('Runtime.evaluate', { expression: "chrome.runtime.sendMessage({type:'seed'})", awaitPromise: true, returnByValue: true }, sessionId);
    assert.equal(seeded.result.value.ok, true);
    const opened = await measure();
    await cdp.send('Target.detachFromTarget', { sessionId });
    await cdp.send('Target.closeTarget', { targetId });
    console.log(`${name}: closed UI; 40 seconds with no worker debugger attachment`);
    await delay(40000);
    const targets = (await cdp.send('Target.getTargets')).targetInfos;
    assert.ok(!targets.some(t => t.type === 'service_worker' && t.url === `chrome-extension://${id}/background.js`), 'Worker must suspend naturally');
    const suspended = await measure();
    const wake = await cdp.send('Target.createTarget', { url: `chrome-extension://${id}/index.html` });
    const attach = await cdp.send('Target.attachToTarget', { targetId: wake.targetId, flatten: true });
    await delay(500);
    const restored = await cdp.send('Runtime.evaluate', { expression: "chrome.runtime.sendMessage({type:'status'})", awaitPromise: true, returnByValue: true }, attach.sessionId);
    assert.equal(restored.result.value.unlocked, true);
    assert.notEqual(restored.result.value.bootId, seeded.result.value.bootId);
    results.push({ name, naturalSuspend: true, sessionRestored: true, baseline, opened, suspended, closedUiIncrementPrivateBytes: suspended.privateBytes - baseline.privateBytes });
    await writeFile(path.join(output, 'idle-results.json'), JSON.stringify(results, null, 2));
    await cdp.send('Browser.close');
  } finally { if (cdp) { await cdp.send('Browser.close').catch(() => {}); cdp.close(); } if (app.exitCode === null) { await delay(500); if (app.exitCode === null) app.kill(); } }
}
console.log(JSON.stringify(results, null, 2));
