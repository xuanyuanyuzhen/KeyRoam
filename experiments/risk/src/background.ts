// Isolated protocol probe. Never shipped in the product extension.
import { sampleClock, expired, type Deadline } from './clock';
let queue = Promise.resolve();
const ready = chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
const trusted = (sender: chrome.runtime.MessageSender) => sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL('index.html') && sender.frameId === 0;
let lease: { token: string; port: chrome.runtime.Port } | undefined;
const bootId = crypto.randomUUID();

chrome.runtime.onConnect.addListener(port => {
  if (!port.sender || !trusted(port.sender) || port.name !== 'kdf') { port.disconnect(); return; }
  port.onMessage.addListener((message: { type: string; token?: string }) => {
    queue = queue.then(async () => {
      await ready;
      if (message.type === 'acquire') {
        if (lease) { port.postMessage({ error: 'BUSY' }); return; }
        lease = { token: crypto.randomUUID(), port };
        port.postMessage({ token: lease.token });
      } else if (message.type === 'release' && lease && lease.token === message.token && lease.port === port) {
        lease = undefined;
      }
    }).catch(() => { if (lease?.port === port) lease = undefined; });
  });
  port.onDisconnect.addListener(() => { if (lease?.port === port) lease = undefined; });
});
chrome.runtime.onMessage.addListener((message: { type?: string }, sender, respond) => {
  if (!trusted(sender)) { respond({ error: 'UNTRUSTED' }); return; }
  queue = queue.then(async () => {
    await ready;
    if (message.type === 'seed') {
      const now = sampleClock();
      await chrome.storage.session.set({ probe: { fakeKey: Array(32).fill(7), expires: Date.now() + 60_000, deadline: { start: now, last: now, duration: 60_000 } } });
      respond({ ok: true, bootId });
    } else if (message.type === 'status') {
      const { probe } = await chrome.storage.session.get<{ probe?: { expires: number; deadline?: Deadline } }>('probe');
      const now = sampleClock();
      const valid = !!probe?.deadline && probe.expires > now.wall && !expired(probe.deadline, now);
      if (probe && !valid) await chrome.storage.session.remove('probe');
      else if (probe?.deadline) { probe.deadline.last = now; await chrome.storage.session.set({ probe }); }
      respond({ unlocked: valid, bootId });
    } else if (message.type === 'lock') {
      await chrome.storage.session.remove('probe');
      respond({ ok: true });
    } else respond({ error: 'INVALID_COMMAND' });
  }).catch(() => respond({ error: 'SESSION_FAILED' }));
  return true;
});
export {};
