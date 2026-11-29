import { LIMITS, fail } from '@keyroam/core';

// Only encrypted file bytes go through this mailbox; runtime JSON messages carry small opaque IDs.
export async function transfer(action: 'put' | 'take' | 'clear', id: string, bytes?: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> {
  if (bytes && bytes.length > LIMITS.file) fail('LIMIT_EXCEEDED');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('keyroam-transfers', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite'); const store = tx.objectStore('files');
      let result: Uint8Array<ArrayBuffer> | null = null;
      if (action === 'clear') store.clear();
      else if (action === 'put') store.put({ bytes, createdAt: Date.now() }, id);
      else {
        const r = store.get(id); store.delete(id);
        r.onsuccess = () => { const v = r.result; if (v?.bytes instanceof Uint8Array && v.bytes.length <= LIMITS.file && Date.now() >= v.createdAt && Date.now() - v.createdAt < 300000) result = v.bytes; };
      }
      tx.oncomplete = () => resolve(result); tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
