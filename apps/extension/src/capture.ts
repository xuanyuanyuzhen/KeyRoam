import { fail, validText, normalizeOrigin, type Entry } from '@keyroam/core';
import type { Vault } from '@keyroam/vault';
import type { Sites } from './sites';
type Candidate = { id: string; origin: string; documentId: string; eventId: string; created: number; monotonic: number; generation: string; cipher: number[]; nonce: number[] };
type Captured = { username: string; password: string };
const pattern = (origin: string) => `https://${new URL(origin).hostname}/*`;

export class Capture {
  constructor(private vault: Vault, private sites: Sites) {}
  async enabled() { const value = await chrome.storage.local.get<{ recordOrigins?: string[] }>('recordOrigins'); return value.recordOrigins ?? []; }
  async allowed(origin: string) { return (await this.enabled()).includes(origin) && await chrome.permissions.contains({ origins: [pattern(origin)] }); }
  async refreshScripts() {
    const origins = await this.enabled(), effective: string[] = [];
    for (const origin of origins) if (await chrome.permissions.contains({ origins: [pattern(origin)] })) effective.push(origin);
    const matches = [...new Set(effective.map(pattern))];
    await chrome.scripting.unregisterContentScripts({ ids: ['keyroam-capture'] }).catch(() => {});
    if (matches.length) await chrome.scripting.registerContentScripts([{ id: 'keyroam-capture', js: ['content.js'], matches, allFrames: false, runAt: 'document_idle', persistAcrossSessions: true }]);
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) if (tab.id) {
      let origin: string; try { origin = normalizeOrigin(tab.url ?? ''); } catch { continue; }
      if (effective.includes(origin)) await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: ['content.js'] }).catch(() => {});
      await chrome.tabs.sendMessage(tab.id, { type: 'capture.refresh' }, { frameId: 0 }).catch(() => {});
    }
  }
  async set(origin: string, enabled: boolean) {
    origin = normalizeOrigin(origin); const context = await this.sites.context(); if (context.origin !== origin) fail('DOCUMENT_CHANGED');
    this.vault.requireSession(); const origins = await this.enabled();
    if (enabled && !await chrome.permissions.contains({ origins: [pattern(origin)] })) fail('PERMISSION_DENIED');
    const next = origins.filter(o => o !== origin); if (enabled) next.push(origin);
    await chrome.storage.local.set({ recordOrigins: next });
    if (!enabled) {
      const pending = await this.candidates(); await chrome.storage.session.set({ candidates: pending.filter(c => c.origin !== origin) });
      if (!next.some(o => pattern(o) === pattern(origin))) await chrome.permissions.remove({ origins: [pattern(origin)] }).catch(() => false);
    }
    await this.refreshScripts(); return { enabled };
  }
  async clear() { await chrome.storage.session.remove('candidates'); await chrome.action.setBadgeText({ text: '' }); await this.notify(); }
  async notify() { for (const tab of await chrome.tabs.query({})) if (tab.id) await chrome.tabs.sendMessage(tab.id, { type: 'capture.refresh' }, { frameId: 0 }).catch(() => {}); }
  private async sender(sender: chrome.runtime.MessageSender) {
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab?.id || !sender.documentId || !sender.url) fail('PERMISSION_DENIED');
    const origin = normalizeOrigin(sender.url);
    if (sender.origin && sender.origin !== origin) fail('PERMISSION_DENIED');
    if (!await this.allowed(origin)) fail('PERMISSION_DENIED');
    return { origin, documentId: sender.documentId };
  }
  async status(sender: chrome.runtime.MessageSender) {
    try { await this.sender(sender); const generation = this.vault.requireSession(); return { enabled: true, generation, expiresAt: this.vault.sessionExpiresAt() }; }
    catch { return { enabled: false }; }
  }
  async candidates() {
    const saved = await chrome.storage.session.get<{ candidates?: Candidate[] }>('candidates');
    let generation: string; try { generation = this.vault.requireSession(); } catch { return []; }
    const now = Date.now(), mono = performance.timeOrigin + performance.now();
    const result = [];
    for (const c of saved.candidates ?? []) if (c.generation === generation && now >= c.created && now - c.created < 120000 && mono >= c.monotonic && mono - c.monotonic < 120000 && Math.abs((now - c.created) - (mono - c.monotonic)) <= 2000 && await this.allowed(c.origin)) result.push(c);
    await chrome.storage.session.set({ candidates: result }); await chrome.action.setBadgeText({ text: result.length ? String(result.length) : '' });
    if (result.length) await chrome.alarms.create('capture-expiry', { when: Math.min(...result.map(c => c.created)) + 120000 });
    return result;
  }
  async propose(sender: chrome.runtime.MessageSender, message: { generation: string; username: string; password: string; eventId: string }) {
    const source = await this.sender(sender), generation = this.vault.requireSession(message.generation);
    const value = { username: validText(message.username, 4096), password: validText(message.password, 4096) };
    validText(message.eventId, 80); const pending = await this.candidates();
    if (pending.some(c => c.documentId === source.documentId && c.eventId === message.eventId)) return { accepted: false };
    const previous = pending.find(c => c.documentId === source.documentId);
    if (previous) { const old = await this.vault.openCandidate(previous.id, previous.origin, previous) as Captured; if (old.username === value.username && old.password === value.password) return { accepted: true }; }
    const next = pending.filter(c => c.documentId !== source.documentId); if (next.length >= 5) return { accepted: false };
    const id = crypto.randomUUID(), sealed = await this.vault.sealCandidate(id, source.origin, value);
    this.vault.requireSession(generation);
    next.push({ ...sealed, ...source, id, eventId: message.eventId, created: Date.now(), monotonic: performance.timeOrigin + performance.now() });
    await chrome.storage.session.set({ candidates: next });
    await chrome.alarms.create('capture-expiry', { when: Math.min(...next.map(c => c.created)) + 120000 });
    if (this.vault.identity() !== generation) { await this.clear(); return { accepted: false }; }
    await chrome.action.setBadgeText({ text: String(next.length) }); return { accepted: true };
  }
  async list() { return (await this.candidates()).map(c => ({ id: c.id, origin: c.origin })); }
  async get(id: string) {
    const candidate = (await this.candidates()).find(c => c.id === id); if (!candidate) fail('STALE_PLAN');
    const fields = await this.vault.openCandidate(id, candidate.origin, candidate) as Captured;
    return { ...fields, origin: candidate.origin };
  }
  async cancel(id: string) { const candidates = (await this.candidates()).filter(c => c.id !== id); await chrome.storage.session.set({ candidates }); await chrome.action.setBadgeText({ text: candidates.length ? String(candidates.length) : '' }); }
  async confirm(id: string, entryId: string | null, title: string, revision: string) {
    const candidate = await this.get(id); let entry: Entry | undefined;
    if (entryId) entry = await this.vault.get(entryId);
    const sites = entry?.sites.filter(s => s.origin !== candidate.origin) ?? [];
    sites.push({ origin: candidate.origin, usernameOverride: entry && entry.username !== candidate.username ? candidate.username : null });
    const result = await this.vault.save({ ...(entry ? { id: entry.id } : {}), title: entry?.title ?? title, username: entry?.username ?? candidate.username, password: candidate.password, notes: entry?.notes ?? '', sites }, revision);
    await this.cancel(id); return result;
  }
  async manual() {
    const context = await this.sites.context(); if (!await this.allowed(context.origin)) fail('PERMISSION_DENIED'); this.vault.requireSession();
    try { return await chrome.tabs.sendMessage(context.tabId, { type: 'capture.manual' }, { frameId: 0 }); } catch { return fail('UNSUPPORTED_PAGE'); }
  }
}
