import { fail, type ConflictChoice } from '@keyroam/core';
import type { Vault, KdfKind, EntryDraft } from './vault';

export type Command = { method: string; args?: Record<string, unknown> };
const text = (v: unknown): string => { if (typeof v !== 'string' || v.length > 8192) fail('INVALID_FORMAT'); return v; };
export async function dispatch(vault: Vault, command: Command): Promise<unknown> {
  const a = command.args ?? {};
  switch (command.method) {
    case 'status': return vault.status();
    case 'lock': vault.lock(); return null;
    case 'touch': vault.touch(); return null;
    case 'settings': vault.setLockMinutes(Number(a.minutes)); return null;
    case 'begin': return vault.beginKdf(text(a.kind) as KdfKind, a.source as Uint8Array | undefined);
    case 'finish': {
      if (!Array.isArray(a.key) || a.key.length !== 32 || !a.key.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) fail('INVALID_FORMAT');
      return vault.finishKdf(text(a.id), new Uint8Array(a.key));
    }
    case 'cancelKdf': vault.cancelKdf(text(a.id)); return null;
    case 'cancelImport': vault.cancelImport(); return null;
    case 'list': return vault.list(a.query === undefined ? '' : text(a.query), a.origin === undefined ? undefined : text(a.origin));
    case 'get': return vault.get(text(a.id));
    case 'save': return vault.save(a.draft as EntryDraft, text(a.revision));
    case 'delete': return vault.delete(text(a.id), text(a.revision));
    case 'commitImport': return vault.commitImport(text(a.id), a.choices as Record<string, ConflictChoice>);
    case 'importDetails': return vault.importDetails(text(a.id));
    case 'export': return vault.export();
    default: return fail('PERMISSION_DENIED');
  }
}
