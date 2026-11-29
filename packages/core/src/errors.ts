export type ErrorCode = 'INVALID_FORMAT' | 'UNSUPPORTED_VERSION' | 'LIMIT_EXCEEDED' | 'AUTH_FAILED' | 'LOCKED' | 'EXPIRED' | 'STALE_REVISION' | 'STALE_PLAN' | 'CANCELLED' | 'BUSY' | 'IO_FAILED' | 'QUOTA_EXCEEDED' | 'CORRUPT_STORE' | 'SITE_NOT_BOUND' | 'PERMISSION_DENIED' | 'DOCUMENT_CHANGED' | 'AMBIGUOUS_FIELDS' | 'UNSUPPORTED_PAGE';
export class VaultError extends Error {
  constructor(readonly code: ErrorCode) { super(code); this.name = 'VaultError'; }
}
export function fail(code: ErrorCode): never { throw new VaultError(code); }
