import { fail, validText, VaultError } from '@keyroam/core';

export function validateMasterPassword(password: string, isNew = false) {
  validText(password, 1024);
  if (isNew && [...password].length < 12) fail('INVALID_FORMAT');
}

export class KdfRunner {
  private active: { worker: Worker; reject: (error: Error) => void } | undefined;
  cancel() {
    const active = this.active;
    if (!active) return;
    this.active = undefined;
    active.worker.terminate(); active.reject(new VaultError('CANCELLED'));
  }
  derive(password: string, salt: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    validateMasterPassword(password);
    if (salt.length !== 16) fail('INVALID_FORMAT');
    if (this.active) fail('BUSY');
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./kdf.worker.ts', import.meta.url), { type: 'module' });
      this.active = { worker, reject };
      worker.onmessage = ({ data }: MessageEvent<{ key?: Uint8Array<ArrayBuffer> }>) => {
        if (this.active?.worker !== worker) { data.key?.fill(0); return; }
        worker.terminate(); this.active = undefined;
        if (!(data.key instanceof Uint8Array) || data.key.length !== 32) { reject(new VaultError('IO_FAILED')); return; }
        resolve(data.key);
      };
      worker.onerror = () => { if (this.active?.worker === worker) { worker.terminate(); this.active = undefined; reject(new VaultError('IO_FAILED')); } };
      const bytes = new TextEncoder().encode(password);
      worker.postMessage({ password: bytes, salt: new Uint8Array(salt) }, [bytes.buffer]);
    });
  }
}
