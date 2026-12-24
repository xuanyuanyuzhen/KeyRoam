import { Vault, dispatch, type KdfKind } from '@keyroam/vault';
import { KdfRunner } from './kdf';
import { validLockMinutes, validateMasterPassword, VaultError, type ImportPreview } from '@keyroam/core';
import type { VaultApi } from '@keyroam/ui/api';
import { DesktopDirectory } from './directory';
import { DesktopStore } from './store';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export class DesktopClient implements VaultApi {
  private directory = new DesktopDirectory();
  private vault = new Vault(new DesktopStore(), undefined, this.directory.read);
  private runner = new KdfRunner();
  private event: (event: string) => void = () => {};
  private extraEvents = new Set<(event: string) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ticket: string | undefined;
  private operation = 0;
  private memoryTimer: ReturnType<typeof setTimeout> | undefined;
  private idleMemory() {
    clearTimeout(this.memoryTimer);
    this.memoryTimer = setTimeout(() => { void invoke('vault_activity', { active: false }); }, 1500);
  }
  constructor() {
    const saved = localStorage.getItem('lockMinutes');
    const minutes = Number(saved);
    if (saved === String(minutes) && validLockMinutes(minutes)) this.vault.configureLockMinutes(minutes);
    void invoke('vault_activity', { active: false });
    void listen<string>('desktop-mode', event => {
      const collapsed = event.payload === 'bookmark';
      document.documentElement.dataset.desktopMode = collapsed ? 'bookmark' : 'expanded';
      this.cancel(); this.emit(collapsed ? 'collapsed' : 'expanded');
    }).then(() => invoke<boolean>('desktop_ready')).then(collapsed => {
      if (collapsed) { document.documentElement.dataset.desktopMode = 'bookmark'; this.emit('collapsed'); }
    });
    void listen('desktop-lock', () => { this.cancel(); this.vault.lock(); this.emit('locked'); });
  }
  onEvent(handler: (event: string) => void) { this.event = handler; }
  subscribe(handler: (event: string) => void) { this.extraEvents.add(handler); return () => { this.extraEvents.delete(handler); }; }
  private emit(event: string) { this.event(event); for (const handler of [...this.extraEvents]) handler(event); }
  private schedule() {
    clearTimeout(this.timer);
    const expiry = this.vault.sessionExpiresAt();
    if (expiry !== null) {
      this.timer = setTimeout(() => { this.cancel(); this.vault.lock(); void invoke('vault_activity', { active: false }); this.emit('locked'); }, Math.max(0, expiry - Date.now()));
    }
  }
  async call<T = unknown>(method: string, args: Record<string, unknown> = {}): Promise<T> {
    try {
      if (method === 'desktop.settings') {
        const [closeToBookmark, autostart, dataDir] = await invoke<[boolean, boolean, string]>('desktop_settings', args);
        return { closeToBookmark, autostart, dataDir } as T;
      }
      if (!['status', 'lock'].includes(method)) { clearTimeout(this.memoryTimer); await invoke('vault_activity', { active: true }); }
      if (method === 'lock') this.cancel();
      const result = await dispatch(this.vault, { method, args }); this.schedule();
      if (method === 'lock') await invoke('vault_activity', { active: false });
      if (method === 'settings') localStorage.setItem('lockMinutes', String(args.minutes));
      if (method !== 'lock') this.idleMemory();
      return result as T;
    } catch (error) {
      if (error instanceof VaultError && ['LOCKED', 'EXPIRED'].includes(error.code)) this.emit('locked');
      throw error;
    }
  }
  cancel() { this.directory.cancel(); this.operation++; this.runner.cancel(); if (this.ticket) this.vault.cancelKdf(this.ticket); this.ticket = undefined; }
  async derive(kind: KdfKind, password: string, source?: Uint8Array<ArrayBuffer>): Promise<ImportPreview | null> {
    validateMasterPassword(password, kind === 'create' || kind === 'rekey');
    const operation = ++this.operation;
    let raw: Uint8Array | undefined;
    try {
      await invoke('vault_activity', { active: true });
      const ticket = await this.vault.beginKdf(kind, source); this.ticket = ticket.id;
      if (operation !== this.operation) { this.vault.cancelKdf(ticket.id); throw new VaultError('CANCELLED'); }
      raw = await this.runner.derive(password, ticket.salt); password = '';
      const result = await this.vault.finishKdf(ticket.id, raw); this.schedule(); return result;
    } finally { raw?.fill(0); this.cancel(); this.idleMemory(); }
  }
}
