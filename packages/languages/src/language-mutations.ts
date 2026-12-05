import { randomUUID } from 'node:crypto';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { invalidateLanguageCache } from './cache.js';
import { LanguageOverrideCollection } from './collections/LanguageOverrideCollection.js';
import { LanguageMutationRevisionCollection } from './models/LanguageMutationRevision.js';
import { normalizeLocale } from './utils.js';

export type LanguageMutationScope =
  | { type: 'app' }
  | { type: 'tenant'; tenantId: string };

function scopeContext(scope: LanguageMutationScope): string {
  if (scope.type === 'app') return '__app__';
  if (
    scope.type !== 'tenant' ||
    !scope.tenantId ||
    scope.tenantId === '__app__'
  ) {
    throw new TypeError('Invalid language mutation scope');
  }
  return scope.tenantId;
}

async function database(options: SmrtClassOptions): Promise<DatabaseInterface> {
  return (await LanguageMutationRevisionCollection.create(options)).db;
}

async function ensureRevision(
  db: DatabaseInterface,
  scope: LanguageMutationScope,
  key: string,
  locale: string,
): Promise<void> {
  const id = randomUUID();
  const now = new Date().toISOString();
  await db.query(
    `INSERT INTO _smrt_language_mutation_revisions
     (id, slug, context, created_at, updated_at, key, locale, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (key, locale, context) DO NOTHING`,
    id,
    id,
    scopeContext(scope),
    now,
    now,
    key,
    normalizeLocale(locale),
    `pristine:${id}`,
  );
}

/** Capture at enqueue, never at writeback. This is a durable scope/key tombstone. */
export async function captureLanguageRevision(
  options: SmrtClassOptions,
  scope: LanguageMutationScope,
  key: string,
  locale: string,
): Promise<string> {
  const db = await database(options);
  await ensureRevision(db, scope, key, locale);
  const result = await db.query(
    'SELECT revision FROM _smrt_language_mutation_revisions WHERE key = ? AND locale = ? AND context = ?',
    key,
    normalizeLocale(locale),
    scopeContext(scope),
  );
  const revision = result.rows[0]?.revision;
  if (typeof revision !== 'string')
    throw new Error('Missing language revision');
  return revision;
}

/**
 * Snapshotless legacy work may adopt only a provably untouched revision.
 * Old UUID tokens have unknown history and are never rewritten to pristine.
 * Return this exact token to CAS; recapturing later could adopt a raced RESET.
 */
export async function capturePristineLanguageRevision(
  options: SmrtClassOptions,
  scope: LanguageMutationScope,
  key: string,
  locale: string,
): Promise<string | null> {
  const db = await database(options);
  await ensureRevision(db, scope, key, locale);
  const result = await db.query(
    'SELECT CAST(id AS TEXT) AS revision_id, revision FROM _smrt_language_mutation_revisions WHERE key = ? AND locale = ? AND context = ?',
    key,
    normalizeLocale(locale),
    scopeContext(scope),
  );
  const row = result.rows[0];
  return row && row.revision === `pristine:${String(row.revision_id)}`
    ? String(row.revision)
    : null;
}

/** All administrator mutations, including absent RESET, share this transaction. */
export async function withLanguageMutation<T>(
  options: SmrtClassOptions,
  scope: LanguageMutationScope,
  key: string,
  locale: string,
  fn: (db: DatabaseInterface) => Promise<T>,
): Promise<T> {
  const db = await database(options);
  if (!db.transaction)
    throw new Error('Language mutations require transactions');
  const result = await db.transaction(async (tx) => {
    await ensureRevision(tx, scope, key, locale);
    await tx.query(
      'UPDATE _smrt_language_mutation_revisions SET revision = ?, updated_at = ? WHERE key = ? AND locale = ? AND context = ?',
      randomUUID(),
      new Date().toISOString(),
      key,
      normalizeLocale(locale),
      scopeContext(scope),
    );
    return fn(tx);
  });
  invalidateLanguageCache(
    key,
    normalizeLocale(locale),
    scope.type === 'tenant' ? scope.tenantId : null,
    db,
  );
  return result;
}

export interface GeneratedLanguageMutation {
  key: string;
  locale: string;
  template: string;
  expectedRevision: string;
  expectedAppRevision?: string;
  sourceHash: string;
  aiModel: string | null;
}

/** Read the enqueue-time fence without claiming or initializing a revision. */
export async function areLanguageRevisionsCurrent(
  options: SmrtClassOptions,
  scope: LanguageMutationScope,
  input: Pick<
    GeneratedLanguageMutation,
    'key' | 'locale' | 'expectedRevision' | 'expectedAppRevision'
  >,
): Promise<boolean> {
  const db = await database(options);
  const context = scopeContext(scope);
  const { rows } = await db.query(
    'SELECT context, revision FROM _smrt_language_mutation_revisions WHERE key = ? AND locale = ? AND context IN (?, ?)',
    input.key,
    normalizeLocale(input.locale),
    context,
    '__app__',
  );
  return (
    rows.some(
      (row) =>
        row.context === context && row.revision === input.expectedRevision,
    ) &&
    (scope.type === 'app' ||
      rows.some(
        (row) =>
          row.context === '__app__' &&
          row.revision === input.expectedAppRevision,
      ))
  );
}

/** Claim revision and persist in one transaction; rollback retains the old token. */
export async function commitGeneratedLanguage(
  options: SmrtClassOptions,
  scope: LanguageMutationScope,
  input: GeneratedLanguageMutation,
): Promise<boolean> {
  const db = await database(options);
  if (!db.transaction)
    throw new Error('Language mutations require transactions');
  const result = await db.transaction(async (tx) => {
    if (scope.type === 'tenant') {
      if (!input.expectedAppRevision) return false;
      const app = await tx.query(
        'UPDATE _smrt_language_mutation_revisions SET updated_at = updated_at WHERE key = ? AND locale = ? AND context = ? AND revision = ? RETURNING id',
        input.key,
        normalizeLocale(input.locale),
        '__app__',
        input.expectedAppRevision,
      );
      if (app.rows.length !== 1) return false;
    }
    const claimed = await tx.query(
      `UPDATE _smrt_language_mutation_revisions SET revision = ?, updated_at = ?
       WHERE key = ? AND locale = ? AND context = ? AND revision = ? RETURNING id`,
      randomUUID(),
      new Date().toISOString(),
      input.key,
      normalizeLocale(input.locale),
      scopeContext(scope),
      input.expectedRevision,
    );
    if (claimed.rows.length !== 1) return false;
    const overrides = await LanguageOverrideCollection.create({ db: tx });
    const existing =
      scope.type === 'tenant'
        ? await overrides.getTenantOverride(
            input.key,
            input.locale,
            scope.tenantId,
          )
        : await overrides.getAppOverride(input.key, input.locale);
    // An exact entry is no longer a gap, even if generated by another job.
    if (
      existing ||
      (scope.type === 'tenant' &&
        (await overrides.getAppOverride(input.key, input.locale)))
    )
      return false;
    await overrides.create({
      key: input.key,
      locale: input.locale,
      tenantId: scope.type === 'tenant' ? scope.tenantId : null,
      template: input.template,
      auto_generated: true,
      source_hash: input.sourceHash,
      ai_model: input.aiModel,
      reviewed_at: null,
      reviewed_by: null,
    });
    return true;
  });
  if (result)
    invalidateLanguageCache(
      input.key,
      normalizeLocale(input.locale),
      scope.type === 'tenant' ? scope.tenantId : null,
      db,
    );
  return result;
}
