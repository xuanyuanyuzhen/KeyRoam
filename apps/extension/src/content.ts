// Runs only in the extension's isolated world. No page bridge or external management endpoint.
(() => {
  const scope = globalThis as typeof globalThis & { keyRoamContentLoaded?: boolean };
  if (scope.keyRoamContentLoaded) return; scope.keyRoamContentLoaded = true;
  type Group = { id: string; username?: HTMLInputElement; password?: HTMLInputElement; form: HTMLFormElement | null };
  let inspection: { token: string; time: number; href: string; groups: Group[] } | undefined;
  let captureAuth: { generation: string; expiresAt: number | null; wall: number; monotonic: number } | undefined;
  const refreshCapture = async () => {
    captureAuth = undefined;
    try { const status = await chrome.runtime.sendMessage({ type: 'capture.status' }); if (status?.enabled) captureAuth = { generation: status.generation, expiresAt: status.expiresAt, wall: Date.now(), monotonic: performance.now() }; } catch { /* Extension reload or permission removal revokes this document. */ }
  };
  const visible = (e: HTMLInputElement) => { const r = e.getBoundingClientRect(); return e.isConnected && !e.disabled && !e.readOnly && e.type !== 'hidden' && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
  const groups = (): Group[] => {
    const inputs = [...document.querySelectorAll('input')].filter(visible);
    const forms = new Set(inputs.map(input => input.form)); const result: Group[] = [];
    for (const form of forms) {
      const fields = inputs.filter(input => input.form === form);
      const passwords = fields.filter(input => input.type === 'password' && input.autocomplete !== 'new-password');
      const usernames = fields.filter(input => ['text', 'email', 'tel'].includes(input.type) && (/^(username|email)$/.test(input.autocomplete) || /user|login|email|account/i.test(`${input.name} ${input.id}`)));
      if (passwords.length > 1 || usernames.length > 1 || (!passwords.length && !usernames.length)) continue;
      result.push({ id: crypto.randomUUID(), ...(usernames[0] ? { username: usernames[0] } : {}), ...(passwords[0] ? { password: passwords[0] } : {}), form });
    }
    return result;
  };
  const set = (input: HTMLInputElement, value: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); };
  const propose = async (form?: HTMLFormElement) => {
    const auth = captureAuth;
    if (!auth || (auth.expiresAt !== null && !(Date.now() < auth.expiresAt)) || Date.now() < auth.wall || Math.abs((Date.now() - auth.wall) - (performance.now() - auth.monotonic)) > 2000) return { accepted: false };
    const found = groups().filter(g => (!form || g.form === form) && g.username && g.password);
    if (found.length !== 1) return { accepted: false };
    const group = found[0]!;
    const username = group.username!.value, password = group.password!.value;
    if (!username || !password || username.length > 4096 || password.length > 4096) return { accepted: false };
    try { return await chrome.runtime.sendMessage({ type: 'capture.propose', generation: auth.generation, username, password, eventId: crypto.randomUUID() }); }
    catch { return { accepted: false }; }
  };
  document.addEventListener('submit', event => { if (event.target instanceof HTMLFormElement) void propose(event.target); }, true);
  window.addEventListener('pagehide', () => { inspection = undefined; captureAuth = undefined; });
  void refreshCapture();
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !message || typeof message !== 'object' || location.protocol !== 'https:') return;
    if (message.type === 'capture.refresh') { void refreshCapture(); respond({ ok: true }); }
    else if (message.type === 'capture.manual') { void refreshCapture().then(() => propose()).then(respond); return true; }
    else if (message.type === 'fill.inspect') {
      const found = groups(); inspection = { token: crypto.randomUUID(), time: performance.now(), href: location.href, groups: found };
      respond({ token: inspection.token, origin: location.origin, groups: found.map((g, i) => ({ id: g.id, label: `${i + 1}. ${g.username ? '登录名' : ''}${g.username && g.password ? ' + ' : ''}${g.password ? '密码' : ''}`, username: !!g.username, password: !!g.password })) });
    } else if (message.type === 'fill.commit') {
      const saved = inspection; inspection = undefined;
      const group = saved?.groups.find(g => g.id === message.groupId);
      if (!saved || saved.token !== message.token || performance.now() - saved.time > 30000 || saved.href !== location.href || message.origin !== location.origin || !group || [group.username, group.password].some(e => e && (!visible(e) || e.form !== group.form))) { respond({ ok: false, code: 'DOCUMENT_CHANGED' }); return; }
      if ((group.username && !['text', 'email', 'tel'].includes(group.username.type)) || (group.password && group.password.type !== 'password')) { respond({ ok: false, code: 'DOCUMENT_CHANGED' }); return; }
      if (group.username) set(group.username, message.username);
      if (saved.href !== location.href || (group.password && (!visible(group.password) || group.password.form !== group.form))) { respond({ ok: false, code: 'DOCUMENT_CHANGED' }); return; }
      if (group.password) set(group.password, message.password);
      respond({ ok: true });
    }
  });
})();
