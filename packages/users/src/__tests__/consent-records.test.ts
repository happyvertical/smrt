import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ConsentRecord,
  ConsentRecordCollection,
  ConsentRecordError,
  ConsentRecordService,
  isConsentSequenceConflict,
  retryConsentSequenceConflict,
} from '../consent/index.js';

function transact<T>(
  db: DatabaseInterface,
  work: (tx: DatabaseInterface) => Promise<T>,
): Promise<T> {
  const run = db.transaction?.bind(db);
  if (!run) throw new Error('test database lacks transactions');
  return run(work);
}

describe('ConsentRecordService', () => {
  let db: DatabaseInterface;
  afterEach(async () => {
    await db?.close?.();
  });
  async function open() {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    return ConsentRecordService.create({ db, transaction: 'caller' });
  }
  const base = { tenantId: 't1', userId: 'u1', source: 'invitation' };

  it('requires a caller-owned executor', () => {
    expect(() => ConsentRecordService.create({} as never)).toThrow(
      /caller-owned/,
    );
  });

  it('appends versioned document answers and the latest wins', async () => {
    const svc = await open();
    const first = await svc.recordDocument({
      ...base,
      documentId: 'terms',
      version: '2026-01',
      textHash: 'abc123',
    });
    expect(first.sequence).toBe(1);
    expect(first.textHash).toBe('abc123');
    expect(first.recordedAt).toBeInstanceOf(Date);
    expect(
      (
        await svc.documentAcceptance({
          ...base,
          documentId: 'terms',
          version: '2026-01',
        })
      ).accepted,
    ).toBe(true);
    // A newer version needs re-acceptance.
    expect(
      (
        await svc.documentAcceptance({
          ...base,
          documentId: 'terms',
          version: '2026-02',
        })
      ).accepted,
    ).toBe(false);
    const second = await svc.recordDocument({
      ...base,
      documentId: 'terms',
      version: '2026-02',
    });
    expect(second.sequence).toBe(2);
    expect(
      (await svc.latestForDocument({ ...base, documentId: 'terms' }))?.version,
    ).toBe('2026-02');
    await svc.recordDocument({
      ...base,
      documentId: 'terms',
      version: '2026-02',
      value: 'revoked',
    });
    expect(
      (
        await svc.documentAcceptance({
          ...base,
          documentId: 'terms',
          version: '2026-02',
        })
      ).accepted,
    ).toBe(false);
    expect(
      (await svc.documentHistory({ ...base, documentId: 'terms' })).map(
        (r) => r.sequence,
      ),
    ).toEqual([1, 2, 3]);
    expect(
      await svc.latestForDocument({ ...base, documentId: 'privacy' }),
    ).toBeNull();
    // Another user has an independent sequence and answer.
    const other = await svc.recordDocument({
      ...base,
      userId: 'u2',
      documentId: 'terms',
      version: '2026-02',
    });
    expect(other.sequence).toBe(1);
  });

  it('keeps feature choices changeable with history per tenant', async () => {
    const svc = await open();
    expect(
      await svc.isFeatureGranted({ tenantId: 't1', featureId: 'ai-marking' }),
    ).toBe(false);
    await svc.recordFeature({
      ...base,
      featureId: 'ai-marking',
      version: 'v1',
      value: 'granted',
    });
    expect(
      await svc.isFeatureGranted({ tenantId: 't1', featureId: 'ai-marking' }),
    ).toBe(true);
    await svc.recordFeature({
      ...base,
      userId: 'u2',
      featureId: 'ai-marking',
      version: 'v1',
      value: 'declined',
      source: 'settings',
    });
    const latest = await svc.latestForFeature({
      tenantId: 't1',
      featureId: 'ai-marking',
    });
    expect([latest?.value, latest?.userId, latest?.sequence]).toEqual([
      'declined',
      'u2',
      2,
    ]);
    await svc.recordFeature({
      ...base,
      featureId: 'ai-marking',
      version: 'v1',
      value: 'granted',
    });
    expect(
      (
        await svc.featureHistory({ tenantId: 't1', featureId: 'ai-marking' })
      ).map((r) => r.value),
    ).toEqual(['granted', 'declined', 'granted']);
  });

  it('isolates tenants', async () => {
    const svc = await open();
    await svc.recordFeature({
      ...base,
      featureId: 'ai-marking',
      version: 'v1',
      value: 'granted',
    });
    await svc.recordDocument({ ...base, documentId: 'terms', version: 'v1' });
    expect(
      await svc.latestForFeature({ tenantId: 't2', featureId: 'ai-marking' }),
    ).toBeNull();
    expect(
      await svc.latestForDocument({
        tenantId: 't2',
        userId: 'u1',
        documentId: 'terms',
      }),
    ).toBeNull();
    const t2 = await svc.recordFeature({
      tenantId: 't2',
      userId: 'u1',
      source: 's',
      featureId: 'ai-marking',
      version: 'v1',
      value: 'declined',
    });
    expect(t2.sequence).toBe(1);
    expect(
      (await svc.latestForFeature({ tenantId: 't1', featureId: 'ai-marking' }))
        ?.value,
    ).toBe('granted');
    const rows = await (await ConsentRecordCollection.create({ db })).list({
      where: { tenantId: 't1' },
    });
    expect(rows.every((r) => r.tenantId === 't1')).toBe(true);
  });

  it('validates input', async () => {
    const svc = await open();
    const bad = [
      () => svc.recordDocument({ ...base, documentId: 'terms', version: '' }),
      () =>
        svc.recordDocument({
          ...base,
          tenantId: ' ',
          documentId: 'terms',
          version: 'v',
        }),
      () =>
        svc.recordDocument({
          ...base,
          documentId: 'terms',
          version: 'v',
          value: 'granted' as never,
        }),
      () =>
        svc.recordFeature({
          ...base,
          featureId: 'f',
          version: 'v',
          value: 'accepted' as never,
        }),
      () =>
        svc.recordDocument({
          ...base,
          documentId: 'terms',
          version: 'v',
          source: '',
        }),
    ];
    for (const run of bad)
      await expect(run()).rejects.toBeInstanceOf(ConsentRecordError);
  });

  it('refuses a different active tenant', async () => {
    const svc = await open();
    const { withTenant } = await import('@happyvertical/smrt-tenancy');
    await expect(
      withTenant({ tenantId: 'other' }, () =>
        svc.recordDocument({ ...base, documentId: 'terms', version: 'v' }),
      ),
    ).rejects.toMatchObject({ code: 'CONSENT_TENANT_MISMATCH' });
  });

  it('makes rows immutable', async () => {
    const svc = await open();
    const row = await svc.recordDocument({
      ...base,
      documentId: 'terms',
      version: 'v1',
    });
    row.version = 'tampered';
    await expect(row.save()).rejects.toThrow(/immutable/);
    await expect(row.delete()).rejects.toThrow(/cannot be deleted/);
    const collection = await ConsentRecordCollection.create({ db });
    const [stored] = await collection.list({ where: { tenantId: 't1' } });
    expect(stored.version).toBe('v1');
    await expect(
      new ConsentRecord({ db, tenantId: 't1' } as never).save(),
    ).rejects.toThrow(/Invalid consent record/);
  });

  it('refuses a duplicate sequence and retries the whole transaction', async () => {
    const svc = await open();
    const row = await svc.recordFeature({
      ...base,
      featureId: 'ai-marking',
      version: 'v1',
      value: 'granted',
    });
    const collection = await ConsentRecordCollection.create({ db });
    let conflict: unknown;
    try {
      await collection.create({
        tenantId: 't1',
        userId: 'u1',
        subjectKind: 'feature',
        subjectId: 'ai-marking',
        subjectKey: row.subjectKey,
        version: 'v1',
        value: 'declined',
        source: 's',
        sequence: row.sequence,
      });
    } catch (cause) {
      conflict = cause;
    }
    expect(isConsentSequenceConflict(conflict)).toBe(true);

    let attempts = 0;
    const result = await retryConsentSequenceConflict(async () => {
      attempts++;
      if (attempts < 3) throw conflict;
      return 'done';
    });
    expect([result, attempts]).toEqual(['done', 3]);
    attempts = 0;
    await expect(
      retryConsentSequenceConflict(async () => {
        attempts++;
        throw conflict;
      }),
    ).rejects.toBe(conflict);
    expect(attempts).toBe(3);
    attempts = 0;
    await expect(
      retryConsentSequenceConflict(async () => {
        attempts++;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(attempts).toBe(1);
  });

  it('commits and rolls back with the caller transaction', async () => {
    await open();
    await expect(
      transact(db, async (tx) => {
        const svc = ConsentRecordService.create({
          db: tx,
          transaction: 'caller',
        });
        await svc.recordDocuments([
          { ...base, documentId: 'terms', version: 'v1' },
          { ...base, documentId: 'privacy', version: 'v1' },
        ]);
        throw new Error('account creation failed');
      }),
    ).rejects.toThrow('account creation failed');
    const svc = ConsentRecordService.create({ db, transaction: 'caller' });
    expect(
      await svc.latestForDocument({ ...base, documentId: 'terms' }),
    ).toBeNull();
    await transact(db, async (tx) => {
      const inner = ConsentRecordService.create({
        db: tx,
        transaction: 'caller',
      });
      await inner.recordDocument({
        ...base,
        documentId: 'terms',
        version: 'v1',
      });
    });
    expect(
      (await svc.latestForDocument({ ...base, documentId: 'terms' }))?.sequence,
    ).toBe(1);
  });
});
