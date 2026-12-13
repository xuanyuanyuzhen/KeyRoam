import { VaultError } from '@keyroam/core';
import { readDirectory, type DirectoryReader } from '@keyroam/vault';

type Task = { envelope: Parameters<DirectoryReader>[0]; key: CryptoKey; request: Parameters<DirectoryReader>[2] };
self.onmessage = async ({ data }: MessageEvent<Task>) => {
  try {
    const value = await readDirectory(data.envelope, data.key, data.request);
    self.postMessage({ value });
  } catch (error) {
    self.postMessage({ error: error instanceof VaultError ? error.code : 'IO_FAILED' });
  }
};
