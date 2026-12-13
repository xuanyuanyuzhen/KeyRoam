import { afterEach, expect, it, vi } from 'vitest';
import { DesktopDirectory } from '../apps/desktop/src/directory';
import { createHeader, importKey, parseEnvelope } from '../packages/crypto/src/envelope';

afterEach(() => vi.unstubAllGlobals());

it('cancels every active desktop read, preserves the store and allows a new read', async () => {
  const workers: FakeWorker[] = [];
  class FakeWorker {
    constructor() { workers.push(this); }
    terminate = vi.fn();
    onmessage?: (event: { data: { value: null } }) => void;
    onerror?: () => void;
    postMessage(data: unknown, transfer: Transferable[]) { structuredClone(data, { transfer }); }
  }
  vi.stubGlobal('Worker', FakeWorker);
  const stored = new Uint8Array(256 * 1024);
  stored.set(createHeader(new Uint8Array(16), stored.length - 64 - 16));
  const key = await importKey(new Uint8Array(32));
  const directory = new DesktopDirectory();
  const first = parseEnvelope(stored);
  const pending = Promise.allSettled([
    directory.read(first, key, { kind: 'verify' }),
    directory.read(parseEnvelope(stored), key, { kind: 'get', id: 'fixture' }),
  ]);
  expect(first.bytes.byteLength).toBe(0);
  expect(first.salt.byteLength).toBe(16);
  expect(stored.byteLength).toBe(256 * 1024);
  directory.cancel();
  expect(workers).toHaveLength(2);
  for (const worker of workers) expect(worker.terminate).toHaveBeenCalled();
  workers[0]!.onmessage!({ data: { value: null } });
  for (const result of await pending) expect(result).toMatchObject({ status: 'rejected', reason: { code: 'CANCELLED' } });

  const read = () => directory.read(parseEnvelope(stored), key, { kind: 'verify' });
  const failure = read();
  workers[2]!.onerror!();
  await expect(failure).rejects.toThrow('IO_FAILED');
  const retry = read();
  workers[3]!.onmessage!({ data: { value: null } });
  await expect(retry).resolves.toBeNull();
  directory.cancel();
  for (const worker of workers.slice(2)) expect(worker.terminate).toHaveBeenCalledTimes(1);
});
