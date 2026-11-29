import { KdfRunner, validateMasterPassword } from '@keyroam/crypto/kdf';
import { VaultError, type ErrorCode, type ImportPreview } from '@keyroam/core';
import type { VaultApi } from '@keyroam/ui/api';
import { transfer } from './transfer';

export class ExtensionClient implements VaultApi {
  private port: chrome.runtime.Port | undefined;
  private calls = new Map<string, { resolve: (value: unknown) => void; reject: (e: Error) => void }>();
  private event: (event: string) => void = () => {};
  private runner = new KdfRunner();
  private ticket: string | undefined;
  private operation = 0;
  onEvent(handler: (event: string) => void) { this.event = handler; }
  private connect() {
    if (this.port) return this.port;
    const port = chrome.runtime.connect({ name: 'vault' }); this.port = port;
    port.onMessage.addListener(message => {
      if (message.event) { if (message.event === 'locked') this.runner.cancel(); this.event(message.event); return; }
      const call = this.calls.get(message.requestId); if (!call) return;
      this.calls.delete(message.requestId);
      if (message.ok) call.resolve(message.value); else call.reject(new VaultError(message.error.code as ErrorCode));
    });
    port.onDisconnect.addListener(() => {
      if (this.port !== port) return;
      this.port = undefined; this.runner.cancel(); this.ticket = undefined;
      for (const call of this.calls.values()) call.reject(new VaultError('CANCELLED'));
      this.calls.clear(); this.event('disconnected');
    });
    return port;
  }
  async call<T = unknown>(method: string, args: Record<string, unknown> = {}): Promise<T> {
    if (method === 'record.enable') {
      const origin = new URL(String(args.origin));
      if (origin.protocol !== 'https:' || !await chrome.permissions.request({ origins: [`https://${origin.hostname}/*`] })) throw new VaultError('PERMISSION_DENIED');
    }
    const value = await new Promise<unknown>((resolve, reject) => {
      const requestId = crypto.randomUUID(); const port = this.connect();
      this.calls.set(requestId, { resolve, reject });
      try { port.postMessage({ requestId, method, args }); } catch { this.calls.delete(requestId); reject(new VaultError('IO_FAILED')); }
    });
    if (method === 'export') {
      const bytes = await transfer('take', (value as { transferId: string }).transferId);
      if (!bytes) throw new VaultError('IO_FAILED');
      return bytes as T;
    }
    return value as T;
  }
  cancel() {
    this.operation++;
    this.runner.cancel();
    if (this.ticket) void this.call('cancelKdf', { id: this.ticket }).catch(() => {});
    this.ticket = undefined;
  }
  async derive(kind: 'create' | 'unlock' | 'rekey' | 'import' | 'recover', password: string, source?: Uint8Array<ArrayBuffer>): Promise<ImportPreview | null> {
    validateMasterPassword(password, kind === 'create' || kind === 'rekey');
    if (this.ticket) throw new VaultError('BUSY');
    const operation = ++this.operation;
    const transferId = crypto.randomUUID();
    if (source) await transfer('put', transferId, source);
    let key: Uint8Array | undefined;
    try {
      const ticket = await this.call<{ id: string; salt: number[] }>('begin', { kind, ...(source ? { transferId } : {}) });
      if (operation !== this.operation) { await this.call('cancelKdf', { id: ticket.id }); throw new VaultError('CANCELLED'); }
      this.ticket = ticket.id;
      key = await this.runner.derive(password, new Uint8Array(ticket.salt)); password = '';
      return await this.call<ImportPreview | null>('finish', { id: ticket.id, key: Array.from(key) });
    } finally {
      key?.fill(0); this.cancel();
      if (source) await transfer('take', transferId);
    }
  }
}
