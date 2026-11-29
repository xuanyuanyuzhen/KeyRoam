import vector from '../vector.json';
import { storageProbe } from './store';
import { clockProbe } from './clock';
import { productStoreProbe } from './product-store';
import { productVaultProbe } from './product-vault';
import fileVector from '../../../tests/fixtures/v1.json';
import { parseEnvelope, importKey, decryptEnvelope } from '@keyroam/crypto';
import './style.css';

const fromHex = (s: string) => Uint8Array.from(s.match(/../g)!, n => parseInt(n, 16));
const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
let active: { worker: Worker; reject: (e: Error) => void } | undefined;
const cancel = () => {
  if (active) { active.worker.terminate(); active.reject(new Error('CANCELLED')); active = undefined; }
};
const derive = () => new Promise<{ key: Uint8Array<ArrayBuffer>; elapsedMs: number; wasmInstantiated: boolean }>((resolve, reject) => {
  if (active) { reject(new Error('BUSY')); return; }
  const worker = new Worker(new URL('./kdf.worker.ts', import.meta.url), { type: 'module' });
  active = { worker, reject };
  worker.onmessage = ({ data }) => {
    if (active?.worker !== worker) return;
    worker.terminate(); active = undefined;
    if (data.error) reject(new Error(data.error)); else resolve(data);
  };
  worker.onerror = () => { worker.terminate(); active = undefined; reject(new Error('WORKER_FAILED')); };
  const password = new TextEncoder().encode(vector.password);
  worker.postMessage({ password, salt: fromHex(vector.salt) }, [password.buffer]);
});
window.addEventListener('pagehide', cancel);

async function cryptoProbe() {
  const samples: number[] = [];
  let wasmInstantiated = false;
  for (let i = 0; i < 6; i++) {
    const derived = await derive();
    if (hex(derived.key) !== vector.key) throw Error('Independent Argon2id vector mismatch');
    wasmInstantiated = derived.wasmInstantiated;
    if (i > 0) samples.push(derived.elapsedMs);
    const key = await crypto.subtle.importKey('raw', derived.key, 'AES-GCM', false, ['encrypt', 'decrypt']);
    const fullFile = await decryptEnvelope(parseEnvelope(fromHex(fileVector.fileHex)), await importKey(derived.key));
    if (JSON.stringify(fullFile) !== JSON.stringify(fileVector.payload)) throw Error('Independent v1 file mismatch');
    derived.key.fill(0);
    const params = { name: 'AES-GCM', iv: fromHex(vector.nonce), additionalData: fromHex(vector.aad), tagLength: 128 };
    const encrypted = new Uint8Array(await crypto.subtle.encrypt(params, key, fromHex(vector.plaintext)));
    if (hex(encrypted) !== vector.ciphertext) throw Error('Independent AES-GCM vector mismatch');
    const plaintext = new Uint8Array(await crypto.subtle.decrypt(params, key, fromHex(vector.ciphertext)));
    if (hex(plaintext) !== vector.plaintext) throw Error('Independent decryption mismatch');
    plaintext.fill(0);
    encrypted[encrypted.length - 1]! ^= 1;
    let rejected = false;
    try { await crypto.subtle.decrypt(params, key, encrypted); } catch { rejected = true; }
    if (!rejected) throw Error('Tampered authentication tag accepted');
  }
  const pending = derive().catch(error => error.message);
  const busy = await derive().catch(error => error.message);
  cancel();
  if (await pending !== 'CANCELLED' || busy !== 'BUSY' || active) throw Error('Cancellation/concurrency failed');
  // A new worker must succeed after cancellation; no result may arrive from the old worker.
  const next = await derive();
  next.key.fill(0);
  const ordered = [...samples].sort((a, b) => a - b);
  return { independentArgon2: true, independentAesGcm: true, independentFullFile: true, tamperRejected: true, cancelled: true, serialized: true, wasmInstantiated, samplesMs: samples, medianMs: ordered[2], maxMs: ordered[4] };
}
let port: chrome.runtime.Port | undefined;
let leaseToken: string | undefined;
const acquire = () => new Promise<string>((resolve, reject) => {
  port = chrome.runtime.connect({ name: 'kdf' });
  port.onDisconnect.addListener(() => { cancel(); port = undefined; leaseToken = undefined; reject(new Error('DISCONNECTED')); });
  port.onMessage.addListener(data => {
    if (data.error) { port?.disconnect(); reject(new Error(data.error)); }
    else { leaseToken = data.token; resolve(data.token); }
  });
  port.postMessage({ type: 'acquire' });
});
const release = () => { port?.postMessage({ type: 'release', token: leaseToken }); port?.disconnect(); port = undefined; leaseToken = undefined; };
const probe = { run: async () => ({ crypto: await cryptoProbe(), storage: await storageProbe(), productVault: await productVaultProbe(), productStore: await productStoreProbe(), clock: clockProbe() }), clockProbe, derive: async () => { const r = await derive(); r.key.fill(0); return r.elapsedMs; }, cancel, acquire, release };
Object.assign(window, { probe });
document.querySelector<HTMLButtonElement>('#run')!.onclick = async () => {
  const status = document.querySelector('#result')!;
  status.textContent = 'RUNNING';
  try { status.textContent = JSON.stringify(await probe.run(), null, 2); } catch (error) { status.textContent = `FAIL: ${String(error)}`; }
};
