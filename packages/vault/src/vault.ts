import { DEFAULT_LOCK_MINUTES, NEVER_LOCK_MINUTES, validLockMinutes, VaultError, fail, validateEntry, prepareMerge, commitMerge, normalizeOrigin, type EncryptedStore, type Entry, type VaultPayload, type ImportPreview, type ConflictChoice } from '@keyroam/core';
import { parseEnvelope, importKey, encryptPayload, decryptEnvelope, type Envelope } from '@keyroam/crypto';
import { expired, expiresAt, sampleClock, type Clock, type Deadline } from './clock';

export type KdfKind = 'create' | 'unlock' | 'rekey' | 'import' | 'recover';
export type VaultStatus = { state: 'EMPTY' | 'LOCKED' | 'UNLOCKING' | 'UNLOCKED' | 'RECOVERY_REQUIRED'; generation: string; revision: string | null; lockMinutes: number };
export type KdfTicket = { id: string; kind: KdfKind; salt: Uint8Array<ArrayBuffer>; revision: string | null };
export type EntryDraft = Pick<Entry, 'title' | 'username' | 'password' | 'notes' | 'sites'> & { id?: string };
export type SessionRecord = { key: number[]; revision: string; generation: string; deadline: Deadline };
type Session = { key: CryptoKey; raw: Uint8Array<ArrayBuffer>; revision: string; salt: Uint8Array<ArrayBuffer>; deadline: Deadline };
type Pending = KdfTicket & { generation: string; envelope?: Envelope; recoveryToken?: string };
type Plan = { preview: ImportPreview; merge: ReturnType<typeof prepareMerge> };

// Plaintext exists only during a command or a confirmed import preview; it is not a persistent list cache.
export class Vault {
  private generation: string = crypto.randomUUID();
  private session: Session | undefined;
  private pending: Pending | undefined;
  private plan: Plan | undefined;
  private writing = false;
  private minutes = DEFAULT_LOCK_MINUTES;
  constructor(readonly store: EncryptedStore, private now: () => Clock = sampleClock) {}
  identity() { return this.generation; }
  requireSession(generation?: string) { this.guard(generation); return this.generation; }
  sessionExpiresAt() { return this.session ? expiresAt(this.guard().deadline) : null; }

  lock() {
    this.session?.raw.fill(0);
    this.session = undefined; this.pending = undefined; this.plan = undefined;
    this.generation = crypto.randomUUID();
  }
  private guard(generation = this.generation): Session {
    const s = this.session;
    if (!s || generation !== this.generation) fail('LOCKED');
    const now = this.now();
    if (expired(s.deadline, now)) { this.lock(); fail('EXPIRED'); }
    s.deadline.last = now;
    return s;
  }
  touch() {
    const s = this.guard();
    s.deadline.start = s.deadline.last;
  }
  setLockMinutes(minutes: unknown) {
    if (!validLockMinutes(minutes)) fail('INVALID_FORMAT');
    const s = this.guard(); this.minutes = minutes;
    s.deadline = { start: s.deadline.last, last: s.deadline.last, duration: minutes * 60000 };
  }
  configureLockMinutes(minutes: number) {
    if (!validLockMinutes(minutes)) fail('INVALID_FORMAT');
    this.minutes = minutes;
  }
  async status(): Promise<VaultStatus> {
    try { if (this.session) this.guard(); } catch { /* A failed clock check has already locked the session. */ }
    const generation = this.generation;
    const base = { generation, lockMinutes: this.minutes };
    if (this.pending) return { ...base, revision: this.pending.revision, state: 'UNLOCKING' };
    try {
      const snapshot = await this.store.read();
      if (generation !== this.generation) return this.status();
      if (snapshot) parseEnvelope(snapshot.bytes);
      if (this.session && snapshot?.revision !== this.session.revision) { this.lock(); return this.status(); }
      return { ...base, revision: snapshot?.revision ?? null, state: this.pending ? 'UNLOCKING' : this.session ? 'UNLOCKED' : snapshot ? 'LOCKED' : 'EMPTY' };
    } catch (error) {
      if (error instanceof VaultError && ['INVALID_FORMAT', 'CORRUPT_STORE', 'LIMIT_EXCEEDED', 'UNSUPPORTED_VERSION'].includes(error.code)) { this.lock(); return { ...base, generation: this.generation, revision: null, state: 'RECOVERY_REQUIRED' }; }
      throw error;
    }
  }
  cancelKdf(id?: string) { if (!id || this.pending?.id === id) this.pending = undefined; }
  cancelImport() { this.plan = undefined; }
  importDetails(planId: string) {
    this.guard();
    const plan = this.plan;
    if (!plan || plan.preview.planId !== planId || plan.preview.sessionGeneration !== this.generation || plan.preview.targetRevision !== this.session?.revision) fail('STALE_PLAN');
    if (!plan.merge.conflicts.length) return [];
    const localById = new Map(plan.merge.target.entries.map(entry => [entry.id, entry]));
    const incomingById = new Map(plan.merge.actions.map(action => [action.source.id, action.source]));
    return plan.merge.conflicts.map(conflict => ({
      ...conflict,
      local: structuredClone(localById.get(conflict.localId)!),
      incoming: structuredClone(incomingById.get(conflict.sourceId)!),
    }));
  }
  async beginKdf(kind: KdfKind, source?: Uint8Array): Promise<KdfTicket> {
    if (this.pending || this.writing) fail('BUSY');
    if (!['create', 'unlock', 'rekey', 'import', 'recover'].includes(kind)) fail('INVALID_FORMAT');
    if (kind === 'rekey' || kind === 'import') this.guard();
    else if (this.session) fail('BUSY');
    const pending: Pending = { id: crypto.randomUUID(), kind, salt: new Uint8Array(16), revision: null, generation: this.generation };
    this.pending = pending;
    try {
      if (kind === 'recover') pending.recoveryToken = await this.store.recoveryToken();
      const snapshot = kind === 'recover' ? await this.store.backup() : await this.store.read();
      if (this.pending !== pending || pending.generation !== this.generation) fail('CANCELLED');
      if (kind === 'create' ? snapshot !== null : snapshot === null) fail('STALE_REVISION');
      if ((kind === 'rekey' || kind === 'import') && snapshot?.revision !== this.guard().revision) fail('STALE_REVISION');
      pending.revision = snapshot?.revision ?? null;
      if (kind === 'unlock' || kind === 'import' || kind === 'recover') {
        if (kind === 'import' && !source) fail('INVALID_FORMAT');
        pending.envelope = parseEnvelope(kind === 'import' ? source! : snapshot!.bytes);
        pending.salt = pending.envelope.salt;
      } else pending.salt = crypto.getRandomValues(new Uint8Array(16));
      return { id: pending.id, kind, revision: pending.revision, salt: new Uint8Array(pending.salt) };
    } catch (error) { if (this.pending === pending) this.pending = undefined; throw error; }
  }
  private checkPending(p: Pending) {
    if (this.pending !== p || this.generation !== p.generation) fail('CANCELLED');
    if (p.kind === 'rekey' || p.kind === 'import') this.guard(p.generation);
  }
  private establish(key: CryptoKey, raw: Uint8Array, salt: Uint8Array, revision: string) {
    this.session?.raw.fill(0);
    this.generation = crypto.randomUUID();
    const now = this.now();
    this.session = { key, raw: new Uint8Array(raw), salt: new Uint8Array(salt), revision, deadline: { start: now, last: now, duration: this.minutes * 60000 } };
    this.plan = undefined;
  }
  async finishKdf(id: string, raw: Uint8Array): Promise<ImportPreview | null> {
    const p = this.pending;
    let ownsWrite = false;
    try {
      if (!p || p.id !== id) fail('CANCELLED');
      if (this.writing) fail('BUSY');
      this.checkPending(p); this.writing = true; ownsWrite = true;
      const key = await importKey(raw); this.checkPending(p);
      if (p.kind === 'import') {
        const source = await decryptEnvelope(p.envelope!, key); this.checkPending(p);
        const target = await this.readPayload(this.guard()); this.checkPending(p);
        if (this.guard().revision !== p.revision) fail('STALE_REVISION');
        const sourceDigest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', p.envelope!.bytes)), b => b.toString(16).padStart(2, '0')).join('');
        this.checkPending(p);
        const merge = prepareMerge(target, source);
        const preview: ImportPreview = { planId: crypto.randomUUID(), targetRevision: p.revision!, sessionGeneration: this.generation, sourceVaultId: source.vaultId, sourceDigest, added: merge.added, skipped: merge.skipped, conflicts: structuredClone(merge.conflicts) };
        this.plan = { preview, merge }; return structuredClone(preview);
      }
      let payload: VaultPayload;
      if (p.kind === 'create') payload = { schemaVersion: 1, vaultId: crypto.randomUUID(), entries: [], importAliases: [] };
      else if (p.kind === 'unlock' || p.kind === 'recover') payload = await decryptEnvelope(p.envelope!, key);
      else payload = await this.readPayload(this.guard());
      this.checkPending(p);
      let revision = p.revision;
      if (p.kind === 'recover') {
        revision = (await this.store.recover(p.recoveryToken!, p.revision!)).revision;
      } else if (p.kind !== 'unlock') {
        const bytes = await encryptPayload(payload, key, p.salt); this.checkPending(p);
        revision = (await this.store.commit(p.revision, bytes)).revision;
      } else if ((await this.store.read())?.revision !== p.revision) fail('STALE_REVISION');
      this.checkPending(p);
      this.establish(key, raw, p.salt, revision!);
      return null;
    } finally {
      raw.fill(0);
      if (ownsWrite && this.pending === p) this.pending = undefined;
      // Only the operation that took the write slot may release it.
      if (ownsWrite) this.writing = false;
    }
  }
  private async readPayload(session: Session): Promise<VaultPayload> {
    const generation = this.generation;
    const snapshot = await this.store.read(); this.guard(generation);
    if (!snapshot || snapshot.revision !== session.revision) { this.plan = undefined; fail('STALE_REVISION'); }
    const payload = await decryptEnvelope(parseEnvelope(snapshot.bytes), session.key); this.guard(generation);
    return payload;
  }
  async list(query = '', origin?: string) {
    const s = this.guard(); const payload = await this.readPayload(s);
    const q = query.toLocaleLowerCase();
    const normalized = origin ? normalizeOrigin(origin) : undefined;
    return payload.entries.filter(e => [e.title, e.username, ...e.sites.map(site => site.origin)].some(v => v.toLocaleLowerCase().includes(q))).map(e => ({ id: e.id, title: e.title, username: e.username, sites: e.sites, updatedAt: e.updatedAt, matched: e.sites.some(site => site.origin === normalized) })).sort((a, b) => Number(b.matched) - Number(a.matched) || a.title.localeCompare(b.title) || a.username.localeCompare(b.username) || a.id.localeCompare(b.id));
  }
  async get(id: string) {
    const payload = await this.readPayload(this.guard());
    const entry = payload.entries.find(e => e.id === id);
    if (!entry) fail('INVALID_FORMAT');
    return entry;
  }
  private async write(expected: string, mutate: (payload: VaultPayload) => VaultPayload) {
    if (this.writing) fail('BUSY');
    const s = this.guard(), generation = this.generation;
    if (s.revision !== expected) fail('STALE_REVISION');
    this.writing = true;
    try {
      const payload = mutate(await this.readPayload(s)); this.guard(generation);
      const bytes = await encryptPayload(payload, s.key, s.salt); this.guard(generation);
      const next = await this.store.commit(expected, bytes); this.guard(generation);
      s.revision = next.revision; this.plan = undefined; this.touch();
      return next;
    } finally { this.writing = false; }
  }
  save(draft: EntryDraft, expected: string) {
    return this.write(expected, payload => {
      const previous = draft.id ? payload.entries.find(e => e.id === draft.id) : undefined;
      if (draft.id && !previous) fail('STALE_REVISION');
      const now = new Date().toISOString();
      const entry = validateEntry({ ...draft, title: draft.title.trim(), id: previous?.id ?? crypto.randomUUID(), createdAt: previous?.createdAt ?? now, updatedAt: now });
      if (previous) payload.entries[payload.entries.indexOf(previous)] = entry; else payload.entries.push(entry);
      return payload;
    });
  }
  delete(id: string, expected: string) {
    return this.write(expected, payload => {
      if (!payload.entries.some(e => e.id === id)) fail('INVALID_FORMAT');
      payload.entries = payload.entries.filter(e => e.id !== id);
      payload.importAliases = payload.importAliases.filter(alias => alias.localEntryId !== id);
      return payload;
    });
  }
  commitImport(planId: string, choices: Record<string, ConflictChoice>) {
    const plan = this.plan;
    this.guard();
    if (!plan || plan.preview.planId !== planId || plan.preview.sessionGeneration !== this.generation || plan.preview.targetRevision !== this.session?.revision) fail('STALE_PLAN');
    return this.write(plan.preview.targetRevision, () => commitMerge(plan.merge, choices));
  }
  async export() {
    const s = this.guard(), generation = this.generation;
    const snapshot = await this.store.read(); this.guard(generation);
    if (!snapshot || snapshot.revision !== s.revision) fail('STALE_REVISION');
    return snapshot.bytes;
  }
  async sealCandidate(id: string, origin: string, value: unknown) {
    const generation = this.requireSession(), s = this.guard();
    const nonce = crypto.getRandomValues(new Uint8Array(12)), aad = new TextEncoder().encode(`KeyRoam/candidate/v1/${generation}/${id}/${origin}`);
    const plaintext = new TextEncoder().encode(JSON.stringify(value));
    try { const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad }, s.key, plaintext)); this.guard(generation); return { cipher: Array.from(cipher), nonce: Array.from(nonce), generation }; }
    finally { plaintext.fill(0); }
  }
  async openCandidate(id: string, origin: string, sealed: { cipher: number[]; nonce: number[]; generation: string }): Promise<unknown> {
    const s = this.guard(sealed.generation), aad = new TextEncoder().encode(`KeyRoam/candidate/v1/${sealed.generation}/${id}/${origin}`);
    let plaintext: Uint8Array;
    try { plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(sealed.nonce), additionalData: aad }, s.key, new Uint8Array(sealed.cipher))); }
    catch { return fail('AUTH_FAILED'); }
    try { this.guard(sealed.generation); return JSON.parse(new TextDecoder().decode(plaintext)); }
    finally { plaintext.fill(0); }
  }
  sessionRecord(): SessionRecord | null {
    if (!this.session) return null;
    const s = this.guard();
    return { key: Array.from(s.raw), revision: s.revision, generation: this.generation, deadline: structuredClone(s.deadline) };
  }
  async restore(record: SessionRecord) {
    this.lock();
    const generation = this.generation;
    if (record.deadline.duration === 0 && this.minutes !== NEVER_LOCK_MINUTES) fail('EXPIRED');
    if (expired(record.deadline, this.now()) || record.key.length !== 32 || !record.key.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) fail('EXPIRED');
    const raw = new Uint8Array(record.key);
    try {
      const key = await importKey(raw);
      const snapshot = await this.store.read();
      if (!snapshot || snapshot.revision !== record.revision) fail('STALE_REVISION');
      const envelope = parseEnvelope(snapshot.bytes);
      await decryptEnvelope(envelope, key);
      if (this.generation !== generation || expired(record.deadline, this.now())) fail('EXPIRED');
      this.establish(key, raw, envelope.salt, snapshot.revision);
      this.generation = record.generation;
      this.session!.deadline = structuredClone(record.deadline);
      this.minutes = record.deadline.duration / 60000;
    } finally { raw.fill(0); }
  }
}
