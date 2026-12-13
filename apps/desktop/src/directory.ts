import { VaultError, type ErrorCode } from '@keyroam/core';
import { readDirectory, type DirectoryReader, type ReadResult } from '@keyroam/vault';

// Large authenticated documents create a short-lived object graph. Discard the entire
// worker after each read, rather than retaining its heap in the UI's WebView.
export class DesktopDirectory {
  private active = new Set<() => void>();
  cancel() { for (const stop of this.active) stop(); }
  readonly read: DirectoryReader = async (envelope, key, request) => {
    if (envelope.bytes.length < 256 * 1024) return readDirectory(envelope, key, request);
    const worker = new Worker(new URL('./directory.worker.ts', import.meta.url), { type: 'module' });
    let stop: () => void;
    try {
      return await new Promise<ReadResult>((resolve, reject) => {
        stop = () => { worker.terminate(); reject(new VaultError('CANCELLED')); };
        this.active.add(stop);
        worker.onmessage = ({ data }: MessageEvent<{ value: ReadResult } | { error: ErrorCode }>) => {
          if ('error' in data) reject(new VaultError(data.error));
          else resolve(data.value);
        };
        worker.onerror = worker.onmessageerror = () => reject(new VaultError('IO_FAILED'));
        // parseEnvelope made a private copy. Transfer that copy, never the store's snapshot.
        worker.postMessage({ envelope, key, request }, [envelope.bytes.buffer]);
      });
    } finally {
      this.active.delete(stop!);
      worker.terminate();
    }
  };
}
