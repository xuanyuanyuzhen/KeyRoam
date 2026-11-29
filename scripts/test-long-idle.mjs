/* global fetch */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { connectRaw } from './raw-cdp.mjs';

const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, 'output/integration'); await mkdir(output, { recursive: true });
const results = [];
await Promise.all([
  ['chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 19621],
  ['edge', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 19622],
].map(async ([name, exe, port]) => {
  const app = spawn(exe, [`--user-data-dir=${path.join(root, '.test-data', `long-idle-${name}-${Date.now()}`)}`, `--remote-debugging-port=${port}`, '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let cdp;
  try {
    for (let i = 0; i < 60; i++) { try { cdp = await connectRaw((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl); break; } catch { await delay(250); } }
    assert.ok(cdp); const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'apps/extension/dist') });
    const open = async () => { const { targetId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${id}/index.html` }); const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }); await delay(700); return { targetId, sessionId }; };
    const evaluate = async (sessionId, expression) => { const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId); assert.equal(r.exceptionDetails, undefined, JSON.stringify(r.exceptionDetails)); return r.result.value; };
    const first = await open();
    const seeded = await evaluate(first.sessionId, `(async()=>{const p=chrome.runtime.connect({name:'vault'});const rpc=(method,args={})=>new Promise(resolve=>{const requestId=crypto.randomUUID();const h=r=>{if(r.requestId===requestId){p.onMessage.removeListener(h);resolve(r)}};p.onMessage.addListener(h);p.postMessage({method,args,requestId})});const t=await rpc('begin',{kind:'create'});await rpc('finish',{id:t.value.id,key:Array(32).fill(17)});const s=await rpc('status');p.disconnect();return s})()`);
    assert.equal(seeded.value.state, 'UNLOCKED'); assert.equal(seeded.value.lockMinutes, 15);
    const start = Date.now(); await cdp.send('Target.closeTarget', { targetId: first.targetId });
    await delay(40000);
    assert.ok(!(await cdp.send('Target.getTargets')).targetInfos.some(t => t.type === 'service_worker' && t.url === `chrome-extension://${id}/background.js`));
    console.log(`${name}: natural suspension confirmed; continuing real 15-minute idle interval`);
    await delay(Math.max(0, 905000 - (Date.now() - start)));
    const wake = await open();
    const result = await evaluate(wake.sessionId, `(async()=>{const p=chrome.runtime.connect({name:'vault'});const status=await new Promise(resolve=>{p.onMessage.addListener(m=>{if(m.requestId==='status')resolve(m)});p.postMessage({requestId:'status',method:'status'})});const record=await chrome.storage.session.get('vaultSession');p.disconnect();return {status:status.value,keyAbsent:!record.vaultSession}})()`);
    assert.equal(result.status.state, 'LOCKED'); assert.equal(result.keyAbsent, true);
    results.push({ host: name, elapsedMs: Date.now() - start, naturalSuspend: true, defaultMinutes: 15, lockedAfterRealInterval: true, sessionKeyAbsent: true });
    await writeFile(path.join(output, `long-idle-${name}.json`), JSON.stringify(results.find(r => r.host === name), null, 2));
    console.log(`${name}: real 15-minute idle lock PASS`);
  } finally { if (cdp) { await cdp.send('Browser.close').catch(() => {}); cdp.close(); } if (app.exitCode === null) { await delay(500); if (app.exitCode === null) app.kill(); } }
}));
