import { invoke } from '@tauri-apps/api/core';
import { mountVault } from '@keyroam/ui/app';
import { DesktopClient } from './client';
import '@keyroam/ui/style.css';
import './desktop.css';
import './bookmark.css';
import { mountBookmark } from './bookmark';

const root = document.querySelector<HTMLElement>('#app')!;
try {
  const version = await invoke<string>('runtime_version');
  mountBookmark();
  mountVault(root, new DesktopClient(), 'desktop', version);
} catch {
  root.textContent = '桌面运行环境未连接，请通过 KeyRoam 应用打开。';
}
