import type { RuntimeStatus } from '@keyroam/core';

export function mountShell(root: HTMLElement, status: RuntimeStatus) {
  document.documentElement.dataset.platform = status.platform;
  const desktop = status.platform === 'desktop';
  root.classList.toggle('desktop-app', desktop);
  root.innerHTML = desktop ? `
    <aside class="desktop-sidebar" aria-label="主导航">
      <div class="desktop-brand"><span class="brand-mark" aria-hidden="true">K</span><span>KeyRoam</span></div>
      <nav class="desktop-nav" aria-label="密码库操作">
        <button class="nav-vault" type="button" aria-current="page">密码库</button>
        <button class="nav-settings" type="button" hidden>设置</button>
      </nav>
      <div class="sidebar-bottom">
        <p class="vault-state" role="status">正在读取密码库…</p>
        <button class="nav-lock" type="button" hidden>锁定</button>
        <div class="controls"><button class="theme" type="button">切换到浅色</button><button class="motion" type="button" aria-pressed="true">关闭流光</button></div>
        <p class="sidebar-note">本机密码库</p>
      </div>
    </aside>
    <div class="desktop-content"><main></main></div>` : `
    <div class="ambient" aria-hidden="true"></div>
    <header><span class="brand">KeyRoam<span class="brand-dot">.</span></span><div class="controls"><button class="motion" type="button" aria-pressed="true">关闭流光</button><button class="theme" type="button">切换到浅色</button></div></header>
    <main><h1>开发预览</h1>
    <p class="intro">本地密码库 · 加密文件互通</p>
    <section class="glass" aria-labelledby="state-title"><h2 id="state-title">运行环境已连接</h2>
    <p class="runtime" role="status"></p><p>密码库功能正在开发，请勿输入真实账号或密码。</p></section></main>`;
  const runtime = root.querySelector('.runtime');
  if (runtime) runtime.textContent = `浏览器扩展 · ${status.version}`;
  const theme = root.querySelector<HTMLButtonElement>('.theme')!;
  theme.onclick = () => {
    const light = document.documentElement.dataset.theme !== 'light';
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    theme.textContent = light ? '切换到深色' : '切换到浅色';
  };
  const motion = root.querySelector<HTMLButtonElement>('.motion')!;
  motion.onclick = () => {
    const off = document.documentElement.dataset.motion !== 'off';
    document.documentElement.dataset.motion = off ? 'off' : 'on';
    motion.textContent = off ? '开启流光' : '关闭流光';
    motion.setAttribute('aria-pressed', String(!off));
  };
  document.addEventListener('visibilitychange', () => {
    document.documentElement.dataset.hidden = String(document.hidden);
  });
}
