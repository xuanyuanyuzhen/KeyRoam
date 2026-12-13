import { describe, expect, it } from 'vitest';
import { dispatch, readDirectory, Vault, type DirectoryReader, type AccountPage, type AccountRow } from '../packages/vault/src/index';
import { encryptPayload, importKey } from '../packages/crypto/src/envelope';
import type { EncryptedStore, VaultPayload } from '../packages/core/src/index';

const origin = 'https://example.test';
async function makeVault(reader?: DirectoryReader) {
  const time = '2026-12-13T00:00:00.000Z';
  const payload: VaultPayload = {
    schemaVersion: 1, vaultId: crypto.randomUUID(), importAliases: [],
    entries: Array.from({ length: 51 }, (_, i) => ({
      id: crypto.randomUUID(), title: 'Site ' + String(i).padStart(2, '0'), username: 'name-' + i,
      password: 'fixture', notes: 'fixture', createdAt: time, updatedAt: time,
      sites: i % 2 ? [{ origin, usernameOverride: null }] : [],
    })).reverse(),
  };
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const bytes = await encryptPayload(payload, await importKey(raw), new Uint8Array(16));
  const vault = new Vault({ read: async () => ({ revision: '1', bytes }) } as EncryptedStore, undefined, reader);
  const ticket = await vault.beginKdf('unlock');
  await vault.finishKdf(ticket.id, raw);
  return vault;
}

describe('account directory', () => {
  it('preserves match priority across page boundaries and returns only summaries', async () => {
    const vault = await makeVault();
    const list = (args: Record<string, unknown>) => dispatch(vault, { method: 'list', args: { origin, ...args } }) as Promise<AccountPage>;
    const first = await list({ page: 1 });
    const second = await list({ page: 2 });
    const last = await list({ page: 500 });
    expect([first.rows.length, second.rows.length, last.rows.length]).toEqual([24, 24, 3]);
    expect(last).toMatchObject({ page: 3, pageSize: 24, total: 51 });
    const rows = [...first.rows, ...second.rows, ...last.rows];
    expect(rows).toEqual(await vault.list('', origin));
    expect(rows.slice(0, 25).every(row => row.matched)).toBe(true);
    expect(rows.slice(25).every(row => !row.matched)).toBe(true);
    expect(rows[0]?.title).toBe('Site 01');
    expect(rows[25]?.title).toBe('Site 00');
    expect(Object.keys(rows[0]!).sort()).toEqual(['id', 'matched', 'sites', 'title', 'updatedAt', 'username']);
    expect(await list({ page: 1, anchor: rows[50]!.id })).toEqual(last);
    expect(await list({ page: 3, query: 'EXAMPLE.test' })).toMatchObject({ total: 25, page: 2 });
    expect(await list({ page: 2, query: 'missing' })).toMatchObject({ rows: [], total: 0, page: 1 });
    expect((await list({ page: 1, query: 'NAME-42' })).rows[0]?.title).toBe('Site 42');
    vault.lock();
    await expect(list({ page: 1 })).rejects.toThrow('LOCKED');
  });
  it('discards a completed page when its session locked during the read', async () => {
    let resume!: () => void, pending!: () => void;
    const wait = new Promise<void>(resolve => { resume = resolve; });
    const started = new Promise<void>(resolve => { pending = resolve; });
    const vault = await makeVault(async (envelope, key, request) => {
      const result = await readDirectory(envelope, key, request);
      if (request.kind === 'list') { pending(); await wait; }
      return result;
    });
    const page = vault.list('', origin, 1);
    await started;
    vault.lock();
    resume();
    await expect(page).rejects.toThrow('LOCKED');
  });
  it('keeps unpaged callers compatible and rejects malformed page numbers', async () => {
    const vault = await makeVault();
    const rows = await dispatch(vault, { method: 'list' }) as AccountRow[];
    expect(rows.length).toBe(51);
    for (const page of [0, -1, 1.1, '1', null, Infinity]) {
      await expect(dispatch(vault, { method: 'list', args: { page } })).rejects.toThrow('INVALID_FORMAT');
    }
  });
});
