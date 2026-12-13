export type ConflictChoice = 'keep-local' | 'use-incoming' | 'keep-both' | 'skip'; // skip is only for a multi-source collision group
export type ImportConflict = {
  conflictId: string; localId: string; sourceId: string; changedFields: string[];
  // A target group may accept at most one distinct incoming replacement content.
  targetGroupId: string;
};
export type ImportPreview = {
  planId: string; targetRevision: string; sessionGeneration: string;
  sourceVaultId: string; sourceDigest: string;
  added: number; skipped: number; conflicts: ImportConflict[];
};
export type Snapshot = { revision: string; bytes: Uint8Array<ArrayBuffer> };
export interface EncryptedStore {
  read(): Promise<Snapshot | null>;
  backup(): Promise<Snapshot | null>;
  recoveryToken(): Promise<string>;
  recover(currentToken: string, backupRevision: string): Promise<{ revision: string }>;
  commit(expectedRevision: string | null, bytes: Uint8Array<ArrayBuffer>): Promise<{ revision: string }>;
}
export const DEFAULT_LOCK_MINUTES = 15;
export const NEVER_LOCK_MINUTES = 0;
export function validLockMinutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= NEVER_LOCK_MINUTES && value <= 120;
}
