import { fail, LIMITS, decodePayload, validatePayload, type VaultPayload } from '@keyroam/core';
export const HEADER_BYTES = 64;
export const KDF = Object.freeze({ memLimitKiB: 65536, opsLimit: 3, parallelism: 1, version: 19, keyBytes: 32 });
const magic = new TextEncoder().encode('KEYROAM\0');
export type Envelope = { bytes: Uint8Array<ArrayBuffer>; header: Uint8Array<ArrayBuffer>; salt: Uint8Array<ArrayBuffer>; nonce: Uint8Array<ArrayBuffer>; ciphertext: Uint8Array<ArrayBuffer> };
export function parseEnvelope(input: Uint8Array): Envelope {
  if (input.byteLength > LIMITS.file) fail('LIMIT_EXCEEDED');
  if (input.byteLength < HEADER_BYTES + 16) fail('INVALID_FORMAT');
  const bytes = new Uint8Array(input);
  const view = new DataView(bytes.buffer);
  if (!magic.every((byte, index) => bytes[index] === byte)) fail('INVALID_FORMAT');
  if (view.getUint16(8, true) !== 1) fail('UNSUPPORTED_VERSION');
  if (view.getUint16(10, true) !== HEADER_BYTES || bytes[12] !== 1 || bytes[13] !== 1 || view.getUint16(14, true) !== 0 || bytes.subarray(56, 64).some(n => n !== 0)) fail('INVALID_FORMAT');
  if (view.getUint32(16, true) !== KDF.memLimitKiB || view.getUint32(20, true) !== KDF.opsLimit) fail('LIMIT_EXCEEDED');
  if (view.getUint32(52, true) !== bytes.byteLength - HEADER_BYTES) fail('INVALID_FORMAT');
  return { bytes, header: bytes.subarray(0, 64), salt: bytes.slice(24, 40), nonce: bytes.slice(40, 52), ciphertext: bytes.subarray(64) };
}
export function createHeader(salt: Uint8Array, plaintextBytes: number): Uint8Array<ArrayBuffer> {
  if (salt.byteLength !== 16 || !Number.isSafeInteger(plaintextBytes) || plaintextBytes < 0) fail('INVALID_FORMAT');
  if (plaintextBytes + HEADER_BYTES + 16 > LIMITS.file) fail('LIMIT_EXCEEDED');
  const header = new Uint8Array(HEADER_BYTES);
  header.set(magic); const view = new DataView(header.buffer);
  view.setUint16(8, 1, true); view.setUint16(10, HEADER_BYTES, true);
  header[12] = 1; header[13] = 1;
  view.setUint32(16, KDF.memLimitKiB, true); view.setUint32(20, KDF.opsLimit, true);
  header.set(salt, 24); header.set(crypto.getRandomValues(new Uint8Array(12)), 40);
  view.setUint32(52, plaintextBytes + 16, true);
  return header;
}
export async function importKey(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.byteLength !== 32) fail('INVALID_FORMAT');
  const copy = new Uint8Array(raw);
  try { return await crypto.subtle.importKey('raw', copy, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']); }
  finally { copy.fill(0); }
}
export async function decryptEnvelope(envelope: Envelope, key: CryptoKey): Promise<VaultPayload> {
  let plaintext: Uint8Array<ArrayBuffer>;
  try {
    plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: envelope.nonce, additionalData: envelope.header, tagLength: 128 }, key, envelope.ciphertext));
  } catch { return fail('AUTH_FAILED'); }
  try { return decodePayload(plaintext); } finally { plaintext.fill(0); }
}
export async function encryptPayload(payload: VaultPayload, key: CryptoKey, salt: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const valid = validatePayload(payload);
  const plaintext = new TextEncoder().encode(JSON.stringify(valid));
  try {
    const header = createHeader(salt, plaintext.length);
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: header.subarray(40, 52), additionalData: header, tagLength: 128 }, key, plaintext));
    const out = new Uint8Array(HEADER_BYTES + ciphertext.length); out.set(header); out.set(ciphertext, HEADER_BYTES); return out;
  } finally { plaintext.fill(0); }
}
