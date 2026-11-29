import assert from 'node:assert/strict';
/* global fetch */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { connectRaw } from './raw-cdp.mjs';

const root = path.resolve(import.meta.dirname, '..');
const results = [];
await mkdir(path.join(root, 'output/core'), { recursive: true });
const initialize = `window.rpcPort = chrome.runtime.connect({name:'vault'}); window.rpc = (method,args={}) => new Promise((resolve,reject)=>{const requestId=crypto.randomUUID();const onMessage=m=>{if(m.requestId!==requestId)return;rpcPort.onMessage.removeListener(onMessage);resolve(m);};rpcPort.onMessage.addListener(onMessage);rpcPort.postMessage({requestId,method,args});}); true`;
for (const [name, executable, port] of [
  ['chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 19521],
  ['edge', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 19522],
]) {
  const profile = path.join(root, '.test-data', `coordinator-${name}-${Date.now()}`);
  let app, cdp;
  const launch = async () => {
    app = spawn(executable, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
    for (let i = 0; i < 60; i++) {
      try { cdp = await connectRaw((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl); return; }
      catch { await delay(250); }
    }
    throw Error('Browser did not start');
  };
  const evaluate = async (sessionId, expression) => {
    const response = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    assert.equal(response.exceptionDetails, undefined, JSON.stringify(response.exceptionDetails));
    return response.result.value;
  };
  const page = async id => {
    const target = await cdp.send('Target.createTarget', { url: `chrome-extension://${id}/index.html` });
    const attached = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    await delay(800); await evaluate(attached.sessionId, initialize);
    return { ...target, ...attached };
  };
  const rpc = (p, method, args = {}) => evaluate(p.sessionId, `rpc(${JSON.stringify(method)},${JSON.stringify(args)})`);
  try {
    await launch();
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'apps/extension/dist') });
    const first = await page(id), second = await page(id);
    assert.equal((await rpc(first, 'begin', { kind: 'create' })).ok, true);
    assert.equal((await rpc(second, 'begin', { kind: 'create' })).error.code, 'BUSY');
    await cdp.send('Target.closeTarget', { targetId: first.targetId }); await delay(200);
    const ticket = await rpc(second, 'begin', { kind: 'create' }); assert.equal(ticket.ok, true);
    const key = Array.from({ length: 32 }, (_, i) => i + 1); // Synthetic coordinator key; real KDF is covered by the three-host probe.
    assert.equal((await rpc(second, 'finish', { id: ticket.value.id, key })).ok, true);
    let status = (await rpc(second, 'status')).value; assert.equal(status.state, 'UNLOCKED');
    const draft = { title: 'Coordinator test', username: 'demo', password: 'synthetic-only', notes: '', sites: [] };
    assert.equal((await rpc(second, 'save', { draft, revision: status.revision })).ok, true);
    assert.equal((await rpc(second, 'save', { draft, revision: status.revision })).error.code, 'STALE_REVISION');
    const rows = (await rpc(second, 'list')).value; assert.equal(rows.length, 1); assert.equal('password' in rows[0], false);
    console.log(`${name}: coordinator create/save/list complete`);
    const iframeDenied = await evaluate(second.sessionId, `new Promise(resolve=>{document.addEventListener('securitypolicyviolation',e=>{if(['frame-src','child-src','default-src'].includes(e.effectiveDirective))resolve(true)},{once:true});const f=document.createElement('iframe');f.src=location.href;f.onload=()=>{try{const p=f.contentWindow.chrome.runtime.connect({name:'vault'});p.onDisconnect.addListener(()=>resolve(true));p.onMessage.addListener(()=>resolve(false));p.postMessage({requestId:'subframe',method:'get',args:{id:${JSON.stringify(rows[0].id)}}});}catch{resolve(true)}};document.body.append(f);setTimeout(()=>resolve(false),4000);})`);
    assert.equal(iframeDenied, true);
    await cdp.send('Target.closeTarget', { targetId: second.targetId });
    console.log(`${name}: production lease/CAS/source checks PASS; waiting 40 seconds for natural suspension`);
    await delay(40000);
    assert.ok(!(await cdp.send('Target.getTargets')).targetInfos.some(t => t.type === 'service_worker' && t.url === `chrome-extension://${id}/background.js`), 'Production worker must suspend');
    const wake = await page(id);
    status = (await rpc(wake, 'status')).value; assert.equal(status.state, 'UNLOCKED');
    assert.equal((await rpc(wake, 'get', { id: rows[0].id })).value.password, 'synthetic-only');
    await rpc(wake, 'lock'); assert.equal((await rpc(wake, 'get', { id: rows[0].id })).error.code, 'LOCKED');
    const unlock = (await rpc(wake, 'begin', { kind: 'unlock' })).value;
    assert.equal((await rpc(wake, 'finish', { id: unlock.id, key })).ok, true);
    await cdp.send('Browser.close'); cdp.close(); await delay(1000);
    await launch();
    const loaded = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'apps/extension/dist') });
    const reopened = await page(loaded.id);
    assert.equal((await rpc(reopened, 'status')).value.state, 'LOCKED');
    results.push({ host: name, lease: true, ownerCloseReleases: true, realCas: true, subframeDenied: true, naturalSuspend: true, authenticatedSessionRestore: true, lockRejectsRead: true, browserRestartLocked: true });
    await writeFile(path.join(root, 'output/core/coordinator.json'), JSON.stringify(results, null, 2));
    console.log(`${name}: production natural suspension and restart lock PASS`);
  } finally {
    if (cdp) { await cdp.send('Browser.close').catch(() => {}); cdp.close(); }
    if (app?.exitCode === null) { await delay(500); if (app.exitCode === null) app.kill(); }
  }
}
