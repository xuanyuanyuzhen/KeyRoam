import type { ImportPreview } from '@keyroam/core';
export interface VaultApi {
  call<T = unknown>(method: string, args?: Record<string, unknown>): Promise<T>;
  derive(kind: 'create' | 'unlock' | 'rekey' | 'import' | 'recover', password: string, source?: Uint8Array<ArrayBuffer>): Promise<ImportPreview | null>;
  cancel(): void;
  onEvent(handler: (event: string) => void): void;
}
