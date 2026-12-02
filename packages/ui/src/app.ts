import { LIMITS, MIN_MASTER_PASSWORD_LENGTH, normalizeOrigin, type Entry, type ImportPreview, type ConflictChoice } from '@keyroam/core';
import type { VaultStatus } from '@keyroam/vault';
import type { VaultApi } from './api';
import { mountShell } from './shell';

const passwordHint = `至少 ${MIN_MASTER_PASSWORD_LENGTH} 个字符。`;
const messages: Record<string, string> = {
  AUTH_FAILED: '密码不正确，或文件已损坏。原密码库没有改变。', INVALID_FORMAT: `请检查输入或文件格式。新主密码${passwordHint}`,
  LIMIT_EXCEEDED: '内容超过支持的大小，请检查文件或字段长度。', UNSUPPORTED_VERSION: '这个文件的版本暂不支持。',
  LOCKED: '密码库已锁定，请重新解锁。', EXPIRED: '闲置时间已到，未保存内容已清除。', STALE_REVISION: '密码库已有新修改，请刷新后重试。',
  STALE_PLAN: '导入预览已失效，请重新选择文件。', CANCELLED: '操作已取消。', BUSY: '另一个操作正在进行，请稍后再试。',
  IO_FAILED: '读写失败，原数据或恢复副本已保留。请检查目录权限后重试。', QUOTA_EXCEEDED: '存储空间不足，未保存本次修改。',
  CORRUPT_STORE: '当前密码库损坏。请使用加密备份恢复。', PERMISSION_DENIED: '当前页面没有此操作的权限。',
  DOCUMENT_CHANGED: '页面或字段已经变化，请重新识别。', SITE_NOT_BOUND: '这个账号尚未关联当前网站。', UNSUPPORTED_PAGE: '此页面没有可安全识别的字段，请使用复制。',
};
type Row = Pick<Entry, 'id' | 'title' | 'username' | 'sites' | 'updatedAt'> & { matched: boolean };
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => { const e = document.createElement(tag); e.textContent = text; e.className = className; return e; };
const button = (text: string, action: () => void, className = '') => { const b = node('button', text, className); b.type = 'button'; b.onclick = action; return b; };
function input(label: string, value = '', type = 'text') {
  const wrap = node('label', '', 'field'); wrap.append(node('span', label));
  const control = node('input'); control.type = type; control.value = value; control.autocomplete = 'off'; control.spellcheck = false; control.setAttribute('aria-label', label); wrap.append(control); return { wrap, control };
}
const err = (e: unknown) => messages[(e as { code?: string })?.code ?? ''] ?? '操作未完成，请重试。';

export function mountVault(root: HTMLElement, api: VaultApi, platform: 'extension' | 'desktop', version: string) {
  mountShell(root, { platform, version });
  document.documentElement.dataset.theme = localStorage.getItem('theme') === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.motion = localStorage.getItem('motion') === 'off' ? 'off' : 'on';
  const themeButton = root.querySelector<HTMLButtonElement>('.theme')!;
  const motionButton = root.querySelector<HTMLButtonElement>('.motion')!;
  const preferences = () => {
    themeButton.textContent = document.documentElement.dataset.theme === 'light' ? '切换到深色' : '切换到浅色';
    motionButton.textContent = document.documentElement.dataset.motion === 'off' ? '开启流光' : '关闭流光';
    motionButton.setAttribute('aria-pressed', String(document.documentElement.dataset.motion !== 'off'));
  };
  preferences();
  for (const b of [themeButton, motionButton]) b.addEventListener('click', () => { preferences(); localStorage.setItem('theme', document.documentElement.dataset.theme!); localStorage.setItem('motion', document.documentElement.dataset.motion!); });
  const main = root.querySelector('main')!; main.replaceChildren(); main.className = 'vault-main';
  const notice = node('p', '', 'notice'); notice.setAttribute('role', 'status');
  const stage = node('section', '', 'glass vault-surface'); main.append(notice, stage);
  let status: VaultStatus, epoch = 0, suspended = false, dialog: HTMLDialogElement | undefined, dialogCleanup: (() => void) | undefined;
  let query = '', selected: string | undefined, searchTimer: ReturnType<typeof setTimeout> | undefined, lastTouch = 0, currentOrigin: string | undefined;
  const popup = platform === 'extension' && location.pathname === '/popup.html';
  if (popup) document.documentElement.classList.add('popup');
  const sidebarSettings = root.querySelector<HTMLButtonElement>('.nav-settings');
  const sidebarLock = root.querySelector<HTMLButtonElement>('.nav-lock');
  const sidebarVault = root.querySelector<HTMLButtonElement>('.nav-vault');
  const syncSidebar = (unlocked: boolean, label: string) => {
    if (sidebarSettings) sidebarSettings.hidden = !unlocked;
    if (sidebarLock) sidebarLock.hidden = !unlocked;
    const stateLabel = root.querySelector('.vault-state');
    if (stateLabel) stateLabel.textContent = label;
  };
  const tell = (message: string) => {
    notice.textContent = message;
    if (dialog) { let alert = dialog.querySelector<HTMLElement>('.dialog-notice'); if (!alert) { alert = node('p', '', 'dialog-notice'); alert.setAttribute('role', 'alert'); dialog.append(alert); } alert.textContent = message; }
  };
  const closeDialog = () => { dialogCleanup?.(); dialogCleanup = undefined; dialog?.close(); dialog?.remove(); dialog = undefined; };
  const showDialog = (title: string) => {
    closeDialog(); const d = node('dialog'); d.setAttribute('aria-label', title); const heading = node('h2', title);
    const body = node('div', '', 'dialog-body'); d.append(heading, body); root.append(d); dialog = d;
    d.addEventListener('cancel', e => { e.preventDefault(); closeDialog(); }); d.showModal(); return { d, body };
  };
  const guarded = async (work: () => Promise<void>) => { try { await work(); } catch (e) { tell(err(e)); } };
  const locked = () => { epoch++; api.cancel(); closeDialog(); selected = undefined; query = ''; syncSidebar(false, '已锁定'); stage.replaceChildren(); if (!suspended) void refresh(); };
  const lockVault = () => { api.cancel(); closeDialog(); stage.replaceChildren(); syncSidebar(false, '正在锁定…'); void guarded(async () => { await api.call('lock'); await refresh(); }); };
  if (sidebarSettings) sidebarSettings.onclick = () => { if (status?.state === 'UNLOCKED') settings(); };
  if (sidebarLock) sidebarLock.onclick = lockVault;
  if (sidebarVault) sidebarVault.onclick = () => {
    closeDialog();
    const focusTarget = stage.querySelector<HTMLInputElement>('input');
    if (focusTarget) focusTarget.focus();
    else { stage.tabIndex = -1; stage.focus(); }
  };
  api.onEvent(event => {
    if (event === 'collapsed') { suspended = true; epoch++; api.cancel(); closeDialog(); selected = undefined; query = ''; clearTimeout(searchTimer); stage.replaceChildren(); tell(''); }
    else if (event === 'expanded') { suspended = false; void refresh(); }
    else if (event === 'locked' || event === 'disconnected') locked();
    else if (event === 'candidate' && status?.state === 'UNLOCKED') void refreshCandidates();
    else if (event === 'changed') {
      if (dialog?.dataset.kind === 'import') { closeDialog(); tell('密码库已在另一页面更新，请重新预览导入。'); }
      if (!dialog) void refresh();
    }
  });
  window.addEventListener('pagehide', () => { epoch++; api.cancel(); closeDialog(); stage.replaceChildren(); });
  root.addEventListener('input', e => {
    if (!e.isTrusted || status?.state !== 'UNLOCKED' || Date.now() - lastTouch < 1000) return;
    lastTouch = Date.now(); void api.call('touch').catch(() => {});
  });

  async function refresh() {
    const token = ++epoch;
    try { const next = await api.call<VaultStatus>('status'); if (token !== epoch) return; status = next; syncSidebar(next.state === 'UNLOCKED', next.state === 'UNLOCKED' ? '已解锁' : next.state === 'EMPTY' ? '尚未创建' : next.state === 'RECOVERY_REQUIRED' ? '需要恢复' : '已锁定'); if (next.state === 'UNLOCKED') await showList(token); else showGate(); }
    catch (e) { if (token === epoch) { syncSidebar(false, '读取失败'); stage.replaceChildren(node('h1', '无法打开密码库'), button('重试', () => void refresh())); tell(err(e)); } }
  }
  function showGate() {
    stage.classList.add('gate');
    const create = status.state === 'EMPTY';
    stage.replaceChildren(node('h1', create ? '创建密码库' : status.state === 'RECOVERY_REQUIRED' ? '密码库需要恢复' : '解锁密码库'));
    if (status.state === 'RECOVERY_REQUIRED') { stage.append(node('p', '当前数据无法完整读取。可验证并恢复上一个已提交的加密副本。')); stage.append(button('恢复上一个副本', () => recoverBackup()), button('重试读取', () => void refresh())); return; }
    if (platform === 'desktop') stage.append(node('p', create ? '设置主密码，保护保存在本机的账号。' : '输入主密码，查看保存在本机的账号。', 'gate-summary'));
    const form = node('form'); const master = input('主密码', '', 'password'); master.control.autocomplete = create ? 'new-password' : 'current-password'; master.control.required = true;
    const confirmation = create ? input('再次输入主密码', '', 'password') : undefined;
    if (confirmation) { confirmation.control.autocomplete = 'new-password'; confirmation.control.required = true; }
    form.append(master.wrap); if (confirmation) form.append(confirmation.wrap);
    if (create) form.append(node('p', passwordHint + '主密码无法找回，请使用你能记住的口令。', 'hint'));
    const submit = node('button', create ? '创建密码库' : '解锁', 'primary'); submit.type = 'submit'; form.append(submit);
    const cancel = button('取消', () => { api.cancel(); master.control.value = ''; if (confirmation) confirmation.control.value = ''; });
    form.append(cancel); stage.append(form);
    if (platform !== 'desktop') stage.append(node('p', '仅本机保存 · 闲置自动锁定', 'hint'));
    if (!create) stage.append(button('恢复上一个副本', () => recoverBackup(), 'recovery-action'));
    form.onsubmit = e => {
      e.preventDefault(); const password = master.control.value;
      if (confirmation && password !== confirmation.control.value) { tell('两次输入的主密码不一致。'); return; }
      master.control.value = ''; if (confirmation) confirmation.control.value = '';
      submit.disabled = true; submit.textContent = '正在解锁…'; const token = epoch;
      void guarded(async () => {
        try { await api.derive(create ? 'create' : 'unlock', password); if (token !== epoch) return; tell(''); await refresh(); }
        finally { submit.disabled = false; submit.textContent = create ? '创建密码库' : '解锁'; }
      });
    };
    master.control.focus();
  }
  async function showList(token: number) {
    currentOrigin = undefined;
    if (platform === 'extension') { try { currentOrigin = (await api.call<{ origin: string }>('site.context')).origin; } catch { /* Internal pages retain manual management. */ } }
    const rows = await api.call<Row[]>('list', { query, ...(currentOrigin ? { origin: currentOrigin } : {}) }); if (token !== epoch) return;
    stage.classList.remove('gate'); stage.replaceChildren();
    const toolbar = node('div', '', 'toolbar'); toolbar.append(node('h1', '密码库'));
    const actions = node('div', '', 'actions'); actions.append(button('新增账号', () => edit(), 'primary'), ...(popup ? [button('管理页', () => void api.call('openManagement'))] : [button('导入', () => importFile()), button('导出', () => void guarded(exportFile))]), ...(platform === 'desktop' ? [] : [button('设置', () => settings()), button('锁定', lockVault)]));
    toolbar.append(actions); stage.append(toolbar);
    if (currentOrigin) stage.append(node('p', `当前网站 ${currentOrigin}`, 'site-line'));
    if (platform === 'extension') {
      const recordBar = node('div', '', 'actions recording'); stage.append(recordBar);
      if (currentOrigin) {
        const origin = currentOrigin; const recording = await api.call<{ enabled: boolean }>('record.status', { origin }); if (token !== epoch) return;
        recordBar.append(button(recording.enabled ? '关闭本站记录' : '开启本站记录', () => void guarded(async () => { await api.call(recording.enabled ? 'record.disable' : 'record.enable', { origin }); tell(recording.enabled ? '已停止本站记录。' : '已开启：提交后会生成待确认项。'); await refresh(); })));
        if (recording.enabled) recordBar.append(button('保存当前表单', () => void guarded(async () => { const result = await api.call<{ accepted: boolean }>('record.manual'); tell(result?.accepted ? '已加入待确认记录。' : '没有可保存的完整表单，请检查登录名和密码。'); await refreshCandidates(); })));
      }
      const candidates = node('div', '', 'actions candidates'); recordBar.append(candidates); await refreshCandidates();
    }
    const search = input('搜索账号或网站', query, 'search'); search.wrap.classList.add('search');
    const layout = node('div', '', 'vault-layout'), list = node('div', '', 'account-list'), detail = node('div', '', 'account-detail'); list.setAttribute('aria-label', '账号列表');
    if (platform === 'desktop') { const browser = node('div', '', 'account-browser'); browser.append(search.wrap, list); layout.append(browser, detail); }
    else { stage.append(search.wrap); layout.append(list, detail); }
    stage.append(layout);
    search.control.oninput = () => { query = search.control.value; clearTimeout(searchTimer); searchTimer = setTimeout(() => void guarded(async () => { const latest = await api.call<Row[]>('list', { query, ...(currentOrigin ? { origin: currentOrigin } : {}) }); if (token === epoch) renderRows(latest); }), 140); };
    function renderRows(items: Row[]) {
      list.replaceChildren(); detail.replaceChildren();
      if (!items.length) { detail.append(node('h2', query ? '没有匹配的账号' : '还没有账号'), node('p', query ? '试试名称、登录名或网站。' : '新增一个账号，或导入已有的 KeyRoam 加密文件。', 'hint')); return; }
      selected = items.some(item => item.id === selected) ? selected : items[0]!.id;
      let shown = 0;
      const more = button('显示更多', () => appendPage());
      function appendPage() {
        more.remove();
        for (const row of items.slice(shown, shown + 100)) {
          const item = button('', () => { selected = row.id; for (const sibling of list.querySelectorAll('.account-row')) sibling.removeAttribute('aria-current'); item.setAttribute('aria-current', 'true'); void api.call('touch').catch(() => {}); void guarded(() => showDetail(row.id, detail, token)); }); item.className = 'account-row';
          if (row.id === selected) item.setAttribute('aria-current', 'true');
          item.append(node('strong', row.title), node('span', row.username), node('small', row.matched ? '匹配当前网站' : row.sites.map(s => new URL(s.origin).host).join(' · ') || '未关联网站')); list.append(item);
        }
        shown += 100; if (shown < items.length) list.append(more);
      }
      appendPage();
      void guarded(() => showDetail(selected!, detail, token));
    }
    renderRows(rows);
  }
  async function showDetail(id: string, area: HTMLElement, token: number) {
    const entry = await api.call<Entry>('get', { id }); if (token !== epoch || selected !== id) return;
    area.replaceChildren(node('h2', entry.title));
    if (currentOrigin) {
      const site = entry.sites.find(s => s.origin === currentOrigin);
      area.append(site ? button('填写到当前网站', () => void guarded(() => inspect(entry.id)), 'primary') : button('关联当前网站', () => bindSite(entry)));
      if (site?.usernameOverride) area.append(button('复制本站登录名', () => void guarded(() => copy(entry.id, 'username', currentOrigin))));
    }
    const username = input('登录名', entry.username); username.control.readOnly = true; username.wrap.classList.add('credential');
    const password = input('密码', entry.password, 'password'); password.control.readOnly = true; password.wrap.classList.add('credential');
    username.wrap.append(button('复制登录名', () => void guarded(() => copy(id, 'username'))));
    password.wrap.append(button('显示密码', () => { const show = password.control.type === 'password'; password.control.type = show ? 'text' : 'password'; password.wrap.querySelector('button')!.textContent = show ? '隐藏密码' : '显示密码'; }), button('复制密码', () => void guarded(() => copy(id, 'password'))));
    area.append(username.wrap, password.wrap);
    if (entry.sites.length) { area.append(node('h3', '关联网站')); for (const site of entry.sites) area.append(node('p', `${site.origin}${site.usernameOverride ? ` · ${site.usernameOverride}` : ''}`, 'site-line')); }
    if (entry.notes) area.append(node('h3', '备注'), node('p', entry.notes, 'notes'));
    const actions = node('div', '', 'actions'); actions.append(button('编辑', () => edit(entry)), button('删除', () => confirmDelete(entry), 'danger')); area.append(actions);
  }
  async function copy(id: string, field: 'username' | 'password', origin?: string) {
    const token = epoch; const entry = await api.call<Entry>('get', { id }); if (token !== epoch) return;
    const value = field === 'username' && origin ? entry.sites.find(site => site.origin === origin)?.usernameOverride ?? entry.username : entry[field];
    await navigator.clipboard.writeText(value); await api.call('touch'); tell(`已复制${field === 'password' ? '密码' : '登录名'}。`);
  }
  async function inspect(id: string) {
    const token = epoch;
    const inspection = await api.call<{ token: string; origin: string; groups: Array<{ id: string; label: string }> }>('site.inspect', { id }); if (token !== epoch) return;
    const { body } = showDialog('确认填写'); body.append(node('p', inspection.origin), node('p', '仅填写选中的字段，不提交表单。', 'hint'));
    const label = node('label', '', 'field'); label.append(node('span', '目标字段')); const select = node('select');
    if (inspection.groups.length > 1) select.append(new Option('请选择字段组', ''));
    for (const group of inspection.groups) select.append(new Option(group.label, group.id)); label.append(select); body.append(label);
    body.append(button('确认填写', () => void guarded(async () => { if (!select.value) { tell('请选择字段组。'); return; } await api.call('site.fill', { token: inspection.token, groupId: select.value, id }); closeDialog(); tell('已填写，请在网页中检查并提交。'); }), 'primary'), button('取消', closeDialog));
  }
  function bindSite(entry: Entry) {
    const revision = status.revision!, origin = currentOrigin!, { body } = showDialog('关联当前网站'); body.append(node('p', origin));
    const override = input('本站登录名（留空使用默认）'); body.append(override.wrap, button('确认关联', () => void guarded(async () => { await api.call('site.bind', { id: entry.id, revision, override: override.control.value || null, origin }); closeDialog(); tell('网站已关联。'); await refresh(); }), 'primary'), button('取消', closeDialog));
  }
  async function refreshCandidates() {
    if (platform !== 'extension') return;
    const token = epoch; const candidates = await api.call<Array<{ id: string; origin: string }>>('record.list').catch(() => []); if (token !== epoch) return;
    const area = stage.querySelector('.candidates'); if (!area) return; area.replaceChildren();
    for (const candidate of candidates) area.append(button(`待确认 · ${new URL(candidate.origin).host}`, () => void guarded(() => confirmCapture(candidate.id))));
  }
  async function confirmCapture(id: string) {
    const token = epoch;
    const candidate = await api.call<{ username: string; password: string; origin: string }>('record.get', { id });
    const rows = await api.call<Row[]>('list', { origin: candidate.origin }); const revision = (await api.call<VaultStatus>('status')).revision!; if (token !== epoch) return;
    const { body } = showDialog('确认保存登录'); body.append(node('p', `检测到提交：${candidate.origin}`), node('p', '这不代表登录成功。记录 2 分钟后过期。', 'hint'));
    const username = input('登录名', candidate.username), password = input('密码', candidate.password, 'password'); username.control.readOnly = password.control.readOnly = true;
    password.wrap.append(button('显示', () => { password.control.type = password.control.type === 'password' ? 'text' : 'password'; }));
    const title = input('账号名称', new URL(candidate.origin).hostname); body.append(username.wrap, password.wrap, title.wrap);
    const label = node('label', '', 'field'), choice = node('select'); label.append(node('span', '保存方式')); choice.append(new Option('另存为新账号', ''));
    for (const row of rows.filter(r => r.sites.some(s => s.origin === candidate.origin))) choice.append(new Option(`更新 ${row.title}（影响 ${row.sites.length} 个关联网站）`, row.id));
    label.append(choice); body.append(label, node('p', '更新账号会修改它所有关联网站共用的密码。', 'hint'));
    body.append(button('确认保存', () => void guarded(async () => { await api.call('record.confirm', { id, entryId: choice.value || null, title: title.control.value, revision }); closeDialog(); tell('已保存登录。'); await refresh(); }), 'primary'), button('丢弃', () => void guarded(async () => { await api.call('record.cancel', { id }); closeDialog(); await refreshCandidates(); })), button('稍后处理', closeDialog));
  }
  function edit(entry?: Entry) {
    const revision = status.revision!, { body, d } = showDialog(entry ? '编辑账号' : '新增账号');
    const form = node('form'); const title = input('名称', entry?.title), username = input('默认登录名', entry?.username), password = input('密码', entry?.password, 'password');
    const sites = node('textarea'); sites.value = entry?.sites.map(s => `${s.origin}${s.usernameOverride ? ` | ${s.usernameOverride}` : ''}`).join('\n') ?? ''; sites.rows = 3; sites.spellcheck = false;
    const siteLabel = node('label', '', 'field'); siteLabel.append(node('span', '关联网站'), sites, node('small', '每行一个 HTTPS 网站。单独登录名写在 | 后面。'));
    const notes = node('textarea'); notes.value = entry?.notes ?? ''; notes.rows = 3; const notesLabel = node('label', '', 'field'); notesLabel.append(node('span', '备注'), notes);
    for (const field of [title, username, password]) field.control.required = true;
    password.wrap.append(button('显示密码', () => { password.control.type = password.control.type === 'password' ? 'text' : 'password'; }));
    form.append(title.wrap, username.wrap, password.wrap, siteLabel, notesLabel);
    form.append(node('p', '锁定会清除未保存的内容。', 'hint'));
    const save = node('button', '保存', 'primary'); save.type = 'submit'; form.append(save, button('取消', closeDialog)); body.append(form);
    form.onsubmit = e => { e.preventDefault(); save.disabled = true; const token = epoch;
      void guarded(async () => {
        try {
          const bindings = sites.value.split('\n').filter(line => line.trim()).map(line => { const separator = line.indexOf('|'); return { origin: normalizeOrigin((separator < 0 ? line : line.slice(0, separator)).trim()), usernameOverride: separator < 0 ? null : line.slice(separator + 1).replace(/^ /, '') }; });
          await api.call('save', { revision, draft: { ...(entry ? { id: entry.id } : {}), title: title.control.value, username: username.control.value, password: password.control.value, notes: notes.value, sites: bindings } });
          if (token === epoch) { closeDialog(); tell('已保存。'); await refresh(); }
        } finally { save.disabled = false; }
      });
    };
    d.addEventListener('close', () => { password.control.value = ''; notes.value = ''; }); title.control.focus();
  }
  function confirmDelete(entry: Entry) {
    const revision = status.revision!, { body } = showDialog('删除账号'); body.append(node('p', `删除“${entry.title}”及其网站关联？旧导出文件再次导入时仍可能恢复此账号。`));
    body.append(button('删除账号', () => void guarded(async () => { await api.call('delete', { id: entry.id, revision }); closeDialog(); tell('账号已删除。'); await refresh(); }), 'danger'), button('取消', closeDialog));
  }
  function settings() {
    const { body } = showDialog('设置'); const minutes = input('闲置锁定（分钟）', String(status.lockMinutes), 'number'); minutes.control.min = '1'; minutes.control.max = '120';
    const security = platform === 'desktop' ? node('section', '', 'settings-section') : body;
    if (platform === 'desktop') { security.append(node('h3', '密码库安全')); body.append(security); }
    security.append(minutes.wrap, button('保存锁定时间', () => void guarded(async () => { await api.call('settings', { minutes: Number(minutes.control.value) }); closeDialog(); tell('锁定时间已更新。'); await refresh(); })), button('修改主密码', () => changePassword()));
    security.append(node('p', '三个入口各自保存，使用加密文件手动互通。建议定期导出备份。', 'hint'));
    if (platform === 'desktop') {
      const desktop = node('section', '', 'settings-section'); desktop.append(node('h3', '桌面行为')); body.append(desktop);
      void guarded(async () => {
        const settings = await api.call<{ closeToBookmark: boolean; autostart: boolean }>('desktop.settings');
        if (!desktop.isConnected) return;
        const close = node('label', '', 'field'), choice = node('select');
        choice.setAttribute('aria-label', '点击窗口关闭按钮');
        for (const [value, label] of [['bookmark', '收起为侧边书签'], ['exit', '直接退出程序']]) { const option = node('option', label); option.value = value!; choice.append(option); }
        choice.value = settings.closeToBookmark ? 'bookmark' : 'exit'; close.append(node('span', '点击窗口关闭按钮'), choice);
        const startup = node('label', '', 'desktop-check'), check = node('input'); check.type = 'checkbox'; check.checked = settings.autostart; startup.append(check, node('span', '开机自启为书签'));
        desktop.append(close, startup, node('p', '浮签按默认顺序显示账号；右键系统托盘图标可锁定或退出。', 'hint'), button('保存桌面设置', () => void guarded(async () => {
          await api.call('desktop.settings', { closeToBookmark: choice.value === 'bookmark', autostart: check.checked });
          tell('桌面设置已保存。');
        })));
      });
    }
    const footer = node('div', '', 'actions settings-footer'); footer.append(button('关闭', closeDialog)); body.append(footer);
  }
  function recoverBackup() {
    const { body } = showDialog('恢复上一个副本'); const form = node('form'), password = input('恢复副本的主密码', '', 'password'); password.control.required = true;
    form.append(node('p', '恢复会回到上一次保存的状态，最近一次修改可能丢失。当前文件会另外保留。若刚修改主密码，副本可能仍使用旧密码。'), password.wrap);
    const confirm = node('button', '验证密码并恢复', 'primary'); confirm.type = 'submit'; form.append(confirm, button('取消', closeDialog)); body.append(form); dialogCleanup = () => api.cancel();
    form.onsubmit = e => { e.preventDefault(); const pass = password.control.value; password.control.value = ''; confirm.disabled = true;
      void guarded(async () => { try { await api.derive('recover', pass); closeDialog(); tell('已恢复上一个副本。'); await refresh(); } finally { confirm.disabled = false; } });
    };
  }
  function changePassword() {
    const { body } = showDialog('修改主密码'); const form = node('form'), first = input('新主密码', '', 'password'), second = input('再次输入新主密码', '', 'password');
    first.control.required = second.control.required = true; first.control.autocomplete = second.control.autocomplete = 'new-password';
    form.append(first.wrap, second.wrap, node('p', passwordHint + '旧导出文件和上一个恢复副本仍使用旧密码。', 'hint'));
    const submit = node('button', '修改主密码', 'primary'); submit.type = 'submit'; form.append(submit, button('取消', closeDialog)); body.append(form); dialogCleanup = () => api.cancel();
    form.onsubmit = e => { e.preventDefault(); if (first.control.value !== second.control.value) { tell('两次输入不一致。'); return; } const password = first.control.value; first.control.value = second.control.value = ''; submit.disabled = true;
      void guarded(async () => { try { await api.derive('rekey', password); closeDialog(); tell('主密码已修改。'); await refresh(); } finally { submit.disabled = false; } });
    };
  }
  async function exportFile() {
    const bytes = await api.call<Uint8Array<ArrayBuffer>>('export');
    const blob = new Blob([bytes], { type: 'application/octet-stream' }); const url = URL.createObjectURL(blob);
    const anchor = node('a'); anchor.href = url; anchor.download = `keyroam-${new Date().toISOString().slice(0, 10)}.keyroam`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000); tell('已发起加密文件导出。请妥善保存主密码。');
  }
  function importFile() {
    const { body } = showDialog('导入加密文件'); const form = node('form'), file = input('KeyRoam 文件', '', 'file'), password = input('来源文件的主密码', '', 'password');
    file.control.accept = '.keyroam'; file.control.required = password.control.required = true;
    form.append(file.wrap, password.wrap, node('p', '本地缺失于源文件的账号会保留。导入结果使用当前密码库的主密码。', 'hint'));
    const submit = node('button', '预览导入', 'primary'); submit.type = 'submit'; form.append(submit, button('取消', closeDialog)); body.append(form); dialogCleanup = () => api.cancel();
    form.onsubmit = e => { e.preventDefault(); const selected = file.control.files?.[0]; if (!selected) return; if (selected.size > LIMITS.file) { tell(messages.LIMIT_EXCEEDED!); return; }
      const pass = password.control.value; password.control.value = ''; submit.disabled = true; const token = epoch;
      void guarded(async () => { try { const bytes = new Uint8Array(await selected.arrayBuffer()); if (token !== epoch) return; const preview = await api.derive('import', pass, bytes); if (token === epoch && preview) await previewImport(preview); } finally { submit.disabled = false; } });
    };
  }
  async function previewImport(preview: ImportPreview) {
    const token = epoch;
    const conflicts = await api.call<Array<{ conflictId: string; targetGroupId: string; changedFields: string[]; local: Entry; incoming: Entry }>>('importDetails', { id: preview.planId }); if (token !== epoch) return;
    const { body, d } = showDialog('确认导入'); d.dataset.kind = 'import'; dialogCleanup = () => { void api.call('cancelImport').catch(() => {}); };
    body.append(node('p', `新增 ${preview.added} 条，相同 ${preview.skipped} 条，需要选择 ${conflicts.length} 条。`));
    const choices: Record<string, ConflictChoice> = {};
    for (const conflict of conflicts) {
      const group = node('section', '', 'conflict'); group.append(node('h3', conflict.local.title));
      const show = node('div', '', 'comparison');
      for (const [label, entry] of [['本地', conflict.local], ['导入', conflict.incoming]] as const) {
        const side = node('div'); side.append(node('strong', label), node('p', entry.title), node('p', entry.username));
        const secret = input('密码', entry.password, 'password'); secret.control.readOnly = true; secret.wrap.append(button('显示', () => { secret.control.type = secret.control.type === 'password' ? 'text' : 'password'; }));
        side.append(secret.wrap, node('p', entry.notes || '无备注', 'notes'), node('p', entry.sites.map(s => `${s.origin}${s.usernameOverride ? ` | ${s.usernameOverride}` : ''}`).join('\n'), 'notes')); show.append(side);
      }
      group.append(show); const label = node('label', '', 'field'); label.append(node('span', '处理方式')); const select = node('select');
      select.append(new Option('请选择', ''));
      for (const [value, text] of [['keep-local', '保留本地'], ['use-incoming', '使用导入版本'], ['keep-both', '保留两份'], ...(conflicts.filter(c => c.targetGroupId === conflict.targetGroupId).length > 1 ? [['skip', '跳过本条来源']] : [])]) select.append(new Option(text!, value!));
      select.onchange = () => { if (select.value) choices[conflict.conflictId] = select.value as ConflictChoice; else delete choices[conflict.conflictId]; };
      label.append(select); group.append(label); body.append(group);
    }
    const commit = button('确认导入', () => void guarded(async () => {
      if (Object.keys(choices).length !== conflicts.length) { tell('请为每条冲突选择处理方式。'); return; }
      commit.disabled = true;
      try { await api.call('commitImport', { id: preview.planId, choices }); dialogCleanup = undefined; await refresh(); closeDialog(); tell('导入完成。'); }
      finally { commit.disabled = false; }
    }), 'primary'); body.append(commit, button('取消', closeDialog));
  }
  void refresh();
}
