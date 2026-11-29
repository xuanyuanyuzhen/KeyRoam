import { fail } from './errors';
import { LIMITS, validatePayload } from './model';

// JSON.parse alone silently accepts duplicate object keys. This bounded parser rejects them.
export function strictJson(bytes: Uint8Array): unknown {
  if (bytes.byteLength > LIMITS.file) fail('LIMIT_EXCEEDED');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return fail('INVALID_FORMAT'); }
  let at = 0;
  const ws = () => { while (/[\x20\t\r\n]/.test(text[at] ?? '\0')) at++; };
  const string = (): string => {
    const start = at++;
    while (at < text.length) {
      if (at - start > LIMITS.notes * 6 + 2) fail('LIMIT_EXCEEDED');
      const char = text[at++];
      if (char === '\\') { at++; continue; }
      if (char === '"') {
        try { return JSON.parse(text.slice(start, at)) as string; } catch { return fail('INVALID_FORMAT'); }
      }
    }
    return fail('INVALID_FORMAT');
  };
  const value = (depth: number): unknown => {
    if (depth > 16) fail('LIMIT_EXCEEDED');
    ws();
    if (text[at] === '"') return string();
    if (text[at] === '{') {
      at++; ws();
      const result = Object.create(null) as Record<string, unknown>;
      let fields = 0;
      if (text[at] === '}') { at++; return result; }
      for (;;) {
        ws(); if (text[at] !== '"') fail('INVALID_FORMAT');
        const key = string(); ws();
        if (++fields > 32) fail('LIMIT_EXCEEDED');
        if (Object.hasOwn(result, key) || text[at++] !== ':') fail('INVALID_FORMAT');
        result[key] = value(depth + 1); ws();
        const separator = text[at++];
        if (separator === '}') return result;
        if (separator !== ',') fail('INVALID_FORMAT');
      }
    }
    if (text[at] === '[') {
      at++; ws();
      const result: unknown[] = [];
      if (text[at] === ']') { at++; return result; }
      for (;;) {
        result.push(value(depth + 1)); ws();
        const separator = text[at++];
        if (separator === ']') return result;
        if (separator !== ',') fail('INVALID_FORMAT');
        if (result.length > LIMITS.aliases) fail('LIMIT_EXCEEDED');
      }
    }
    const token = /^(?:null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(at));
    if (!token) fail('INVALID_FORMAT');
    at += token[0].length;
    const result: unknown = JSON.parse(token[0]);
    if (typeof result === 'number' && !Number.isFinite(result)) fail('INVALID_FORMAT');
    return result;
  };
  const parsed = value(0); ws();
  if (at !== text.length) fail('INVALID_FORMAT');
  return parsed;
}
export const decodePayload = (bytes: Uint8Array) => validatePayload(strictJson(bytes));
