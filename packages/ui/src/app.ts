import { DEFAULT_LOCK_MINUTES, NEVER_LOCK_MINUTES, LIMITS, MIN_MASTER_PASSWORD_LENGTH, normalizeOrigin, type Entry, type ImportPreview, type ConflictChoice } from '@keyroam/core';
import type { VaultStatus, AccountRow, AccountPage } from '@keyroam/vault';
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
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => { const e = document.createElement(tag); e.textContent = text; e.className = className; return e; };
const button = (text: string, action: () => void, className = '') => { const b = node('button', text, className); b.type = 'button'; b.onclick = action; return b; };
function input(label: string, value = '', type = 'text') {
  const wrap = node('label', '', 'field'); wrap.append(node('span', label));
  const control = node('input'); control.type = type; control.value = value; control.autocomplete = 'off'; control.spellcheck = false; control.setAttribute('aria-label', label);
  if (type === 'password') control.classList.add('password-field');
  wrap.append(control); return { wrap, control };
}
const err = (e: unknown) => messages[(e as { code?: string })?.code ?? ''] ?? '操作未完成，请重试。';

function passwordToggle(control: HTMLInputElement) {
  const toggle = button('显示密码', () => {
    const reveal = control.type === 'password';
    control.type = reveal ? 'text' : 'password';
    toggle.textContent = reveal ? '隐藏密码' : '显示密码';
  });
  return toggle;
}

export function mountVault(root: HTMLElement, api: VaultApi, platform: 'extension' | 'desktop', version: string) {
  mountShell(root, { platform, version });
  const main = root.querySelector('main')!; main.replaceChildren(); main.className = 'vault-main';
  const notice = node('p', '', 'notice'); notice.setAttribute('role', 'status');
  const stage = node('section', '', 'glass vault-surface'); main.append(notice, stage);
  let status: VaultStatus, epoch = 0, suspended = false, dialog: HTMLDialogElement | undefined, dialogCleanup: (() => void) | undefined;
  let query = '', selected: string | undefined, searchTimer: ReturnType<typeof setTimeout> | undefined, lastTouch = 0, currentOrigin: string | undefined;
  let detailRevision = 0, inspectionRevision = 0, directoryPage = 1;
  function resetDirectory() {
    clearTimeout(searchTimer);
    directoryPage = 1; selected = undefined; query = ''; currentOrigin = undefined;
  }
  let desktopPage: 'vault' | 'settings' = 'vault';
  let leavingDialog: HTMLDialogElement | undefined;
  const popup = platform === 'extension' && location.pathname === '/popup.html';
  if (popup) document.documentElement.classList.add('popup');
  const sidebarSettings = root.querySelector<HTMLButtonElement>('.nav-settings');
  const sidebarLock = root.querySelector<HTMLButtonElement>('.nav-lock');
  const sidebarVault = root.querySelector<HTMLButtonElement>('.nav-vault');
  const selectPage = (page: typeof desktopPage) => {
    desktopPage = page;
    const active = page === 'vault' ? sidebarVault : sidebarSettings;
    const inactive = page === 'vault' ? sidebarSettings : sidebarVault;
    active?.setAttribute('aria-current', 'page');
    inactive?.removeAttribute('aria-current');
  };
  selectPage('vault');
  const syncSidebar = (unlocked: boolean, label: string) => {
    document.documentElement.dataset.vaultState = unlocked ? 'unlocked' : 'locked';
    if (!unlocked) selectPage('vault');
    if (sidebarSettings) sidebarSettings.hidden = !unlocked;
    if (sidebarLock) sidebarLock.hidden = !unlocked;
    const stateLabel = root.querySelector('.vault-state');
    if (stateLabel) { stateLabel.textContent = `本机密码库 · ${label}`; stateLabel.classList.toggle('unlocked', unlocked); }
  };
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  const tell = (message: string) => {
    clearTimeout(noticeTimer);
    delete notice.dataset.fading;
    notice.textContent = message;
    if (message && !stage.classList.contains('gate')) {
      noticeTimer = setTimeout(() => {
        notice.dataset.fading = 'true';
      }, 3200);
    }
    if (dialog) { let alert = dialog.querySelector<HTMLElement>('.dialog-notice'); if (!alert) { alert = node('p', '', 'dialog-notice'); alert.setAttribute('role', 'alert'); dialog.append(alert); } alert.textContent = message; }
  };
  const endDialog = () => {
    const d = dialog;
    dialog = undefined;
    dialogCleanup?.();
    dialogCleanup = undefined;
    leavingDialog?.remove();
    leavingDialog = undefined;
    d?.close();
    return d;
  };
  const clearDialog = () => endDialog()?.remove();
  const closeDialog = () => {
    const d = endDialog();
    if (!d) return;
    d.inert = true;
    const transitions = d.getAnimations();
    if (!transitions.length) { d.remove(); return; }
    leavingDialog = d;
    void Promise.allSettled(transitions.map(t => t.finished)).then(() => {
      d.remove();
      if (leavingDialog === d) leavingDialog = undefined;
    });
  };
  const showDialog = (title: string, previous?: HTMLDialogElement) => {
    const reuse = previous !== undefined && previous === dialog;
    if (reuse) { dialogCleanup?.(); dialogCleanup = undefined; }
    else clearDialog();
    const d = reuse ? previous : node('dialog');
    d.setAttribute('aria-label', title);
    const heading = node('h2', title);
    const body = node('div', '', 'dialog-body');
    d.replaceChildren(heading, body);
    if (reuse) {
      body.classList.add('dialog-step');
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      d.scrollTop = 0;
    } else {
      root.append(d);
      dialog = d;
      d.addEventListener('cancel', e => { e.preventDefault(); closeDialog(); });
      d.showModal();
    }
    return { d, body };
  };
  const guarded = async (work: () => Promise<void>) => { try { await work(); } catch (e) { tell(err(e)); } };
  const locked = () => { epoch++; api.cancel(); clearDialog(); resetDirectory(); syncSidebar(false, '已锁定'); stage.replaceChildren(); if (!suspended) void refresh(); };
  const lockVault = () => { epoch++; api.cancel(); clearDialog(); resetDirectory(); stage.replaceChildren(); syncSidebar(false, '正在锁定…'); void guarded(async () => { await api.call('lock'); await refresh(); }); };
  const focusPage = () => stage.querySelector<HTMLElement>('.search input, .gate input, h1[tabindex]')?.focus();
  const navigate = (page: typeof desktopPage) => {
    if (page === desktopPage) { focusPage(); return; }
    selectPage(page);
    clearTimeout(searchTimer);
    stage.replaceChildren();
    main.scrollTop = 0;
    tell('');
    void refresh(true);
  };
  if (sidebarSettings) sidebarSettings.onclick = () => navigate('settings');
  if (sidebarLock) sidebarLock.onclick = lockVault;
  if (sidebarVault) sidebarVault.onclick = () => navigate('vault');
  api.onEvent(event => {
    if (event === 'collapsed') { suspended = true; epoch++; api.cancel(); clearDialog(); resetDirectory(); selectPage('vault'); stage.replaceChildren(); tell(''); }
    else if (event === 'expanded') { suspended = false; void refresh(); }
    else if (event === 'locked' || event === 'disconnected') locked();
    else if (event === 'candidate' && status?.state === 'UNLOCKED') void refreshCandidates();
    else if (event === 'changed') {
      if (dialog?.dataset.kind === 'import') { clearDialog(); tell('密码库已在另一页面更新，请重新预览导入。'); }
      if (!dialog) void refresh();
    }
  });
  window.addEventListener('pagehide', () => { epoch++; api.cancel(); clearDialog(); resetDirectory(); stage.replaceChildren(); });
  document.addEventListener('keydown', e => {
    if (dialog || e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
    const field = stage.querySelector<HTMLInputElement>('.search input');
    if (field) { e.preventDefault(); field.focus(); field.select(); }
  });
  root.addEventListener('input', e => {
    if (!e.isTrusted || status?.state !== 'UNLOCKED' || Date.now() - lastTouch < 1000) return;
    lastTouch = Date.now(); void api.call('touch').catch(() => {});
  });

  async function refresh(focus = false) {
    if (suspended) return;
    const token = ++epoch;
    try {
      const next = await api.call<VaultStatus>('status');
      if (token !== epoch) return;
      status = next;
      syncSidebar(next.state === 'UNLOCKED', next.state === 'UNLOCKED' ? '已解锁' : next.state === 'EMPTY' ? '尚未创建' : next.state === 'RECOVERY_REQUIRED' ? '需要恢复' : '已锁定');
      if (next.state !== 'UNLOCKED') { resetDirectory(); showGate(); }
      else if (desktopPage === 'settings') showSettingsPage();
      else await showList(token);
      if (focus && token === epoch) focusPage();
    }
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
    if (platform !== 'desktop') stage.append(node('p', status.lockMinutes === NEVER_LOCK_MINUTES ? '仅本机保存 · 已关闭闲置锁定' : '仅本机保存 · 闲置自动锁定', 'hint'));
    if (!create) stage.append(button('恢复上一个副本', () => recoverBackup(), 'recovery-action'));
    form.onsubmit = e => {
      e.preventDefault(); const password = master.control.value;
      if (confirmation && password !== confirmation.control.value) { tell('两次输入的主密码不一致。'); return; }
      master.control.value = ''; if (confirmation) confirmation.control.value = '';
      submit.disabled = true; submit.textContent = create ? '正在创建…' : '正在解锁…'; const token = epoch;
      void guarded(async () => {
        try { await api.derive(create ? 'create' : 'unlock', password); if (token !== epoch) return; tell(''); await refresh(); }
        finally { submit.disabled = false; submit.textContent = create ? '创建密码库' : '解锁'; }
      });
    };
    master.control.focus();
  }
  async function showList(token: number) {
    let origin: string | undefined;
    if (platform === 'extension') {
      try { origin = (await api.call<{ origin: string }>('site.context')).origin; } catch { /* Manual management remains available. */ }
    }
    if (token !== epoch) return;
    currentOrigin = origin;
    const readPage = (page: number, anchor?: string) => api.call<AccountPage>('list', { query, origin, page, anchor });
    const initial = await readPage(directoryPage, selected);
    if (token !== epoch) return;
    stage.classList.remove('gate'); stage.replaceChildren();
    const toolbar = node('div', '', 'toolbar');
    const count = node('span', '', 'result-count'); count.setAttribute('role', 'status');
    const title = node('div', '', 'directory-title'); title.append(node('h1', '密码库'), count);
    toolbar.append(title);
    const actions = node('div', '', 'actions');
    const add = button('新增账号', () => edit(), 'primary');
    if (platform === 'desktop') add.setAttribute('aria-label', '新增账号');
    else actions.append(add);
    if (popup) actions.append(button('管理页', () => void api.call('openManagement')));
    else actions.append(button('导入', () => importFile()), button('导出', () => void guarded(exportFile)));
    if (platform === 'desktop') actions.append(add);
    else actions.append(button('设置', showSettingsDialog), button('锁定', lockVault));
    toolbar.append(actions); stage.append(toolbar);
    if (currentOrigin) stage.append(node('p', `当前网站 ${currentOrigin}`, 'site-line current-site'));
    if (platform === 'extension') {
      const recordBar = node('div', '', 'actions recording'); stage.append(recordBar);
      if (currentOrigin) {
        const origin = currentOrigin; const recording = await api.call<{ enabled: boolean }>('record.status', { origin }); if (token !== epoch) return;
        recordBar.append(button(recording.enabled ? '关闭本站记录' : '开启本站记录', () => void guarded(async () => { await api.call(recording.enabled ? 'record.disable' : 'record.enable', { origin }); tell(recording.enabled ? '已停止本站记录。' : '已开启：提交后会生成待确认项。'); await refresh(); })));
        if (recording.enabled) recordBar.append(button('保存当前表单', () => void guarded(async () => { const result = await api.call<{ accepted: boolean }>('record.manual'); tell(result?.accepted ? '已加入待确认记录。' : '没有可保存的完整表单，请检查登录名和密码。'); await refreshCandidates(); })));
      }
      const candidates = node('div', '', 'actions candidates'); recordBar.append(candidates); await refreshCandidates();
      if (token !== epoch) return;
    }
    const search = input('搜索账号或网站', query, 'search');
    search.wrap.classList.add('search');
    search.control.placeholder = '搜索账号或网站';
    search.control.setAttribute('aria-keyshortcuts', 'Control+K Meta+K');
    const shortcut = node('kbd', 'Ctrl K'); shortcut.setAttribute('aria-hidden', 'true');
    search.wrap.append(shortcut);
    const layout = node('div', '', 'vault-layout'), list = node('div', '', 'account-list'), detail = node('div', '', 'account-detail');
    list.setAttribute('role', 'group'); list.setAttribute('aria-label', '账号列表');
    const browser = node('div', '', 'account-browser');
    const pager = node('form', '', 'pager'); pager.setAttribute('aria-label', '账号分页');
    const back = button('上一页', () => turn(directoryPage - 1));
    const next = button('下一页', () => turn(directoryPage + 1));
    const pageInput = node('input'); pageInput.type = 'number'; pageInput.min = '1'; pageInput.required = true;
    pageInput.setAttribute('aria-label', '跳转到页码'); pageInput.title = '输入页码后按回车跳转';
    const pages = node('span');
    back.setAttribute('aria-label', '上一页'); next.setAttribute('aria-label', '下一页');
    pager.onsubmit = e => { e.preventDefault(); turn(pageInput.valueAsNumber); };
    pager.append(back, pageInput, pages, next);
    browser.append(search.wrap, list, pager); layout.append(browser, detail); stage.append(layout);
    browser.addEventListener('keydown', e => {
      if (dialog || e.isComposing || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'INPUT' && target !== search.control) return;
      const items = [...list.querySelectorAll<HTMLButtonElement>('.account-row')];
      if (!items.length) return;
      e.preventDefault();
      const index = items.findIndex(item => item.getAttribute('aria-current') === 'true');
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = index < 0 ? (step > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, index + step));
      const nextItem = items[nextIndex]!;
      nextItem.click();
      nextItem.scrollIntoView({ block: 'nearest' });
      if (target !== search.control) nextItem.focus({ preventScroll: true });
    });

    let searchRevision = 0;
    function turn(page: number) {
      if (page === directoryPage || pager.inert || page < 1 || page > Number(pageInput.max)) return;
      void api.call('touch').catch(() => {});
      void updatePage(page, ++searchRevision, true);
    }
    async function updatePage(page: number, request: number, focusRow = false) {
      if (token !== epoch || request !== searchRevision) return;
      pager.inert = true;
      list.setAttribute('aria-busy', 'true');
      try {
        const latest = await readPage(page);
        if (token !== epoch || request !== searchRevision) return;
        renderRows(latest, focusRow);
      } catch (error) {
        if (token !== epoch || request !== searchRevision) return;
        pageInput.value = String(directoryPage);
        tell(err(error));
      } finally {
        if (token === epoch && request === searchRevision) {
          pager.inert = false; list.removeAttribute('aria-busy');
        }
      }
    }
    search.control.oninput = () => {
      query = search.control.value;
      const request = ++searchRevision;
      clearTimeout(searchTimer);
      pager.inert = true;
      searchTimer = setTimeout(() => void updatePage(1, request), 140);
    };
    function renderRows({ rows, total, page, pageSize }: AccountPage, focusRow = false) {
      directoryPage = page;
      count.textContent = `${total} 个账号`;
      const pageCount = Math.ceil(total / pageSize);
      pager.hidden = pageCount <= 1;
      pageInput.max = String(pageCount); pageInput.value = String(page);
      pages.textContent = `/ ${pageCount}`;
      back.disabled = page <= 1; next.disabled = page >= pageCount;
      list.replaceChildren();
      if (!rows.length) {
        selected = undefined;
        detailRevision++;
        delete detail.dataset.entryId;
        detail.inert = false;
        detail.removeAttribute('aria-busy');
        detail.replaceChildren(node('h2', query ? '没有匹配的账号' : '还没有账号'), node('p', query ? '试试名称、登录名或网站。' : '新增一个账号，或导入已有的 KeyRoam 加密文件。', 'hint'));
        return;
      }
      selected = rows.some(row => row.id === selected) ? selected : rows[0]!.id;
      const fragment = document.createDocumentFragment();
      for (const row of rows) {
        const selectRow = () => {
          inspectionRevision++;
          selected = row.id;
          list.querySelector('.account-row[aria-current]')?.removeAttribute('aria-current');
          item.setAttribute('aria-current', 'true');
          void api.call('touch').catch(() => {});
          void guarded(() => showDetail(row.id, detail, token));
        };
        const item = button('', selectRow, 'account-row');
        if (row.id === selected) item.setAttribute('aria-current', 'true');
        const site = row.sites[0];
        const host = row.matched ? '匹配当前网站' : site ? new URL(site.origin).host + (row.sites.length > 1 ? ` +${row.sites.length - 1}` : '') : '未关联网站';
        const login = row.matched ? row.sites.find(s => s.origin === origin)?.usernameOverride ?? row.username : row.username;
        item.setAttribute('aria-label', `${row.title} ${login} ${host}`);
        item.dataset.initial = String.fromCodePoint(row.title.codePointAt(0)!).toUpperCase();
        item.title = `${row.title}\n${host}`;
        item.append(node('strong', row.title), node('span', login), node('small', host));
        if (popup && row.matched && origin) {
          const group = node('div', '', 'account-item');
          const fill = button('填写', () => {
            selectRow();
            void guarded(() => inspect(row.id, row.title, login));
          }, 'row-fill');
          fill.setAttribute('aria-label', `填写 ${row.title}（${login}）`);
          group.append(item, fill);
          fragment.append(group);
        } else fragment.append(item);
      }
      list.append(fragment);
      const active = list.querySelector<HTMLButtonElement>('[aria-current]')!;
      list.scrollTop = rows[0]!.id === selected ? 0 : active.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
      if (focusRow) active.focus({ preventScroll: true });
      void guarded(() => showDetail(selected!, detail, token));
    }
    renderRows(initial);
  }
  async function showDetail(id: string, area: HTMLElement, token: number) {
    if (area.dataset.entryId === id && !area.inert) return;
    area.inert = true;
    area.setAttribute('aria-busy', 'true');
    const request = ++detailRevision;
    let entry: Entry;
    try {
      entry = await api.call<Entry>('get', { id });
    } catch (error) {
      if (request !== detailRevision || token !== epoch || selected !== id) return;
      delete area.dataset.entryId;
      area.replaceChildren(button('重新读取账号', () => void guarded(() => showDetail(id, area, token))));
      throw error;
    } finally {
      if (request === detailRevision) {
        area.inert = false;
        area.removeAttribute('aria-busy');
      }
    }
    if (request !== detailRevision || token !== epoch || selected !== id) return;
    area.dataset.entryId = id;
    area.scrollTop = 0;
    const heading = node('div', '', 'entry-heading');
    heading.append(node('h2', entry.title), button('编辑', () => edit(entry)));
    area.replaceChildren(heading);
    if (currentOrigin) {
      const site = entry.sites.find(s => s.origin === currentOrigin);
      area.append(site ? button('填写到当前网站', () => void guarded(() => inspect(entry.id, entry.title, site.usernameOverride ?? entry.username)), 'primary') : button('关联当前网站', () => bindSite(entry)));
      if (site?.usernameOverride) area.append(copyButton('复制本站登录名', id, 'username', currentOrigin));
    }
    const username = input('登录名', entry.username); username.control.readOnly = true; username.wrap.classList.add('credential');
    const password = input('密码', entry.password, 'password'); password.control.readOnly = true; password.wrap.classList.add('credential');
    username.wrap.append(copyButton('复制登录名', id, 'username'));
    password.wrap.append(passwordToggle(password.control), copyButton('复制密码', id, 'password'));
    area.append(username.wrap, password.wrap);
    if (entry.sites.length) { area.append(node('h3', '关联网站')); for (const site of entry.sites) area.append(node('p', `${site.origin}${site.usernameOverride ? ` · ${site.usernameOverride}` : ''}`, 'site-line')); }
    if (entry.notes) area.append(node('h3', '备注'), node('p', entry.notes, 'notes'));
    const actions = node('div', '', 'actions'); actions.append(button('删除', () => confirmDelete(entry), 'danger')); area.append(actions);
  }
  function copyButton(label: string, id: string, field: 'username' | 'password', origin?: string) {
    let reset: ReturnType<typeof setTimeout>;
    const control = button(label, () => void guarded(async () => {
      const token = epoch;
      const entry = await api.call<Entry>('get', { id });
      if (token !== epoch || selected !== id || !control.isConnected || control.closest('[inert]')) return;
      const value = field === 'username' && origin ? entry.sites.find(site => site.origin === origin)?.usernameOverride ?? entry.username : entry[field];
      await navigator.clipboard.writeText(value);
      if (token !== epoch || selected !== id || !control.isConnected) return;
      control.textContent = '已复制';
      control.dataset.copied = 'true';
      tell(`已复制${field === 'password' ? '密码' : '登录名'}。`);
      clearTimeout(reset);
      reset = setTimeout(() => {
        control.textContent = label;
        delete control.dataset.copied;
      }, 1200);
      await api.call('touch');
    }));
    return control;
  }
  async function inspect(id: string, title: string, username: string) {
    const token = epoch;
    const request = ++inspectionRevision;
    const inspection = await api.call<{ token: string; origin: string; groups: Array<{ id: string; label: string }> }>('site.inspect', { id });
    if (request !== inspectionRevision || token !== epoch || selected !== id || dialog) return;
    const { body } = showDialog('确认填写'); body.append(node('p', `${title} · ${username}`), node('p', inspection.origin), node('p', '仅填写选中的字段，不提交表单。', 'hint'));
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
    const rows = await api.call<AccountRow[]>('list', { origin: candidate.origin }); const revision = (await api.call<VaultStatus>('status')).revision!; if (token !== epoch) return;
    const { body } = showDialog('确认保存登录'); body.append(node('p', `检测到提交：${candidate.origin}`), node('p', '这不代表登录成功。记录 2 分钟后过期。', 'hint'));
    const username = input('登录名', candidate.username), password = input('密码', candidate.password, 'password'); username.control.readOnly = password.control.readOnly = true;
    password.wrap.append(passwordToggle(password.control));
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
    password.wrap.append(passwordToggle(password.control));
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
  function securitySettings(body: HTMLElement, previous?: HTMLDialogElement) {
    const never = node('input'); never.type = 'checkbox'; never.checked = status.lockMinutes === NEVER_LOCK_MINUTES;
    const option = node('label', '', 'idle-lock-option');
    option.append(never, node('span', '永不锁定'));
    const minutes = input('闲置锁定（分钟）', String(never.checked ? DEFAULT_LOCK_MINUTES : status.lockMinutes), 'number');
    minutes.control.min = '1'; minutes.control.max = '120'; minutes.control.required = true;
    const hint = node('p', platform === 'desktop' ? '仍可手动锁定。退出程序后，下次打开需输入主密码。' : '仍可手动锁定。重启浏览器后需输入主密码。', 'hint');
    const syncOption = () => { minutes.control.disabled = never.checked; hint.hidden = !never.checked; };
    never.onchange = syncOption; syncOption();
    const actions = node('div', '', 'actions');
    actions.append(button('保存锁定时间', () => void guarded(async () => {
      if (!minutes.control.reportValidity()) return;
      await api.call('settings', { minutes: never.checked ? NEVER_LOCK_MINUTES : minutes.control.valueAsNumber });
      if (!body.isConnected || (previous && previous !== dialog)) return;
      if (previous) closeDialog();
      tell('锁定时间已更新。');
      if (previous) await refresh();
    })), button('修改主密码', () => changePassword(previous)));
    body.append(minutes.wrap, option, hint, actions, node('p', '三个入口各自保存，使用加密文件手动互通。建议定期导出备份。', 'hint'));
  }
  function showSettingsDialog() {
    const { body, d } = showDialog('设置');
    securitySettings(body, d);
    const footer = node('div', '', 'actions settings-footer'); footer.append(button('关闭', closeDialog)); body.append(footer);
  }
  function showSettingsPage() {
    const heading = node('h1', '设置'); heading.tabIndex = -1;
    const toolbar = node('div', '', 'toolbar'); toolbar.append(heading);
    const body = node('div', '', 'settings-page');
    const security = node('section', '', 'settings-section');
    const desktop = node('section', '', 'settings-section');
    security.append(node('h2', '密码库安全')); desktop.append(node('h2', '桌面行为'));
    body.append(security, desktop);
    stage.classList.remove('gate'); stage.replaceChildren(toolbar, body);
    securitySettings(security);
    void loadDesktopSettings(desktop).catch(e => { if (desktop.isConnected) tell(err(e)); });
  }
  async function loadDesktopSettings(desktop: HTMLElement) {
    const settings = await api.call<{ closeToBookmark: boolean; autostart: boolean; dataDir?: string }>('desktop.settings');
    if (!desktop.isConnected) return;
    const close = node('label', '', 'field'), choice = node('select');
    choice.setAttribute('aria-label', '点击窗口关闭按钮');
    for (const [value, label] of [['bookmark', '收起为侧边书签'], ['exit', '直接退出程序']] as const) {
      const option = node('option', label); option.value = value; choice.append(option);
    }
    choice.value = settings.closeToBookmark ? 'bookmark' : 'exit'; close.append(node('span', '点击窗口关闭按钮'), choice);
    const startup = node('label', '', 'desktop-check'), check = node('input');
    check.type = 'checkbox'; check.checked = settings.autostart; startup.append(check, node('span', '开机自启为书签'));
    desktop.append(close, startup, node('p', '按住右侧书签可上下拖动位置；右键系统托盘图标可锁定密码库或退出程序。', 'hint'));
    if (settings.dataDir) {
      const dataPath = node('p', `数据目录：${settings.dataDir}`, 'hint data-dir');
      dataPath.title = settings.dataDir;
      desktop.append(dataPath);
    }
    desktop.append(button('保存桌面设置', () => void guarded(async () => {
      await api.call('desktop.settings', { closeToBookmark: choice.value === 'bookmark', autostart: check.checked });
      if (desktop.isConnected) tell('桌面设置已保存。');
    })));
  }
  function recoverBackup() {
    const { body } = showDialog('恢复上一个副本'); const form = node('form'), password = input('恢复副本的主密码', '', 'password'); password.control.required = true;
    form.append(node('p', '恢复会回到上一次保存的状态，最近一次修改可能丢失。当前文件会另外保留。若刚修改主密码，副本可能仍使用旧密码。'), password.wrap);
    const confirm = node('button', '验证密码并恢复', 'primary'); confirm.type = 'submit'; form.append(confirm, button('取消', closeDialog)); body.append(form); dialogCleanup = () => api.cancel();
    form.onsubmit = e => { e.preventDefault(); const pass = password.control.value; password.control.value = ''; confirm.disabled = true;
      void guarded(async () => { try { await api.derive('recover', pass); closeDialog(); tell('已恢复上一个副本。'); await refresh(); } finally { confirm.disabled = false; } });
    };
  }
  function changePassword(previous?: HTMLDialogElement) {
    const { body } = showDialog('修改主密码', previous); const form = node('form'), first = input('新主密码', '', 'password'), second = input('再次输入新主密码', '', 'password');
    first.control.required = second.control.required = true; first.control.autocomplete = second.control.autocomplete = 'new-password';
    form.append(first.wrap, second.wrap, node('p', passwordHint + '旧导出文件和上一个恢复副本仍使用旧密码。', 'hint'));
    const submit = node('button', '修改主密码', 'primary'); submit.type = 'submit'; form.append(submit, button('取消', closeDialog)); body.append(form); dialogCleanup = () => api.cancel();
    first.control.focus();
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
    const { body, d } = showDialog('导入加密文件'); const form = node('form'), file = input('KeyRoam 文件', '', 'file'), password = input('来源文件的主密码', '', 'password');
    file.control.accept = '.keyroam'; file.control.required = password.control.required = true;
    form.append(file.wrap, password.wrap, node('p', '本地缺失于源文件的账号会保留。导入结果使用当前密码库的主密码。', 'hint'));
    const submit = node('button', '预览导入', 'primary'); submit.type = 'submit'; form.append(submit, button('取消', closeDialog)); body.append(form); dialogCleanup = () => api.cancel();
    form.onsubmit = e => { e.preventDefault(); const selected = file.control.files?.[0]; if (!selected) return; if (selected.size > LIMITS.file) { tell(messages.LIMIT_EXCEEDED!); return; }
      const pass = password.control.value; password.control.value = ''; submit.disabled = true; const token = epoch;
      void guarded(async () => {
        try {
          const bytes = new Uint8Array(await selected.arrayBuffer());
          if (token !== epoch || dialog !== d) return;
          const preview = await api.derive('import', pass, bytes);
          if (preview && token === epoch && dialog === d) await previewImport(preview, d);
        } finally { submit.disabled = false; }
      });
    };
  }
  async function previewImport(preview: ImportPreview, previous: HTMLDialogElement) {
    const token = epoch;
    const { body, d } = showDialog('确认导入', previous);
    d.dataset.kind = 'import';
    dialogCleanup = () => { void api.call('cancelImport').catch(() => {}); };
    body.append(node('p', '正在读取导入差异…'), button('取消', closeDialog));
    const conflicts = await api.call<Array<{ conflictId: string; targetGroupId: string; changedFields: string[]; local: Entry; incoming: Entry }>>('importDetails', { id: preview.planId });
    if (token !== epoch || dialog !== d) return;
    body.replaceChildren(node('p', `新增 ${preview.added} 条，相同 ${preview.skipped} 条，需要选择 ${conflicts.length} 条。`));
    const choices: Record<string, ConflictChoice> = {};
    const groupSizes = new Map<string, number>();
    for (const { targetGroupId } of conflicts) groupSizes.set(targetGroupId, (groupSizes.get(targetGroupId) ?? 0) + 1);
    for (const conflict of conflicts) {
      const group = node('section', '', 'conflict'); group.append(node('h3', conflict.local.title));
      const show = node('div', '', 'comparison');
      for (const [label, entry] of [['本地', conflict.local], ['导入', conflict.incoming]] as const) {
        const side = node('div');
        side.append(node('strong', label));
        const fields = [
          ['title', '名称', entry.title], ['username', '登录名', entry.username],
          ['password', '密码', entry.password], ['notes', '备注', entry.notes || '无备注'],
          ['sites', '关联网站', entry.sites.map(s => s.origin + (s.usernameOverride ? ' | ' + s.usernameOverride : '')).join('\n') || '未关联网站'],
        ] as const;
        for (const [key, caption, value] of fields) {
          const field = node('div', '', 'comparison-field');
          const name = node('span', caption, 'comparison-label');
          if (conflict.changedFields.includes(key)) {
            field.classList.add('changed');
            name.append(node('small', '已变更'));
          }
          field.append(name);
          if (key === 'password') {
            const secret = node('input');
            secret.type = 'password';
            secret.className = 'password-field';
            secret.readOnly = true;
            secret.value = value;
            secret.setAttribute('aria-label', label + '密码');
            field.append(secret, passwordToggle(secret));
          } else {
            field.append(node('p', value, 'notes'));
          }
          side.append(field);
        }
        show.append(side);
      }
      group.append(show); const label = node('label', '', 'field'); label.append(node('span', '处理方式')); const select = node('select');
      select.append(new Option('请选择', ''));
      for (const [value, text] of [['keep-local', '保留本地'], ['use-incoming', '使用导入版本'], ['keep-both', '保留两份'], ...(groupSizes.get(conflict.targetGroupId)! > 1 ? [['skip', '跳过本条来源']] : [])]) select.append(new Option(text!, value!));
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
