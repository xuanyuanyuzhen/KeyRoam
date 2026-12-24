import { invoke } from '@tauri-apps/api/core';
import type { DesktopClient } from './client';

interface RowSummary { id: string; title: string; username: string }
interface RowPage { rows: RowSummary[]; total: number }

const SVG_NS = 'http://www.w3.org/2000/svg';

function lockIcon(size: number) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('bm-lock-svg');
  const body = document.createElementNS(SVG_NS, 'rect');
  body.setAttribute('x', '4'); body.setAttribute('y', '11');
  body.setAttribute('width', '16'); body.setAttribute('height', '10');
  body.setAttribute('rx', '2.5');
  const arch = document.createElementNS(SVG_NS, 'path');
  arch.setAttribute('d', 'M8 11V7a4 4 0 0 1 8 0v4');
  svg.append(body, arch);
  return svg;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const prev = document.activeElement as HTMLElement | null;
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none';
    document.body.append(area);
    area.select();
    let ok: boolean;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    area.remove();
    prev?.focus({ preventScroll: true });
    return ok;
  }
}

export function mountBookmark(client: DesktopClient) {
  const shell = el('div', 'bookmark-shell');
  shell.dataset.open = 'false';

  const panel = el('section', 'bm-panel');
  panel.hidden = true;
  panel.setAttribute('aria-label', '快捷取密面板');

  const head = el('div', 'bm-head');
  const heading = el('div', 'bm-heading');
  heading.append(el('strong', undefined, 'KeyRoam'), el('span', 'bm-sub', '点击按钮复制到剪贴板'));
  const headActions = el('div', 'bm-head-actions');
  const mainBtn = el('button', 'bm-main-btn', '主窗口');
  mainBtn.type = 'button';
  mainBtn.title = '打开 KeyRoam 主窗口';
  const closeBtn = el('button', 'bm-close-btn', '×');
  closeBtn.type = 'button';
  closeBtn.title = '收起面板';
  closeBtn.setAttribute('aria-label', '收起取密面板');
  headActions.append(mainBtn, closeBtn);
  head.append(heading, headActions);

  const list = el('div', 'bm-list');
  list.setAttribute('role', 'list');

  const foot = el('div', 'bm-foot');
  const toast = el('div', 'bm-toast');
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  const search = el('input', 'bm-search');
  search.type = 'text';
  search.placeholder = '搜索账号';
  search.setAttribute('aria-label', '搜索账号');
  search.autocomplete = 'off';
  foot.append(toast, search);
  panel.append(head, list, foot);

  const tab = el('button', 'bm-tab');
  tab.type = 'button';
  tab.setAttribute('aria-label', '展开或收起取密面板');
  tab.setAttribute('aria-expanded', 'false');
  tab.title = '点击展开取密面板 · 上下拖动可调整位置';
  const countText = el('span', 'bm-count');
  const tabLock = lockIcon(12);
  tabLock.classList.add('bm-tab-lock');
  tab.append(countText, tabLock);
  shell.append(panel, tab);
  document.body.append(shell);

  let open = false;
  let unlocked = false;
  let total = 0;
  let revision = 0;
  let loadSeq = 0;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<unknown> = Promise.resolve();
  const copyTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();

  const collapsed = () => document.documentElement.dataset.desktopMode === 'bookmark';
  const updateTab = () => {
    tab.setAttribute('aria-expanded', String(open));
    tabLock.classList.toggle('is-visible', !open && !unlocked);
    if (open) {
      countText.textContent = '›';
      countText.dataset.kind = 'chevron';
    } else if (!unlocked) {
      countText.textContent = '';
    } else {
      countText.textContent = total > 99 ? '99+' : String(total);
      countText.dataset.kind = total > 99 ? 'small' : 'number';
    }
  };

  const expandMain = () => {
    revision++;
    open = false;
    shell.dataset.open = 'false';
    panel.hidden = true;
    void pending.then(() => invoke('desktop_expand')).catch(() => {});
  };

  const closePanel = () => {
    if (!open || !collapsed()) return;
    const request = ++revision;
    open = false;
    shell.dataset.open = 'false';
    updateTab();
    const animations = panel.getAnimations();
    void Promise.allSettled(animations.map(a => a.finished)).then(() => {
      if (request !== revision || !collapsed()) return;
      search.blur();
      panel.hidden = true;
      pending = pending.then(async () => {
        if (request !== revision || !collapsed()) return;
        await invoke<number>('desktop_peek', { extended: false, scale: window.devicePixelRatio });
      }).catch(() => {});
    });
  };

  const openPanel = () => {
    if (open || !collapsed()) return;
    const request = ++revision;
    pending = pending.then(async () => {
      const offset = await invoke<number>('desktop_peek', { extended: true, scale: window.devicePixelRatio });
      if (request !== revision || !collapsed()) return;
      shell.style.setProperty('--bm-tab-offset', `${offset}px`);
      panel.hidden = false;
      void panel.offsetWidth;
      open = true;
      shell.dataset.open = 'true';
      updateTab();
      toast.textContent = '';
    }).catch(() => {});
    void loadList();
  };

  function renderLocked() {
    unlocked = false;
    list.replaceChildren();
    const box = el('div', 'bm-state');
    box.append(lockIcon(26), el('strong', undefined, '密码库已锁定'), el('p', 'bm-muted', '解锁后可快速复制账号密码'));
    const unlockBtn = el('button', 'bm-unlock-btn', '解锁密码库');
    unlockBtn.type = 'button';
    unlockBtn.onclick = expandMain;
    box.append(unlockBtn);
    list.append(box);
  }

  function renderRows(rows: RowSummary[]) {
    list.replaceChildren();
    if (!rows.length) {
      const box = el('div', 'bm-state');
      box.append(el('strong', undefined, search.value.trim() ? '没有找到账号' : '暂无账号'), el('p', 'bm-muted', search.value.trim() ? '换个关键词再试试' : '在主窗口添加账号后即可在此复制'));
      list.append(box);
      return;
    }
    for (const row of rows) {
      const card = el('div', 'bm-card');
      card.setAttribute('role', 'listitem');
      const info = el('div', 'bm-info');
      info.append(el('b', 'bm-title', row.title || row.username), el('span', 'bm-user', row.username || '（无用户名）'));
      const actions = el('div', 'bm-actions');
      const userBtn = el('button', 'bm-copy', '复制账号');
      userBtn.type = 'button';
      userBtn.onclick = () => { void doCopy(userBtn, row.username, '账号'); };
      const passBtn = el('button', 'bm-copy', '复制密码');
      passBtn.type = 'button';
      passBtn.onclick = () => {
        if (passBtn.disabled) return;
        passBtn.disabled = true;
        void (async () => {
          try {
            const entry = await client.call<{ password: string }>('get', { id: row.id });
            await doCopy(passBtn, entry.password, '密码');
          } catch {
            toast.textContent = '读取密码失败，请重试';
          } finally {
            passBtn.disabled = false;
          }
        })();
      };
      actions.append(userBtn, passBtn);
      card.append(info, actions);
      list.append(card);
    }
    if (total > rows.length) {
      list.append(el('div', 'bm-more', `另有 ${total - rows.length} 条未显示，输入关键词缩小范围`));
    }
  }

  async function doCopy(btn: HTMLButtonElement, value: string, what: string) {
    const ok = await writeClipboard(value);
    toast.textContent = ok ? `已复制${what}，按 Ctrl+V 粘贴` : '复制失败，请重试';
    if (!ok || !btn.isConnected) return;
    const prev = copyTimers.get(btn);
    if (prev) clearTimeout(prev);
    if (!btn.dataset.label) btn.dataset.label = btn.textContent || '';
    btn.textContent = '已复制';
    btn.classList.add('is-copied');
    copyTimers.set(btn, setTimeout(() => {
      btn.textContent = btn.dataset.label || '';
      btn.classList.remove('is-copied');
      copyTimers.delete(btn);
    }, 1500));
  }

  async function loadList() {
    if (!collapsed()) return;
    const seq = ++loadSeq;
    try {
      const status = await client.call<{ state: string }>('status');
      if (seq !== loadSeq) return;
      if (status.state !== 'UNLOCKED') {
        unlocked = false; total = 0;
        renderLocked(); updateTab();
        return;
      }
      unlocked = true;
      const query = search.value.trim();
      const result = await client.call<RowPage>('list', { query, page: 1 });
      if (seq !== loadSeq) return;
      total = result.total;
      renderRows(result.rows);
      updateTab();
    } catch {
      if (seq !== loadSeq) return;
      renderLocked(); updateTab();
    }
  }

  // Do not steal OS focus from the target app's input when clicking buttons or the tab.
  shell.addEventListener('mousedown', e => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  });
  search.addEventListener('pointerdown', () => { void invoke('desktop_focus_search').catch(() => {}); });
  search.addEventListener('input', () => {
    if (!collapsed()) return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { void loadList(); }, 90);
  });
  closeBtn.onclick = closePanel;
  mainBtn.onclick = expandMain;
  tab.addEventListener('click', () => {
    if (Date.now() - lastDragEnd < 400) return;
    if (open) closePanel();
    else openPanel();
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && collapsed() && open) {
      e.preventDefault();
      closePanel();
    }
  });

  // Vertical drag on the slim tab; pointer capture handles release outside the tab.
  let pointerId: number | null = null;
  let startScreenY = 0;
  let lastScreenY = 0;
  let dragging = false;
  let lastDragEnd = 0;
  tab.addEventListener('pointerdown', e => {
    if (!collapsed() || e.button !== 0) return;
    pointerId = e.pointerId;
    startScreenY = e.screenY;
    lastScreenY = e.screenY;
    dragging = false;
  });
  tab.addEventListener('pointermove', e => {
    if (pointerId !== e.pointerId || !collapsed()) return;
    if (!dragging) {
      if (Math.abs(e.screenY - startScreenY) < 5) return;
      dragging = true;
      tab.dataset.dragging = 'true';
      try { tab.setPointerCapture(e.pointerId); } catch { /* Ignore capture failures. */ }
    }
    const deltaY = e.screenY - lastScreenY;
    lastScreenY = e.screenY;
    if (deltaY !== 0) {
      pending = pending.then(async () => {
        const offset = await invoke<number>('desktop_drag_bookmark', { deltaY, scale: window.devicePixelRatio });
        if (collapsed()) shell.style.setProperty('--bm-tab-offset', `${offset}px`);
      }).catch(() => {});
    }
  });
  const finishDrag = (e: PointerEvent, cancelled: boolean) => {
    if (pointerId !== e.pointerId) return;
    pointerId = null;
    if (dragging) {
      dragging = false;
      delete tab.dataset.dragging;
      try { tab.releasePointerCapture(e.pointerId); } catch { /* Ignore release failures. */ }
      if (!cancelled) {
        lastDragEnd = Date.now();
        pending = pending.then(() => invoke('desktop_save_bookmark_position')).catch(() => {});
      }
    }
  };
  tab.addEventListener('pointerup', e => finishDrag(e, false));
  tab.addEventListener('pointercancel', e => finishDrag(e, true));

  new MutationObserver(() => {
    if (collapsed()) return;
    revision++;
    open = false;
    search.blur();
    panel.hidden = true;
    shell.dataset.open = 'false';
    shell.style.setProperty('--bm-tab-offset', '0px');
    updateTab();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-desktop-mode'] });

  client.subscribe(event => {
    if (!collapsed()) return;
    if (event === 'collapsed') {
      revision++;
      open = false;
      panel.hidden = true;
      shell.dataset.open = 'false';
      shell.style.setProperty('--bm-tab-offset', '0px');
      search.value = '';
      toast.textContent = '';
      void loadList();
      syncScale();
    } else if (event === 'locked') {
      unlocked = false;
      total = 0;
      if (!panel.hidden) renderLocked();
      updateTab();
    }
  });

  updateTab();
  if (collapsed()) void loadList();

  // Keep native pixel sizing aligned with WebView2's actual CSS pixel ratio (HWND DPI can differ).
  const syncScale = () => {
    if (!collapsed() || open) return;
    const request = revision;
    pending = pending.then(async () => {
      if (request !== revision || !collapsed() || open) return;
      const offset = await invoke<number>('desktop_peek', { extended: false, scale: window.devicePixelRatio });
      if (!open && collapsed()) shell.style.setProperty('--bm-tab-offset', `${offset}px`);
    }).catch(() => {});
  };
  window.addEventListener('resize', syncScale);
  syncScale();
}
