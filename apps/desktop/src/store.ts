import { invoke } from '@tauri-apps/api/core';
import { VaultError, type ErrorCode, type EncryptedStore, type Snapshot } from '@keyroam/core';
const digest = async (bytes: Uint8Array<ArrayBuffer>) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
const storeCodes = new Set(['IO_FAILED', 'CORRUPT_STORE', 'LIMIT_EXCEEDED', 'BUSY', 'STALE_REVISION', 'PERMISSION_DENIED', 'INVALID_FORMAT']);
const error = (reason: unknown): never => { throw new VaultError(typeof reason === 'string' && storeCodes.has(reason) ? reason as ErrorCode : 'IO_FAILED'); };
export class DesktopStore implements EncryptedStore {
  private async get(backup: boolean): Promise<Snapshot | null> {
    try {
      const bytes = new Uint8Array(await invoke<ArrayBuffer>('store_read', { backup }));
      return bytes.length ? { bytes, revision: await digest(bytes) } : null;
    } catch (e) { return error(e); }
  }
  read() { return this.get(false); }
  backup() { return this.get(true); }
  async recoveryToken(): Promise<string> { try { return await invoke<string>('store_recovery_token'); } catch (e) { return error(e); } }
  async recover(currentToken: string, backupRevision: string) {
    try { return { revision: await invoke<string>('store_recover', { currentToken, backupRevision }) }; } catch (e) { return error(e); }
  }
  async commit(expectedRevision: string | null, bytes: Uint8Array<ArrayBuffer>): Promise<{ revision: string }> {
    try { return { revision: await invoke<string>('store_commit', bytes, { headers: { 'x-keyroam-revision': expectedRevision ?? 'none' } }) }; }
    catch (e) { return error(e); }
  }
}
