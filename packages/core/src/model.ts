import { fail } from './errors';

export type SiteBinding = { origin: string; usernameOverride: string | null };
export type Entry = { id: string; title: string; username: string; password: string; notes: string; sites: SiteBinding[]; createdAt: string; updatedAt: string };
export type ImportAlias = { sourceVaultId: string; sourceEntryId: string; localEntryId: string };
export type VaultPayload = { schemaVersion: 1; vaultId: string; entries: Entry[]; importAliases: ImportAlias[] };
export const LIMITS = Object.freeze({ file: 32 * 1024 * 1024, entries: 10000, sites: 64, aliases: 40000, username: 4096, password: 4096, title: 1024, notes: 16384 });
const encoder = new TextEncoder();
export function validText(value: unknown, maxBytes: number, empty = false): string {
  if (typeof value !== 'string' || (!empty && !value.length) || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value)) fail('INVALID_FORMAT');
  if (value.length > maxBytes || encoder.encode(value).length > maxBytes) fail('LIMIT_EXCEEDED');
  return value;
}
export const MIN_MASTER_PASSWORD_LENGTH = 8;
export function validateMasterPassword(password: string, isNew = false) {
  validText(password, 1024);
  if (isNew && [...password].length < MIN_MASTER_PASSWORD_LENGTH) fail('INVALID_FORMAT');
}
export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) fail('INVALID_FORMAT');
  return value;
}
function time(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail('INVALID_FORMAT');
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf()) || date.toISOString() !== value) fail('INVALID_FORMAT');
  return value;
}
export function normalizeOrigin(value: string): string {
  validText(value, 8192);
  // Reject parser repairs (whitespace, backslashes, implicit scheme, authority credentials).
  if (!/^https:\/\/[^/\s\\?#]+(?:[/?#]|$)/i.test(value) || /[\s\\]/.test(value)) fail('INVALID_FORMAT');
  const authority = value.slice(8).split(/[/?#]/)[0]!;
  if (authority.includes('@') || authority.includes('*')) fail('INVALID_FORMAT');
  let url: URL;
  try { url = new URL(value); } catch { return fail('INVALID_FORMAT'); }
  if (url.protocol !== 'https:' || !url.hostname || url.hostname.endsWith('.') || url.username || url.password) fail('INVALID_FORMAT');
  return url.origin;
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail('INVALID_FORMAT');
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== keys.length || keys.some(key => !Object.hasOwn(record, key))) fail('INVALID_FORMAT');
  return record;
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value)) fail('INVALID_FORMAT');
  if (value.length > max) fail('LIMIT_EXCEEDED');
  return value;
}
export function validateEntry(value: unknown): Entry {
  const r = object(value, ['id', 'title', 'username', 'password', 'notes', 'sites', 'createdAt', 'updatedAt']);
  const origins = new Set<string>();
  const sites = list(r.sites, LIMITS.sites).map(item => {
    const s = object(item, ['origin', 'usernameOverride']);
    const origin = normalizeOrigin(validText(s.origin, 8192));
    if (origin !== s.origin || origins.has(origin)) fail('INVALID_FORMAT');
    origins.add(origin);
    return { origin, usernameOverride: s.usernameOverride === null ? null : validText(s.usernameOverride, LIMITS.username) };
  });
  const title = validText(r.title, LIMITS.title);
  if (!title.trim() || title !== title.trim()) fail('INVALID_FORMAT');
  return { id: uuid(r.id), title, username: validText(r.username, LIMITS.username), password: validText(r.password, LIMITS.password), notes: validText(r.notes, LIMITS.notes, true), sites, createdAt: time(r.createdAt), updatedAt: time(r.updatedAt) };
}
export function validatePayload(value: unknown): VaultPayload {
  if (value && typeof value === 'object' && 'schemaVersion' in value && value.schemaVersion !== 1) fail('UNSUPPORTED_VERSION');
  const r = object(value, ['schemaVersion', 'vaultId', 'entries', 'importAliases']);
  if (r.schemaVersion !== 1) fail('INVALID_FORMAT');
  const ids = new Set<string>();
  const entries = list(r.entries, LIMITS.entries).map(item => {
    const entry = validateEntry(item);
    if (ids.has(entry.id)) fail('INVALID_FORMAT');
    ids.add(entry.id); return entry;
  });
  const aliases = new Set<string>();
  const importAliases = list(r.importAliases, LIMITS.aliases).map(item => {
    const a = object(item, ['sourceVaultId', 'sourceEntryId', 'localEntryId']);
    const alias = { sourceVaultId: uuid(a.sourceVaultId), sourceEntryId: uuid(a.sourceEntryId), localEntryId: uuid(a.localEntryId) };
    const key = `${alias.sourceVaultId}/${alias.sourceEntryId}`;
    if (aliases.has(key)) fail('INVALID_FORMAT');
    aliases.add(key); return alias;
  });
  return { schemaVersion: 1, vaultId: uuid(r.vaultId), entries, importAliases };
}
export const contentKey = (e: Entry) => JSON.stringify([e.title, e.username, e.password, e.notes, [...e.sites].sort((a, b) => a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0).map(s => [s.origin, s.usernameOverride])]);
export const sameContent = (a: Entry, b: Entry) => contentKey(a) === contentKey(b);
