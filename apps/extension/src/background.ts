import { Vault, dispatch, expiresAt, type Command, type SessionRecord } from '@keyroam/vault';
import { VaultError, fail, validLockMinutes } from '@keyroam/core';
import { IndexedDbStore } from './store';
import { transfer } from './transfer';
import { Sites } from './sites';
import { Capture } from './capture';

const trustedPages = new Set(['index.html', 'popup.html'].map(path => chrome.runtime.getURL(path)));
const trusted = (sender: chrome.runtime.MessageSender | undefined) => !!sender && sender.id === chrome.runtime.id && (sender.frameId === 0 || (sender.frameId === undefined && !sender.tab && sender.url === chrome.runtime.getURL('popup.html'))) && !!sender.url && trustedPages.has(sender.url) && (!sender.tab?.url || trustedPages.has(sender.tab.url));
const vault = new Vault(new IndexedDbStore());
const sites = new Sites(vault);
const capture = new Capture(vault, sites);
const ports = new Set<chrome.runtime.Port>();
let kdfOwner: chrome.runtime.Port | undefined;
let planOwner: chrome.runtime.Port | undefined;
let queue: Promise<unknown> = Promise.resolve();
const ready = (async () => {
  await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const preferences = await chrome.storage.local.get<{ lockMinutes?: number }>('lockMinutes');
  if (validLockMinutes(preferences.lockMinutes)) vault.configureLockMinutes(preferences.lockMinutes);
  const saved = await chrome.storage.session.get<{ vaultSession?: SessionRecord }>('vaultSession');
  if (saved.vaultSession) {
    try { await vault.restore(saved.vaultSession); } catch { vault.lock(); await chrome.storage.session.remove('vaultSession'); }
    finally { saved.vaultSession.key.fill(0); }
  }
  await capture.refreshScripts();
})();
const post = (port: chrome.runtime.Port, value: unknown) => { try { port.postMessage(value); } catch { /* Closed UI has no recipient. */ } };
const broadcast = (event: string, except?: chrome.runtime.Port) => { for (const port of ports) if (port !== except) post(port, { event }); };
const lock = () => { vault.lock(); sites.clear(); kdfOwner = undefined; planOwner = undefined; broadcast('locked'); void capture.clear().catch(() => {}); };
chrome.permissions.onRemoved.addListener(() => { void ready.then(async () => { await capture.candidates(); await capture.refreshScripts(); }).catch(() => {}); });
async function persist() {
  let record: SessionRecord | null;
  try { record = vault.sessionRecord(); } catch { lock(); record = null; }
  if (record) {
    try {
      await chrome.storage.session.set({ vaultSession: record });
      const expiry = expiresAt(record.deadline);
      if (expiry === null) await chrome.alarms.clear('vault-expiry');
      else await chrome.alarms.create('vault-expiry', { when: expiry });
    } finally { record.key.fill(0); }
  } else { await chrome.storage.session.remove('vaultSession'); await chrome.alarms.clear('vault-expiry'); }
}
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'capture-expiry') { queue = queue.then(async () => { await ready; await capture.candidates(); broadcast('candidate'); }).catch(() => {}); return; }
  if (alarm.name !== 'vault-expiry') return;
  queue = queue.then(async () => { await ready; if ((await vault.status()).state !== 'UNLOCKED') lock(); await persist(); }).catch(lock);
});
chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
  if (message && typeof message === 'object' && 'type' in message && (message.type === 'capture.status' || message.type === 'capture.propose')) {
    queue = queue.then(async () => {
      await ready;
      try {
        if (message.type === 'capture.status') respond(await capture.status(sender));
        else {
          const candidate = message as Record<string, unknown>;
          if (!['generation', 'username', 'password', 'eventId'].every(key => typeof candidate[key] === 'string')) fail('INVALID_FORMAT');
          respond(await capture.propose(sender, { generation: candidate.generation as string, username: candidate.username as string, password: candidate.password as string, eventId: candidate.eventId as string })); broadcast('candidate');
        }
      } catch { respond({ accepted: false, enabled: false }); }
    }).catch(() => respond({ enabled: false, accepted: false }));
    return true;
  }
  if (!trusted(sender)) return;
  if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'runtime.status') {
    void ready.then(() => respond({ platform: 'extension', version: chrome.runtime.getManifest().version }), () => respond({ error: 'SESSION_UNAVAILABLE' })); return true;
  }
});
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'vault' || !trusted(port.sender)) { port.disconnect(); return; }
  ports.add(port);
  port.onDisconnect.addListener(() => {
    ports.delete(port);
    if (kdfOwner === port) { vault.cancelKdf(); kdfOwner = undefined; }
    if (planOwner === port) { vault.cancelImport(); planOwner = undefined; }
  });
  port.onMessage.addListener((request: Command & { requestId?: string }) => {
    if (!request || typeof request !== 'object' || typeof request.requestId !== 'string' || request.requestId.length > 80 || typeof request.method !== 'string') return;
    if (request.method === 'lock') lock();
    if (request.method === 'cancelKdf' && kdfOwner === port) { vault.cancelKdf(); kdfOwner = undefined; }
    // Manual capture asks the content document to propose via the normal queue; do not hold that queue while awaiting it.
    if (request.method === 'record.manual') {
      void ready.then(() => capture.manual()).then(value => post(port, { requestId: request.requestId, ok: true, value }), () => post(port, { requestId: request.requestId, ok: false, error: { code: 'UNSUPPORTED_PAGE' } })); return;
    }
    queue = queue.then(async () => {
      await ready;
      if (!ports.has(port)) return;
      let value: unknown;
      const args = request.args ?? {};
      try {
        if (request.method === 'record.status') value = { enabled: await capture.allowed(String(args.origin)), candidates: await capture.list() };
        else if (request.method === 'record.enable') value = await capture.set(String(args.origin), true);
        else if (request.method === 'record.disable') value = await capture.set(String(args.origin), false);
        else if (request.method === 'record.list') value = await capture.list();
        else if (request.method === 'record.get') value = await capture.get(String(args.id));
        else if (request.method === 'record.cancel') value = await capture.cancel(String(args.id));
        else if (request.method === 'record.confirm') value = await capture.confirm(String(args.id), args.entryId === null ? null : String(args.entryId), String(args.title), String(args.revision));
        else if (request.method === 'openManagement') value = await chrome.runtime.openOptionsPage();
        else if (request.method === 'site.context') value = await sites.context();
        else if (request.method === 'site.inspect') value = await sites.inspect(String(args.id));
        else if (request.method === 'site.fill') value = await sites.fill(String(args.token), String(args.groupId), String(args.id));
        else if (request.method === 'site.bind') value = await sites.bind(String(args.id), String(args.revision), args.override === null ? null : String(args.override), String(args.origin));
        else if (request.method === 'begin') {
          if (kdfOwner) fail('BUSY');
          if (args.kind === 'import') {
            if (port.sender?.url !== chrome.runtime.getURL('index.html')) fail('PERMISSION_DENIED');
            if (planOwner && planOwner !== port) fail('BUSY');
            if (typeof args.transferId !== 'string') fail('INVALID_FORMAT');
            const source = await transfer('take', args.transferId);
            if (!source) fail('INVALID_FORMAT'); args.source = source;
          }
          value = await dispatch(vault, { method: 'begin', args });
          if (!ports.has(port)) { vault.cancelKdf(); return; }
          kdfOwner = port;
          const ticket = value as { salt: Uint8Array }; value = { ...ticket, salt: Array.from(ticket.salt) };
        } else if (request.method === 'finish') {
          if (kdfOwner !== port) fail('PERMISSION_DENIED');
          try { value = await dispatch(vault, request); if (value) planOwner = port; }
          finally { kdfOwner = undefined; if (Array.isArray(args.key)) args.key.fill(0); }
        } else if (['commitImport', 'cancelImport', 'importDetails'].includes(request.method)) {
          if (planOwner !== port) fail('STALE_PLAN');
          value = await dispatch(vault, request); if (request.method !== 'importDetails') planOwner = undefined;
        } else if (request.method === 'export') {
          const bytes = await vault.export(); const id = crypto.randomUUID();
          await transfer('put', id, bytes); value = { transferId: id };
        } else {
          if (request.method === 'cancelKdf' && kdfOwner && kdfOwner !== port) fail('PERMISSION_DENIED');
          value = await dispatch(vault, request);
        }
        const sensitive = ['list', 'get', 'save', 'delete', 'commitImport', 'importDetails', 'export', 'finish', 'record.get', 'record.confirm'].includes(request.method);
        const generation = sensitive ? vault.requireSession() : vault.identity();
        await persist();
        if (sensitive) vault.requireSession(generation);
        const status = await vault.status();
        if (request.method === 'settings') await chrome.storage.local.set({ lockMinutes: status.lockMinutes });
        if (status.generation !== generation && request.method !== 'status' && request.method !== 'lock') fail('LOCKED');
        post(port, { requestId: request.requestId, ok: true, value });
        if (['save', 'delete', 'commitImport', 'finish', 'record.confirm', 'site.bind'].includes(request.method)) broadcast('changed', port);
        if (request.method === 'finish' || request.method === 'settings') void capture.notify();
      } catch (error) {
        const code = error instanceof VaultError ? error.code : 'IO_FAILED';
        if (['LOCKED', 'EXPIRED', 'CANCELLED'].includes(code)) broadcast('locked');
        await persist().catch(lock);
        post(port, { requestId: request.requestId, ok: false, error: { code } });
      }
    }).catch(() => { lock(); post(port, { requestId: request.requestId, ok: false, error: { code: 'IO_FAILED' } }); });
  });
});
