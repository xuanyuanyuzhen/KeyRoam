import { fail, normalizeOrigin, type Entry } from '@keyroam/core';
import { decryptEnvelope, type Envelope } from '@keyroam/crypto';

export type AccountRow = Pick<Entry, 'id' | 'title' | 'username' | 'sites' | 'updatedAt'> & { matched: boolean };
export type AccountPage = { rows: AccountRow[]; total: number; page: number; pageSize: number };
const pageSize = 24;
export type ReadRequest = { kind: 'verify' } | { kind: 'get'; id: string } |
  { kind: 'list'; query: string; origin: string | undefined; page: number | undefined; anchor: string | undefined };
export type ReadResult = AccountRow[] | AccountPage | Entry | null;
export type DirectoryReader = (envelope: Envelope, key: CryptoKey, request: ReadRequest) => Promise<ReadResult>;

// All hosts validate the entire file. Only the requested projection leaves this call.
export const readDirectory: DirectoryReader = async (envelope, key, request) => {
  const { entries } = await decryptEnvelope(envelope, key);
  if (request.kind === 'verify') return null;
  if (request.kind === 'get') {
    const entry = entries.find(e => e.id === request.id);
    if (!entry) fail('INVALID_FORMAT');
    return entry;
  }
  const { query, origin, page, anchor } = request;
  const normalized = origin ? normalizeOrigin(origin) : undefined;
  const q = query.toLocaleLowerCase();
  const contains = (value: string) => value.toLocaleLowerCase().includes(q);
  // Sort references in two groups. Only project the requested page, never cache the decrypted payload.
  const matches: Entry[] = [], others: Entry[] = [];
  for (const entry of entries) {
    if (q && !contains(entry.title) && !contains(entry.username) && !entry.sites.some(site => contains(site.origin))) continue;
    if (normalized && entry.sites.some(site => site.origin === normalized)) matches.push(entry);
    else others.push(entry);
  }
  const compare = (a: Entry, b: Entry) => a.title.localeCompare(b.title) || a.username.localeCompare(b.username) || a.id.localeCompare(b.id);
  matches.sort(compare);
  others.sort(compare);
  const total = matches.length + others.length;
  const ordered = matches.length ? matches.concat(others) : others;
  const index = anchor ? ordered.findIndex(entry => entry.id === anchor) : -1;
  const current = index >= 0 ? Math.floor(index / pageSize) + 1 : Math.min(page ?? 1, Math.max(1, Math.ceil(total / pageSize)));
  const start = page ? (current - 1) * pageSize : 0;
  const visible = page ? ordered.slice(start, start + pageSize) : ordered;
  const rows = visible.map(({ id, title, username, sites, updatedAt }, i) => ({ id, title, username, sites, updatedAt, matched: start + i < matches.length }));
  // The existing account chooser and unpaged API still require the complete summary array.
  return page ? { rows, total, page: current, pageSize } : rows;
};
