import { invoke } from '@tauri-apps/api/core';
import { VaultError, validText, type ErrorCode } from '@keyroam/core';

export function validateMasterPassword(password: string, isNew: boolean) {
  validText(password, 1024); if (isNew && [...password].length < 12) throw new VaultError('INVALID_FORMAT');
}
export class KdfRunner {
  private active: { reject: (error: Error) => void; cancelled: boolean; cancellation: Promise<unknown> } | undefined;
  cancel() {
    if (!this.active || this.active.cancelled) return;
    const active = this.active; active.cancelled = true;
    active.cancellation = invoke('cancel_derivation').catch(() => {});
    active.reject(new VaultError('CANCELLED'));
  }
  derive(password: string, salt: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    validateMasterPassword(password, false);
    if (this.active) throw new VaultError('BUSY');
    if (salt.length !== 16) throw new VaultError('INVALID_FORMAT');
    const encoded = new TextEncoder().encode(password), input = new Uint8Array(16 + encoded.length); input.set(salt); input.set(encoded, 16); encoded.fill(0);
    return new Promise((resolve, reject) => {
      const operation = { reject, cancelled: false, cancellation: Promise.resolve<unknown>(undefined) }; this.active = operation;
      void invoke<ArrayBuffer>('derive_key', input).then(buffer => {
        const key = new Uint8Array(buffer);
        if (operation.cancelled) { key.fill(0); return; }
        this.active = undefined; resolve(key);
      }, error => {
        if (operation.cancelled) return;
        this.active = undefined; reject(new VaultError(['CANCELLED', 'BUSY', 'INVALID_FORMAT'].includes(error) ? error as ErrorCode : 'IO_FAILED'));
      }).finally(async () => {
        input.fill(0);
        await operation.cancellation;
        if (this.active === operation) this.active = undefined;
      });
    });
  }
}
