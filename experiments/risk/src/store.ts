type Snapshot = { revision: string; bytes: Uint8Array };
export async function storageProbe() {
  const name = `keyroam-probe-${crypto.randomUUID()}`;
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('vault');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const read = (key = 'current') => new Promise<Snapshot | undefined>((resolve, reject) => {
    const tx = database.transaction('vault', 'readonly');
    const request = tx.objectStore('vault').get(key);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
  const commit = (expected: string | null, bytes: Uint8Array, abort = false) => new Promise<string>((resolve, reject) => {
    const tx = database.transaction('vault', 'readwrite');
    const store = tx.objectStore('vault');
    const request = store.get('current');
    const revision = crypto.randomUUID();
    let error = 'ABORTED';
    request.onsuccess = () => {
      const current = request.result as Snapshot | undefined;
      if ((current?.revision ?? null) !== expected) { error = 'STALE_REVISION'; tx.abort(); return; }
      if (current) store.put(current, 'backup');
      store.put({ revision, bytes }, 'current');
      if (abort) tx.abort();
    };
    tx.oncomplete = () => resolve(revision);
    tx.onabort = () => reject(new Error(error));
  });
  const verify = (condition: boolean, reason: string) => { if (!condition) throw new Error(reason); };
  try {
    const first = await commit(null, new Uint8Array([1, 2, 3]));
    await commit(first, new Uint8Array([8]), true).then(() => { throw Error('abort accepted'); }, e => verify(e.message === 'ABORTED', 'wrong abort'));
    verify((await read())?.revision === first && !(await read('backup')), 'abort changed data');
    const competing = await Promise.allSettled([commit(first, new Uint8Array([4, 5])), commit(first, new Uint8Array([6, 7]))]);
    verify(competing.filter(r => r.status === 'fulfilled').length === 1, 'CAS must allow exactly one');
    verify(competing.some(r => r.status === 'rejected' && r.reason.message === 'STALE_REVISION'), 'CAS must reject stale writer');
    verify((await read('backup'))?.revision === first, 'previous snapshot not preserved');
    return { transactionAbort: true, concurrentCAS: true, backup: true };
  } finally {
    database.close();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve(); request.onerror = () => reject(request.error);
    });
  }
}
