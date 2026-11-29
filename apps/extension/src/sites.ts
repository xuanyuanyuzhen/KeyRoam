import { fail, normalizeOrigin, type Entry } from '@keyroam/core';
import type { Vault } from '@keyroam/vault';
type Inspection = { token: string; origin: string; groups: Array<{ id: string; label: string; username: boolean; password: boolean }> };
export class Sites {
  private tokens = new Map<string, { tabId: number; documentId: string; origin: string; generation: string; when: number; wall: number; contentToken: string; entryId: string }>();
  constructor(private vault: Vault) {}
  clear() { this.tokens.clear(); }
  async context() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id || !tab.url) fail('UNSUPPORTED_PAGE');
    let origin: string; try { origin = normalizeOrigin(tab.url); } catch { return fail('UNSUPPORTED_PAGE'); }
    return { tabId: tab.id, origin };
  }
  async inspect(entryId: string) {
    const generation = this.vault.requireSession(), context = await this.context();
    const entry = await this.vault.get(entryId);
    if (!entry.sites.some(s => s.origin === context.origin)) fail('SITE_NOT_BOUND');
    this.vault.requireSession(generation);
    let result: chrome.scripting.InjectionResult<unknown>[];
    try { result = await chrome.scripting.executeScript({ target: { tabId: context.tabId, frameIds: [0] }, files: ['content.js'], world: 'ISOLATED' }); }
    catch { return fail('PERMISSION_DENIED'); }
    const documentId = result.find(r => r.frameId === 0)?.documentId; if (!documentId) fail('UNSUPPORTED_PAGE');
    let inspection: Inspection;
    try { inspection = await chrome.tabs.sendMessage(context.tabId, { type: 'fill.inspect' }, { documentId }); }
    catch { return fail('DOCUMENT_CHANGED'); }
    this.vault.requireSession(generation);
    if (inspection.origin !== context.origin || !inspection.groups.length) fail('UNSUPPORTED_PAGE');
    this.clear(); const token = crypto.randomUUID();
    this.tokens.set(token, { ...context, documentId, generation, contentToken: inspection.token, when: performance.now(), wall: Date.now(), entryId });
    return { token, origin: context.origin, groups: inspection.groups };
  }
  async fill(token: string, groupId: string, entryId: string) {
    const saved = this.tokens.get(token); this.tokens.delete(token);
    if (!saved || saved.entryId !== entryId || performance.now() - saved.when > 30000 || Date.now() < saved.wall || Date.now() - saved.wall > 30000) fail('DOCUMENT_CHANGED');
    this.vault.requireSession(saved.generation);
    const context = await this.context(); if (context.tabId !== saved.tabId || context.origin !== saved.origin) fail('DOCUMENT_CHANGED');
    const entry = await this.vault.get(entryId); const site = entry.sites.find(s => s.origin === saved.origin); if (!site) fail('SITE_NOT_BOUND');
    this.vault.requireSession(saved.generation);
    let response: { ok: boolean; code?: string };
    try { response = await chrome.tabs.sendMessage(saved.tabId, { type: 'fill.commit', token: saved.contentToken, groupId, origin: saved.origin, username: site.usernameOverride ?? entry.username, password: entry.password }, { documentId: saved.documentId }); }
    catch { return fail('DOCUMENT_CHANGED'); }
    if (!response?.ok) fail('DOCUMENT_CHANGED');
    this.vault.touch(); return { filled: true };
  }
  async bind(id: string, expected: string, override: string | null, confirmedOrigin: string) {
    const context = await this.context(); if (context.origin !== confirmedOrigin) fail('DOCUMENT_CHANGED'); const entry: Entry = await this.vault.get(id);
    const sites = entry.sites.filter(s => s.origin !== context.origin); sites.push({ origin: context.origin, usernameOverride: override });
    return this.vault.save({ id, title: entry.title, username: entry.username, password: entry.password, notes: entry.notes, sites }, expected);
  }
}
