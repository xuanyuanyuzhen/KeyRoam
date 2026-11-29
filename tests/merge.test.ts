import { describe, it, expect } from 'vitest';
import vector from './fixtures/v1.json';
import { prepareMerge, commitMerge, type VaultPayload } from '../packages/core/src/index';
const id = (n: number) => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;
const vault = (n: number): VaultPayload => ({ ...structuredClone(vector.payload), schemaVersion: 1, vaultId: id(n) });
describe('manual import semantics', () => {
  it('keeps missing local entries, adds new ones and does not multiply after repeated import', () => {
    const local = vault(1), source = vault(2);
    local.entries.push({ ...structuredClone(local.entries[0]!), id: id(10), title: 'Local only' });
    source.entries.push({ ...structuredClone(source.entries[0]!), id: id(11), title: 'New' });
    const imported = commitMerge(prepareMerge(local, source), {});
    expect(imported.entries.map(e => e.title)).toEqual(['虚构账号', 'Local only', 'New']);
    expect(commitMerge(prepareMerge(imported, source), {})).toEqual(imported);
    expect(imported.vaultId).toBe(local.vaultId);
  });
  it('keeps both with a source mapping and targets that copy on future changes', () => {
    const local = vault(1), source = vault(2); source.entries[0]!.password = 'Changed';
    const key = source.entries[0]!.id;
    const imported = commitMerge(prepareMerge(local, source), { [key]: 'keep-both' });
    expect(imported.entries).toHaveLength(2);
    expect(imported.entries[0]!.password).toBe(local.entries[0]!.password);
    for (let i = 0; i < 3; i++) expect(commitMerge(prepareMerge(imported, source), {})).toEqual(imported);
    source.entries[0]!.password = 'Changed again';
    const next = prepareMerge(imported, source);
    expect(next.conflicts[0]!.localId).toBe(imported.entries[1]!.id);
    const replaced = commitMerge(next, { [key]: 'use-incoming' });
    expect(replaced.entries[1]!.password).toBe('Changed again');
    expect(replaced.entries).toHaveLength(2);
  });
  it('refuses contradictory collision choices and makes one explicit replacement independent of source order', () => {
    const local = vault(1), source = vault(2), targetId = local.entries[0]!.id;
    source.entries[0]!.id = id(20); source.entries[0]!.password = 'First';
    source.entries.push({ ...structuredClone(source.entries[0]!), id: id(21), password: 'Second' });
    local.importAliases = source.entries.map(entry => ({ sourceVaultId: source.vaultId, sourceEntryId: entry.id, localEntryId: targetId }));
    const plan = prepareMerge(local, source);
    expect(() => commitMerge(plan, { [id(20)]: 'use-incoming', [id(21)]: 'use-incoming' })).toThrow('INVALID_FORMAT');
    expect(() => commitMerge(plan, { [id(20)]: 'use-incoming', [id(21)]: 'keep-local' })).toThrow('INVALID_FORMAT');
    const choices = { [id(20)]: 'use-incoming', [id(21)]: 'skip' } as const;
    const result = commitMerge(plan, choices);
    source.entries.reverse();
    expect(commitMerge(prepareMerge(local, source), choices)).toEqual(result);
    expect(result.entries[0]!.password).toBe('First');
    expect(result.entries).toHaveLength(1);
  });
  it('surfaces a matching source in a collision group so it is not silently overwritten', () => {
    const local = vault(1), source = vault(2), original = source.entries[0]!;
    source.entries.push({ ...structuredClone(original), id: id(21), password: 'Changed' });
    local.importAliases.push({ sourceVaultId: source.vaultId, sourceEntryId: id(21), localEntryId: original.id });
    const plan = prepareMerge(local, source);
    expect(plan.conflicts).toHaveLength(2);
    expect(() => commitMerge(plan, { [id(21)]: 'use-incoming' })).toThrow('INVALID_FORMAT');
  });
  it('does not apply source aliases and rejects incomplete plans without mutating the target', () => {
    const local = vault(1), source = vault(2), before = structuredClone(local);
    source.entries[0]!.password = 'Changed';
    source.importAliases = [{ sourceVaultId: id(40), sourceEntryId: id(41), localEntryId: source.entries[0]!.id }];
    const plan = prepareMerge(local, source);
    expect(() => commitMerge(plan, {})).toThrow('INVALID_FORMAT');
    expect(local).toEqual(before);
    const result = commitMerge(plan, { [source.entries[0]!.id]: 'keep-local' });
    expect(result.importAliases.some(a => a.sourceVaultId === id(40))).toBe(false);
  });
});
