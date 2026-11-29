import { invoke } from '@tauri-apps/api/core';
import { mountVault } from '@keyroam/ui/app';
import { DesktopClient } from './client';
import '@keyroam/ui/style.css';
import './bookmark.css';

const root = document.querySelector<HTMLElement>('#app')!;
try {
  const version = await invoke<string>('runtime_version');
  mountVault(root, new DesktopClient(), 'desktop', version);
  const bookmark = document.createElement('button'); bookmark.className = 'desktop-bookmark';
  bookmark.type = 'button'; bookmark.setAttribute('aria-label', '展开 KeyRoam'); bookmark.title = '展开 KeyRoam';
  bookmark.textContent = 'K'; bookmark.addEventListener('click', () => void invoke('desktop_expand'));
  document.body.append(bookmark);
} catch {
  root.textContent = '桌面运行环境未连接，请通过 KeyRoam 应用打开。';
}
