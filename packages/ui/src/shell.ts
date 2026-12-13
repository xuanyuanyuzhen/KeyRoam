import type { RuntimeStatus } from '@keyroam/core';

function icon(path: string) {
  return `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
}

export function mountShell(root: HTMLElement, status: RuntimeStatus) {
  const html = document.documentElement;
  html.dataset.platform = status.platform;
  const desktop = status.platform === 'desktop';
  root.classList.toggle('desktop-app', desktop);
  const brand = '<span class="brand-mark" aria-hidden="true">K</span>KeyRoam';
  const controls = '<div class="controls"><button class="theme" type="button"></button><button class="motion" type="button"></button></div>';
  root.innerHTML = desktop ? `
    <aside class="desktop-sidebar" aria-label="主导航">
      <div class="desktop-brand">${brand}</div>
      <nav class="desktop-nav" aria-label="页面">
        <button class="nav-vault" type="button">${icon('M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 8h2M3 16h2M16 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM13 9V7m0 8v2')}密码库</button>
        <button class="nav-settings" type="button" hidden>${icon('M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z')}设置</button>
      </nav>
      <div class="sidebar-bottom">
        <p class="vault-state" role="status">正在读取密码库…</p>
        <button class="nav-lock" type="button" hidden>${icon('M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3')}锁定</button>
        ${controls}
      </div>
    </aside>
    <div class="desktop-content"><main></main></div>` : `
    <div class="ambient" aria-hidden="true"></div>
    <header><span class="brand">${brand}</span>${controls}</header><main></main>`;
  const theme = root.querySelector<HTMLButtonElement>('.theme')!;
  const motion = root.querySelector<HTMLButtonElement>('.motion')!;
  const sync = () => {
    theme.textContent = html.dataset.theme === 'light' ? '切换到深色' : '切换到浅色';
    motion.textContent = html.dataset.motion === 'off' ? '开启流光' : '关闭流光';
    motion.setAttribute('aria-pressed', String(html.dataset.motion !== 'off'));
  };
  html.dataset.theme = localStorage.getItem('theme') === 'light' ? 'light' : 'dark';
  html.dataset.motion = localStorage.getItem('motion') === 'off' ? 'off' : 'on';
  sync();
  theme.onclick = () => {
    html.dataset.theme = html.dataset.theme === 'light' ? 'dark' : 'light';
    sync(); localStorage.setItem('theme', html.dataset.theme);
  };
  motion.onclick = () => {
    html.dataset.motion = html.dataset.motion === 'off' ? 'on' : 'off';
    sync(); localStorage.setItem('motion', html.dataset.motion);
  };
  const visibility = () => { html.dataset.hidden = String(document.hidden); };
  visibility();
  document.addEventListener('visibilitychange', visibility);
}
