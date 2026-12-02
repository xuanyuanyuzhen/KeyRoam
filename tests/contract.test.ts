import { describe, it, expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import vector from './fixtures/v1.json';
import { decodePayload, strictJson, normalizeOrigin, validateMasterPassword, validatePayload, sameContent, LIMITS, type VaultPayload } from '../packages/core/src/index';
import { parseEnvelope, importKey, decryptEnvelope, encryptPayload } from '../packages/crypto/src/envelope';

const fromHex = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
const encode = (text: string) => new TextEncoder().encode(text);
const payload = () => structuredClone(vector.payload) as VaultPayload;
it('requires eight Unicode scalars for new master passwords and accepts legacy passwords on unlock', () => {
  expect(() => validateMasterPassword('123456🔑', true)).toThrow('INVALID_FORMAT');
  expect(() => validateMasterPassword('1234567🔑', true)).not.toThrow();
  expect(() => validateMasterPassword('short')).not.toThrow();
});
describe('v1 authenticated file contract', () => {
  it('reads the independent Python libargon2/OpenSSL full-file vector without changing fields', async () => {
    const parsed = parseEnvelope(fromHex(vector.fileHex));
    expect(Buffer.from(parsed.header).toString('hex')).toBe(vector.headerHex);
    expect(await decryptEnvelope(parsed, await importKey(fromHex(vector.keyHex)))).toEqual(vector.payload);
  });
  it('uses new nonces for repeated writes and decrypts without trimming or normalizing secrets', async () => {
    const key = await importKey(fromHex(vector.keyHex));
    const a = await encryptPayload(payload(), key, fromHex(vector.saltHex));
    const b = await encryptPayload(payload(), key, fromHex(vector.saltHex));
    expect(a).not.toEqual(b);
    expect(await decryptEnvelope(parseEnvelope(a), key)).toEqual(vector.payload);
    mkdirSync('output/contracts', { recursive: true });
    writeFileSync('output/contracts/generated-by-ts.keyroam', a);
  });
  it.each([24, 40, 64, fromHex(vector.fileHex).length - 1])('rejects authenticated byte tampering at offset %s', async offset => {
    const file = fromHex(vector.fileHex); file[offset]! ^= 1;
    await expect(decryptEnvelope(parseEnvelope(file), await importKey(fromHex(vector.keyHex)))).rejects.toThrow('AUTH_FAILED');
  });
  it('rejects the wrong key', async () => {
    await expect(decryptEnvelope(parseEnvelope(fromHex(vector.fileHex)), await importKey(new Uint8Array(32)))).rejects.toThrow('AUTH_FAILED');
  });
  it.each([0, 8, 10, 12, 13, 14, 16, 20, 52, 56])('rejects an unsupported structural/cost field at %s before KDF', offset => {
    const file = fromHex(vector.fileHex); file[offset]! ^= 128;
    expect(() => parseEnvelope(file)).toThrow();
  });
  it('rejects truncated, appended and oversized files before resource-intensive work', () => {
    const file = fromHex(vector.fileHex);
    expect(() => parseEnvelope(file.subarray(0, 63))).toThrow('INVALID_FORMAT');
    expect(() => parseEnvelope(file.subarray(0, file.length - 1))).toThrow('INVALID_FORMAT');
    const appended = new Uint8Array(file.length + 1); appended.set(file);
    expect(() => parseEnvelope(appended)).toThrow('INVALID_FORMAT');
    expect(() => parseEnvelope(new Uint8Array(LIMITS.file + 1))).toThrow('LIMIT_EXCEEDED');
  });
});
describe('strict payload parsing and identity', () => {
  it.each(['{"x":1,"x":2}', '{"x":1,"\\u0078":2}', '{"a":[{"id":1,"id":2}]}', '{"a":1,}', '[1,]', '01', '1e999', 'true false'])('rejects ambiguous or invalid JSON %s', text => {
    expect(() => strictJson(encode(text))).toThrow();
  });
  it('rejects invalid UTF-8, invalid Unicode scalars and unexpected fields', () => {
    expect(() => strictJson(new Uint8Array([0xff]))).toThrow('INVALID_FORMAT');
    const p = payload(); p.entries[0]!.password = '\ud800';
    expect(() => decodePayload(encode(JSON.stringify(p)))).toThrow('INVALID_FORMAT');
    expect(() => validatePayload({ ...payload(), ignored: true })).toThrow('INVALID_FORMAT');
    expect(() => validatePayload({ ...payload(), schemaVersion: 2 })).toThrow('UNSUPPORTED_VERSION');
  });
  it('bounds nesting, object width and raw string size before large allocations', () => {
    expect(() => strictJson(encode('['.repeat(18) + '0' + ']'.repeat(18)))).toThrow('LIMIT_EXCEEDED');
    expect(() => strictJson(encode(JSON.stringify(Object.fromEntries(Array.from({ length: 33 }, (_, i) => [String(i), i])))))).toThrow('LIMIT_EXCEEDED');
    const oversizedString = encode(JSON.stringify('x'.repeat(LIMITS.notes * 6 + 4)));
    expect(() => strictJson(oversizedString)).toThrow('LIMIT_EXCEEDED');
  });
  it('rejects duplicate entries, origins and alias source identities', () => {
    const p = payload(); p.entries.push(p.entries[0]!);
    expect(() => validatePayload(p)).toThrow('INVALID_FORMAT');
    const q = payload(); q.entries[0]!.sites.push(q.entries[0]!.sites[0]!);
    expect(() => validatePayload(q)).toThrow('INVALID_FORMAT');
    const r = payload(); const alias = { sourceVaultId: r.vaultId, sourceEntryId: r.entries[0]!.id, localEntryId: r.entries[0]!.id }; r.importAliases = [alias, alias];
    expect(() => validatePayload(r)).toThrow('INVALID_FORMAT');
  });
  it('preserves distinct source aliases pointing to one target for explicit collision handling', () => {
    const p = payload();
    p.importAliases = [
      { sourceVaultId: '33333333-3333-4333-8333-333333333333', sourceEntryId: '44444444-4444-4444-8444-444444444444', localEntryId: p.entries[0]!.id },
      { sourceVaultId: '33333333-3333-4333-8333-333333333333', sourceEntryId: '55555555-5555-4555-8555-555555555555', localEntryId: p.entries[0]!.id },
    ];
    expect(validatePayload(p).importAliases).toEqual(p.importAliases);
  });
  it('compares content independent of site order, identity and timestamps but includes credentials', () => {
    const a = payload().entries[0]!; const b = structuredClone(a); b.sites.reverse(); b.id = '33333333-3333-4333-8333-333333333333'; b.updatedAt = '2026-11-30T00:00:00.000Z';
    expect(sameContent(a, b)).toBe(true);
    b.password += ' '; expect(sameContent(a, b)).toBe(false);
  });
  it.each([
    ['https://LOGIN.example.test:443/a?b=c#d', 'https://login.example.test'],
    ['https://mail.example.test:8443/a', 'https://mail.example.test:8443'],
    ['https://例子.测试/a', 'https://xn--fsqu00a.xn--0zwm56d'],
    ['https://[::1]:8443/a', 'https://[::1]:8443'],
  ])('normalizes explicit HTTPS origins %s', (input, expected) => { expect(normalizeOrigin(input)).toBe(expected); });
  it.each(['http://example.test', 'https://user@example.test', 'https://@example.test', 'https://example.test./', 'https://*.example.test', 'https:\\example.test', 'https:example.test', ' chrome://settings', 'file:///tmp'])('rejects unsupported origins %s', input => {
    expect(() => normalizeOrigin(input)).toThrow('INVALID_FORMAT');
  });
});
