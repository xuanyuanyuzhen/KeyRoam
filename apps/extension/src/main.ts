import { mountVault } from '@keyroam/ui/app';
import { ExtensionClient } from './client';
import '@keyroam/ui/style.css';

const root = document.querySelector<HTMLElement>('#app')!;
try {
  const result: unknown = await chrome.runtime.sendMessage({ type: 'runtime.status' });
  if (!result || typeof result !== 'object' || !('version' in result) || typeof result.version !== 'string') {
    throw new Error('INVALID_RESPONSE');
  }
  mountVault(root, new ExtensionClient(), 'extension', result.version);
} catch {
  root.textContent = '扩展后台未连接。请从扩展管理页重新加载 KeyRoam。';
}
