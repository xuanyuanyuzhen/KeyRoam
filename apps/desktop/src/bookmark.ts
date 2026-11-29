import { invoke } from '@tauri-apps/api/core';

export function mountBookmark() {
  const bookmark = document.createElement('button');
  bookmark.className = 'desktop-bookmark'; bookmark.type = 'button';
  bookmark.setAttribute('aria-label', '展开 KeyRoam');
  bookmark.textContent = 'K';
  document.body.append(bookmark);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wanted = false, revision = 0, pending = Promise.resolve();
  const collapsed = () => document.documentElement.dataset.desktopMode === 'bookmark';
  const peek = (extended: boolean) => {
    clearTimeout(timer); wanted = extended; const current = ++revision;
    pending = pending.then(async () => {
      if (current !== revision || !collapsed()) return;
      const applied = await invoke<boolean>('desktop_peek', { extended });
      if (current !== revision || !collapsed()) return;
      bookmark.dataset.extended = String(applied);
      bookmark.textContent = applied ? 'Key' : 'K';
    }).catch(() => {
      // Keep the entry clickable if the OS refuses a resize; clicking still opens the main window.
      bookmark.dataset.extended = 'false'; bookmark.textContent = 'K';
    });
  };
  bookmark.addEventListener('pointerenter', () => {
    clearTimeout(timer);
    timer = setTimeout(() => peek(true), 500);
  });
  bookmark.addEventListener('pointerleave', () => peek(false));
  bookmark.addEventListener('focus', () => { if (bookmark.matches(':focus-visible')) peek(true); });
  window.addEventListener('blur', () => { if (wanted) peek(false); else clearTimeout(timer); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) peek(false); });
  bookmark.addEventListener('click', () => {
    clearTimeout(timer); revision++; wanted = false;
    void pending.then(() => invoke('desktop_expand')).catch(() => { bookmark.textContent = 'K'; });
  });
  new MutationObserver(() => {
    clearTimeout(timer); revision++; wanted = false;
    bookmark.dataset.extended = 'false'; bookmark.textContent = 'K';
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-desktop-mode'] });
}
