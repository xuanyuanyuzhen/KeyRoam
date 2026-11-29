import { fail } from './errors';
import { contentKey, sameContent, validatePayload, type Entry, type VaultPayload } from './model';
import type { ConflictChoice, ImportConflict } from './contracts';

type Action = { source: Entry; targetId: string | null; same: boolean; requiresChoice: boolean; collision: boolean };
export type MergePlan = { target: VaultPayload; sourceVaultId: string; actions: Action[]; conflicts: ImportConflict[]; added: number; skipped: number };
const fields = ['title', 'username', 'password', 'notes', 'sites'] as const;
export function prepareMerge(targetInput: VaultPayload, sourceInput: VaultPayload): MergePlan {
  const target = validatePayload(targetInput), source = validatePayload(sourceInput);
  const byId = new Map(target.entries.map(entry => [entry.id, entry]));
  const byContent = new Map(target.entries.map(entry => [contentKey(entry), entry]));
  const addedContent = new Set<string>();
  const grouped = new Map<string, Action[]>();
  const aliases = new Map(target.importAliases.map(alias => [`${alias.sourceVaultId}/${alias.sourceEntryId}`, alias.localEntryId]));
  const actions: Action[] = [];
  const conflicts: ImportConflict[] = [];
  let added = 0, skipped = 0;
  // Stable traversal is only for presentation. Commit validates groups, never chooses a winner by order.
  for (const incoming of [...source.entries].sort((a, b) => a.id < b.id ? -1 : 1)) {
    const mapped = aliases.get(`${source.vaultId}/${incoming.id}`);
    const local = (mapped ? byId.get(mapped) : undefined) ?? byId.get(incoming.id) ?? byContent.get(contentKey(incoming));
    const same = !!local && sameContent(local, incoming);
    const action = { source: incoming, targetId: local?.id ?? null, same, requiresChoice: !!local && !same, collision: false };
    actions.push(action);
    if (local) { const group = grouped.get(local.id) ?? []; group.push(action); grouped.set(local.id, group); }
    if (!local) { const key = contentKey(incoming); if (!addedContent.has(key)) added++; else skipped++; addedContent.add(key); }
    else if (same) skipped++;
  }
  const collisions = new Set([...grouped].filter(([, group]) => group.some(a => !sameContent(a.source, group[0]!.source))).map(([id]) => id));
  for (const action of actions) {
    const local = action.targetId ? byId.get(action.targetId) : undefined;
    if (!local) continue;
    action.collision = collisions.has(local.id);
    if (action.collision && action.same) { action.requiresChoice = true; skipped--; }
    if (action.requiresChoice) {
      const incoming = action.source;
      const changedFields = fields.filter(field => field === 'sites' ? !sameContent({ ...local, title: incoming.title, username: incoming.username, password: incoming.password, notes: incoming.notes }, incoming) : local[field] !== incoming[field]);
      conflicts.push({ conflictId: incoming.id, sourceId: incoming.id, localId: local.id, targetGroupId: local.id, changedFields });
    }
  }
  return { target, sourceVaultId: source.vaultId, actions, conflicts, added, skipped };
}
export function commitMerge(plan: MergePlan, choices: Record<string, ConflictChoice>): VaultPayload {
  const conflictIds = new Set(plan.conflicts.map(conflict => conflict.conflictId));
  if (Object.keys(choices).length !== conflictIds.size || Object.keys(choices).some(id => !conflictIds.has(id))) fail('INVALID_FORMAT');
  const replacements = new Map<string, Entry>();
  for (const action of plan.actions) {
    if (!action.requiresChoice || !action.targetId) continue;
    const choice = choices[action.source.id];
    if (!['keep-local', 'use-incoming', 'keep-both', ...(action.collision ? ['skip'] : [])].includes(choice ?? '')) fail('INVALID_FORMAT');
    if (choice === 'use-incoming') {
      const previous = replacements.get(action.targetId);
      if (previous && !sameContent(previous, action.source)) fail('INVALID_FORMAT');
      replacements.set(action.targetId, action.source);
    }
  }
  // A source that matched/skipped or chose keep-local cannot silently be changed by a sibling replacement.
  for (const action of plan.actions) {
    if (!action.targetId || (action.requiresChoice && choices[action.source.id] !== 'keep-local')) continue;
    const replacement = replacements.get(action.targetId);
    const original = plan.target.entries.find(entry => entry.id === action.targetId)!;
    if (replacement && !sameContent(original, replacement)) fail('INVALID_FORMAT');
  }
  const result = structuredClone(plan.target);
  const byId = new Map(result.entries.map(entry => [entry.id, entry]));
  for (const [targetId, incoming] of replacements) {
    const local = byId.get(targetId)!;
    Object.assign(local, structuredClone(incoming), { id: targetId, createdAt: local.createdAt });
  }
  const byContent = new Map(result.entries.map(entry => [contentKey(entry), entry]));
  const aliases = new Map(result.importAliases.map(alias => [`${alias.sourceVaultId}/${alias.sourceEntryId}`, alias]));
  const bind = (sourceId: string, localId: string) => {
    const key = `${plan.sourceVaultId}/${sourceId}`;
    const existing = aliases.get(key);
    if (existing) existing.localEntryId = localId;
    else { const alias = { sourceVaultId: plan.sourceVaultId, sourceEntryId: sourceId, localEntryId: localId }; result.importAliases.push(alias); aliases.set(key, alias); }
  };
  for (const action of plan.actions) {
    const choice = action.requiresChoice ? choices[action.source.id] : 'keep-local';
    if (choice === 'skip') continue;
    let localId = action.targetId;
    if (!localId || choice === 'keep-both') {
      // Deduplicate equal incoming content as well as equal pre-existing local content.
      const equal = byContent.get(contentKey(action.source));
      if (equal) localId = equal.id;
      else {
        localId = action.targetId || byId.has(action.source.id) ? crypto.randomUUID() : action.source.id;
        const entry = { ...structuredClone(action.source), id: localId };
        result.entries.push(entry); byId.set(localId, entry); byContent.set(contentKey(entry), entry);
      }
    }
    bind(action.source.id, localId);
  }
  return validatePayload(result);
}
