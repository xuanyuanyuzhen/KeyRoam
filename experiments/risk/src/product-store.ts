import { IndexedDbStore } from '../../../apps/extension/src/store';
import { DesktopStore } from '../../../apps/desktop/src/store';
import type { EncryptedStore } from '@keyroam/core';

const assert = (condition: unknown) => { if (!condition) throw Error('Production store contract failed'); };
export async function productStoreProbe() {
  const desktop = '__TAURI_INTERNALS__' in window;
  const name = `keyroam-test-${crypto.randomUUID()}`;
  const store: EncryptedStore = desktop ? new DesktopStore() : new IndexedDbStore(name);
  const first = new Uint8Array(128).fill(11), next = new Uint8Array(128).fill(22), other = new Uint8Array(128).fill(33);
  const initial = await store.read();
  const r1 = await store.commit(initial?.revision ?? null, first);
  const writes = await Promise.allSettled([store.commit(r1.revision, next), store.commit(r1.revision, other)]);
  assert(writes.filter(r => r.status === 'fulfilled').length === 1);
  assert(writes.filter(r => r.status === 'rejected' && r.reason.code === 'STALE_REVISION').length === 1);
  assert((await store.backup())?.bytes.every(n => n === 11));
  const current = (await store.read())!;
  assert(current.bytes.every(n => n === 22) || current.bytes.every(n => n === 33));
  await store.commit(current.revision, first);
  assert((await store.backup())?.bytes.every(n => n === current.bytes[0]));
  if (store instanceof IndexedDbStore) {
    await store.close();
    const reopened = new IndexedDbStore(name);
    assert((await reopened.read())?.bytes.every(n => n === 11));
    await reopened.close();
    const database = await new Promise<IDBDatabase>((resolve, reject) => { const req = indexedDB.open(name); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    await new Promise<void>(resolve => { const tx = database.transaction('snapshots', 'readwrite'); tx.objectStore('snapshots').put({ bytes: new Uint8Array(128), revision: 'broken' }, 'current'); tx.abort(); tx.onabort = () => resolve(); });
    const afterAbort = new IndexedDbStore(name);
    assert((await afterAbort.read())?.bytes.every(n => n === 11));
    await afterAbort.close();
    await new Promise<void>((resolve, reject) => { const tx = database.transaction('snapshots', 'readwrite'); tx.objectStore('snapshots').delete('current'); tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); });
    const corrupt = new IndexedDbStore(name);
    assert(await corrupt.read().then(() => false, e => e.code === 'CORRUPT_STORE'));
    assert(await corrupt.commit(null, next).then(() => false, e => e.code === 'CORRUPT_STORE'));
    assert((await corrupt.backup()) !== null);
    await corrupt.close(); database.close(); indexedDB.deleteDatabase(name);
  }
  return { adapter: desktop ? 'Rust binary IPC' : 'IndexedDbStore', cas: true, backup: true, corruptionAndAbort: !desktop };
}
