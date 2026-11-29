import { LIMITS, VaultError, type EncryptedStore, type Snapshot } from '@keyroam/core';

function valid(value: unknown): value is Snapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as Snapshot;
  return typeof snapshot.revision === 'string' && snapshot.revision.length > 0 && snapshot.bytes instanceof Uint8Array && snapshot.bytes.byteLength >= 80 && snapshot.bytes.byteLength <= LIMITS.file;
}

export class IndexedDbStore implements EncryptedStore {
  private recoveryState: { token: string; current: Snapshot | undefined } | undefined;
  private database: Promise<IDBDatabase>;
  constructor(name = 'keyroam-v1') {
    this.database = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('snapshots');
      request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
      request.onerror = () => reject(new VaultError('IO_FAILED'));
      request.onblocked = () => reject(new VaultError('IO_FAILED'));
    });
  }
  private async get(key: string): Promise<Snapshot | null> {
    const db = await this.database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('snapshots', 'readonly');
      const request = tx.objectStore('snapshots').get(key);
      const backup = key === 'current' ? tx.objectStore('snapshots').get('backup') : undefined;
      tx.oncomplete = () => {
        const value = request.result as Snapshot | undefined;
        if ((value !== undefined && !valid(value)) || (key === 'current' && value === undefined && backup?.result !== undefined)) { reject(new VaultError('CORRUPT_STORE')); return; }
        resolve(value ?? null);
      };
      tx.onabort = () => reject(new VaultError('IO_FAILED'));
    });
  }
  read() { return this.get('current'); }
  backup() { return this.get('backup'); }
  async recoveryToken(): Promise<string> {
    const db = await this.database;
    const current = await new Promise<Snapshot | undefined>((resolve, reject) => {
      const tx = db.transaction('snapshots', 'readonly'), request = tx.objectStore('snapshots').get('current');
      tx.oncomplete = () => resolve(request.result); tx.onabort = () => reject(new VaultError('IO_FAILED'));
    });
    if (current && (!(current.bytes instanceof Uint8Array) || current.bytes.length > LIMITS.file || typeof current.revision !== 'string')) throw new VaultError('CORRUPT_STORE');
    const token = crypto.randomUUID(); this.recoveryState = { token, current }; return token;
  }
  async recover(currentToken: string, backupRevision: string) {
    const state = this.recoveryState;
    if (!state || state.token !== currentToken) throw new VaultError('STALE_REVISION');
    const db = await this.database;
    return new Promise<{ revision: string }>((resolve, reject) => {
      const tx = db.transaction('snapshots', 'readwrite', { durability: 'strict' }), table = tx.objectStore('snapshots');
      const current = table.get('current'), backup = table.get('backup');
      const revision = crypto.randomUUID(); let error = new VaultError('IO_FAILED');
      backup.onsuccess = () => {
        const a = current.result as Snapshot | undefined, b = state.current;
        const equal = a === undefined ? b === undefined : b !== undefined && a.revision === b.revision && a.bytes instanceof Uint8Array && a.bytes.length === b.bytes.length && a.bytes.every((v, i) => v === b.bytes[i]);
        if (!equal || !valid(backup.result) || backup.result.revision !== backupRevision) { error = new VaultError('STALE_REVISION'); tx.abort(); return; }
        if (a) table.put(a, 'recovery-displaced');
        table.put({ revision, bytes: backup.result.bytes }, 'current');
      };
      tx.oncomplete = () => { this.recoveryState = undefined; resolve({ revision }); };
      tx.onabort = () => reject(error);
    });
  }
  async commit(expectedRevision: string | null, input: Uint8Array<ArrayBuffer>): Promise<{ revision: string }> {
    if (input.byteLength < 80 || input.byteLength > LIMITS.file) throw new VaultError('LIMIT_EXCEEDED');
    const bytes = new Uint8Array(input);
    const db = await this.database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('snapshots', 'readwrite', { durability: 'strict' });
      const store = tx.objectStore('snapshots');
      const request = store.get('current');
      const backup = store.get('backup');
      const revision = crypto.randomUUID();
      let error: VaultError | undefined;
      backup.onsuccess = () => {
        const current = request.result as Snapshot | undefined;
        if ((current !== undefined && !valid(current)) || (current === undefined && backup.result !== undefined)) { error = new VaultError('CORRUPT_STORE'); tx.abort(); return; }
        if ((current?.revision ?? null) !== expectedRevision) { error = new VaultError('STALE_REVISION'); tx.abort(); return; }
        if (current) store.put(current, 'backup');
        store.put({ revision, bytes }, 'current');
      };
      tx.oncomplete = () => resolve({ revision });
      tx.onabort = () => reject(error ?? new VaultError(tx.error?.name === 'QuotaExceededError' ? 'QUOTA_EXCEEDED' : 'IO_FAILED'));
    });
  }
  async close() { (await this.database).close(); }
}
