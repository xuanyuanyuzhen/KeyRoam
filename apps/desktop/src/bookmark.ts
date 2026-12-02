import { invoke } from '@tauri-apps/api/core';

export function mountBookmark() {
  const bookmark = document.createElement('button');
  bookmark.className = 'desktop-bookmark';
  bookmark.type = 'button';
  bookmark.setAttribute('aria-label', '展开 KeyRoam');
  const ribbon = document.createElement('span');
  ribbon.className = 'bookmark-ribbon';
  const suffix = document.createElement('span');
  suffix.className = 'bookmark-suffix';
  suffix.textContent = 'ey';
  ribbon.append('K', suffix);
  bookmark.append(ribbon);
  document.body.append(bookmark);

  let revision = 0;
  let pending = Promise.resolve();
  const collapsed = () => document.documentElement.dataset.desktopMode === 'bookmark';
  const peek = (extended: boolean) => {
    const request = ++revision;
    if (!collapsed()) return;
    bookmark.dataset.extended = String(extended);
    // Reserve the drawing area on entry. Release it after the ribbon slides back.
    const transitions = extended ? [] : ribbon.getAnimations({ subtree: true });
    void Promise.allSettled(transitions.map(t => t.finished)).then(() => {
      pending = pending.then(async () => {
        if (request !== revision || !collapsed()) return;
        await invoke('desktop_peek', { extended });
      }).catch(() => {
        if (request === revision) bookmark.dataset.extended = 'false';
      });
    });
  };
  bookmark.addEventListener('pointerenter', () => peek(true));
  bookmark.addEventListener('pointerleave', () => peek(bookmark.matches(':focus-visible')));
  bookmark.addEventListener('focus', () => { if (bookmark.matches(':focus-visible')) peek(true); });
  bookmark.addEventListener('blur', () => peek(bookmark.matches(':hover')));
  window.addEventListener('blur', () => peek(false));
  document.addEventListener('visibilitychange', () => { if (document.hidden) peek(false); });
  bookmark.addEventListener('click', () => {
    revision++;
    void pending.then(() => invoke('desktop_expand')).catch(() => peek(false));
  });
  new MutationObserver(() => {
    revision++;
    bookmark.dataset.extended = 'false';
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-desktop-mode'] });
}
