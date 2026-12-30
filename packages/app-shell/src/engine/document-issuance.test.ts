import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertDocumentIssuancePreserved,
  assertDocumentModelsMutable,
  assertDocumentRecordsMutable,
  documentIssuanceState,
  documentLedgerPresent,
  hasDocumentIssuanceHistory,
  isDocumentRecordLocked,
  issueDocument,
  lockDocumentIssuance,
  prepareDocumentIssuance,
  previewOfficialDocumentImport,
  readDocumentDraftAttempt,
  readDocumentDraftOrigin,
  readInvoiceDraftSource,
  readIssuedDocument,
  recordDocumentDraftOrigin,
  reserveOfficialDocumentImport,
} from './db/document-issuance.ts';
import type {
  DocumentIdentity,
  DocumentScope,
  IssuableDocumentDraft,
} from './document-issuance.ts';
import { defaultDocumentNumbering } from './document-numbering.ts';

const serverUrl = process.env.SMRT_TEST_POSTGRES_URL;
const backends = [
  'sqlite',
  'pglite',
  ...(serverUrl ? ['postgres'] : []),
] as const;

const money = (amountMinor: number) => ({
  amountMinor: String(amountMinor),
  currency: 'CAD',
  scale: 2,
});

function document(id: string, settings: Partial<IssuableDocumentDraft> = {}) {
  const identity: DocumentIdentity = {
    model: 'Invoice',
    modelStamp: 'invoices',
    recordId: id,
  };
  const draft: IssuableDocumentDraft = {
    kind: 'invoice',
    businessId: 'confirmed-business',
    revision: 'draft-revision',
    settingsRevision: 1,
    numbering: defaultDocumentNumbering('invoice'),
    allowManualNumber: true,
    header: {
      organization: 'Willow Creek Farm',
      organizationAddress: '123 Test Road',
      counterparty: 'Buyer',
      status: 'Draft',
      reference: 'legacy-number',
      date: '2026-03-10',
      dueDate: '2026-03-24',
    },
    lineModel: 'InvoiceLine',
    lines: [
      {
        id: `${id}-line`,
        subject: 'Synthetic produce',
        quantity: 2.5,
        unitPrice: money(400),
        amount: money(1000),
      },
    ],
    totals: { total: money(1000) },
    ...settings,
  };
  return { identity, draft };
}

function freshScope(): DocumentScope {
  return { tenantId: randomUUID(), appId: randomUUID() };
}

describe.each(backends)('document ledger on %s', (backend) => {
  let db: DatabaseInterface;
  let other: DatabaseInterface;
  let directory: string | undefined;
  const schema = `document_issue_${randomUUID().replaceAll('-', '')}`;

  const transaction = <T>(
    setup: (tx: DatabaseInterface) => Promise<T>,
    connection = db,
    targetSchema = schema,
  ) => {
    if (!connection.transaction)
      throw new Error('Expected database transaction support.');
    return connection.transaction(async (tx) => {
      if (backend === 'postgres')
        await tx.query(`SET LOCAL search_path TO "${targetSchema}"`);
      return setup(tx);
    });
  };

  beforeAll(async () => {
    if (backend === 'sqlite') {
      directory = mkdtempSync(join(tmpdir(), 'app-shell-issue-'));
      const options = {
        type: 'sqlite',
        url: join(directory, 'app.db'),
        cache: false,
      } as const;
      db = await getDatabase(options);
      other = await getDatabase(options);
    } else if (backend === 'postgres') {
      const options = {
        type: 'postgres',
        url: serverUrl,
        max: 1,
        cache: false,
      } as const;
      db = await getDatabase(options);
      other = await getDatabase(options);
      await db.query(`CREATE SCHEMA "${schema}"`);
    } else {
      db = await getDatabase({ type: 'pglite', cache: false });
      other = db;
    }
    const dialect = backend === 'sqlite' ? 'sqlite' : 'postgres';
    expect(await transaction((tx) => documentLedgerPresent(tx, dialect))).toBe(
      false,
    );
    await transaction(prepareDocumentIssuance);
    expect(await transaction((tx) => documentLedgerPresent(tx, dialect))).toBe(
      true,
    );
  });

  afterAll(async () => {
    if (db && backend === 'postgres')
      await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    if (other && other !== db) await other.close?.();
    await db?.close?.();
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  const issue = (
    scope: DocumentScope,
    { identity, draft }: ReturnType<typeof document>,
    options: {
      connection?: DatabaseInterface;
      officialNumber?: string;
      attemptId?: string;
      readDraft?: () => Promise<IssuableDocumentDraft>;
      authorize?: () => Promise<void>;
      failAfterIssue?: boolean;
      settingsRevision?: number;
    } = {},
  ) =>
    transaction(async (tx) => {
      const snapshot = await issueDocument(
        tx,
        {
          scope,
          identity,
          actorId: 'owner',
          expectedDraftRevision: draft.revision,
          expectedSettingsRevision:
            options.settingsRevision ?? draft.settingsRevision,
          attemptId: options.attemptId ?? randomUUID(),
          officialNumber: options.officialNumber,
        },
        {
          authorize: options.authorize ?? (async () => {}),
          readDraft: options.readDraft ?? (async () => draft),
        },
      );
      if (options.failAfterIssue)
        throw new Error('simulated failure after final write');
      return snapshot;
    }, options.connection);

  async function contend(
    scope: DocumentScope,
    winner: ReturnType<typeof document>,
    nextAttempt: (db: DatabaseInterface) => ReturnType<typeof issue>,
  ) {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const first = issue(scope, winner, {
      async readDraft() {
        entered.resolve();
        await release.promise;
        return winner.draft;
      },
    });
    await Promise.race([entered.promise, first]);
    const second = nextAttempt(other);
    const [, settled] = await Promise.all([
      // Let the second request arrive while the first transaction holds the lock.
      setTimeout(15).then(() => release.resolve()),
      Promise.allSettled([first, second]),
    ]);
    const [one, two] = settled;
    if (one.status === 'rejected') throw one.reason;
    if (backend !== 'sqlite') {
      if (two.status === 'rejected') throw two.reason;
      return [one.value, two.value];
    }
    // The SDK invalidates a libsql handle that encounters SQLITE_BUSY on
    // the writer lock. A second independent connection must retry its whole
    // transaction after the writer releases it, on a newly opened handle.
    expect(two.status).toBe('rejected');
    if (two.status !== 'rejected')
      throw new Error('Expected actual SQLite writer contention');
    let failure: unknown = two.reason;
    const causes = [];
    while (failure instanceof Error && causes.length < 8) {
      causes.push(failure.message);
      failure = failure.cause;
    }
    expect(causes.join(' ')).toMatch(/SQLITE_BUSY|database is locked/i);
    await other.close?.();
    other = await getDatabase({
      type: 'sqlite',
      url: join(directory as string, 'app.db'),
      cache: false,
    });
    return [one.value, await nextAttempt(other)];
  }

  it('serializes same-document issue and rechecks authority before returning the original snapshot', async () => {
    const scope = freshScope();
    const original = document('shared-draft');
    const [one, two] = await contend(scope, original, (connection) =>
      issue(scope, original, {
        connection,
        readDraft: unexpectedDraftRead,
      }),
    );
    expect(two).toEqual(JSON.parse(JSON.stringify(one)));
    expect(two.officialNumber).toBe('INV-0001');
    await expect(
      issue(scope, original, {
        async authorize() {
          throw new Error('access revoked');
        },
      }),
    ).rejects.toThrow('access revoked');
    const next = await issue(scope, document('another-draft'));
    expect(next.officialNumber).toBe('INV-0002');
  });

  it('allocates distinct numbers for two separate drafts racing in one series', async () => {
    const scope = freshScope();
    const [first, second] = await contend(scope, document('a'), (connection) =>
      issue(scope, document('b'), { connection }),
    );
    expect(new Set([first.officialNumber, second.officialNumber])).toEqual(
      new Set(['INV-0001', 'INV-0002']),
    );
  });

  it('rolls back a late app failure and a line constraint failure without spending a number', async () => {
    const scope = freshScope();
    const draft = document('a');
    await expect(issue(scope, draft, { failAfterIssue: true })).rejects.toThrow(
      'simulated failure',
    );
    expect(
      await transaction((tx) => readIssuedDocument(tx, scope, draft.identity)),
    ).toBeUndefined();
    expect((await issue(scope, draft)).officialNumber).toBe('INV-0001');
    const conflict = document('b', { lines: draft.draft.lines });
    await expect(issue(scope, conflict)).rejects.toThrow();
    expect(
      await transaction((tx) =>
        readIssuedDocument(tx, scope, conflict.identity),
      ),
    ).toBeUndefined();
    expect((await issue(scope, document('b'))).officialNumber).toBe('INV-0002');
  });

  it('preserves the original parties, line membership, audited issue date, and unknown tax', async () => {
    const scope = freshScope();
    const draft = document('a');
    const issued = await issue(scope, draft);
    draft.draft.header.organization = 'Changed';
    draft.draft.lines[0].subject = 'Changed';
    expect(issued.header).toMatchObject({
      organization: 'Willow Creek Farm',
      date: issued.issuedAt.slice(0, 10),
      draftDate: '2026-03-10',
      reference: 'INV-0001',
      sourceReference: 'legacy-number',
      status: 'Issued',
    });
    expect(issued).toMatchObject({
      actorId: 'owner',
      numberSource: 'automatic',
      tax: 'unknown',
    });
    expect(issued.totals.tax).toBeUndefined();
    const persisted = await transaction((tx) =>
      readIssuedDocument(tx, scope, draft.identity),
    );
    expect(persisted?.header.organization).toBe('Willow Creek Farm');
    expect(persisted?.lines[0].subject).toBe('Synthetic produce');
    const exactLine = { model: 'InvoiceLine', recordId: 'a-line' };
    expect(
      await transaction((tx) => isDocumentRecordLocked(tx, scope, exactLine)),
    ).toBe(true);
    expect(
      await transaction((tx) =>
        isDocumentRecordLocked(tx, freshScope(), exactLine),
      ),
    ).toBe(false);
    const zero = await issue(
      scope,
      document('with-zero-tax', {
        totals: { total: money(1000), tax: money(0) },
      }),
    );
    expect(zero.tax).toBe('stated');
    expect(zero.totals.tax).toEqual(money(0));
    expect(
      await transaction((tx) =>
        readIssuedDocument(
          tx,
          { ...scope, tenantId: randomUUID() },
          draft.identity,
        ),
      ),
    ).toBeUndefined();
    expect(
      await transaction((tx) =>
        readIssuedDocument(
          tx,
          { ...scope, appId: randomUUID() },
          draft.identity,
        ),
      ),
    ).toBeUndefined();

    await expect(
      transaction(async (tx) => {
        await lockDocumentIssuance(tx, scope);
        await assertDocumentRecordsMutable(tx, scope, [
          { model: 'InvoiceLine', recordId: 'a-line' },
        ]);
      }),
    ).rejects.toThrow('immutable');
    await expect(
      transaction(async (tx) => {
        await lockDocumentIssuance(tx, scope);
        await assertDocumentRecordsMutable(tx, scope, [
          { model: 'Invoice', recordId: 'a' },
        ]);
      }),
    ).rejects.toThrow('immutable');
    await expect(
      transaction(async (tx) => {
        await lockDocumentIssuance(tx, scope);
        await assertDocumentModelsMutable(tx, scope, ['InvoiceLine']);
      }),
    ).rejects.toThrow('immutable');
  });

  it('refuses stale settings, invalid source money, and a repeated attempt on a different draft', async () => {
    const scope = freshScope();
    const draft = document('a');
    await expect(issue(scope, draft, { settingsRevision: 0 })).rejects.toThrow(
      'settings changed',
    );
    draft.draft.lines[0].amount = money(990);
    await expect(issue(scope, draft)).rejects.toThrow(
      'quantity and unit price',
    );
    const attemptId = randomUUID();
    await expect(
      issue(scope, document('a'), { attemptId }),
    ).resolves.toMatchObject({ officialNumber: 'INV-0001' });
    await expect(issue(scope, document('b'), { attemptId })).rejects.toThrow(
      'another document',
    );
  });

  it('keeps series independent by scope, business and kind across pattern changes', async () => {
    const scope = freshScope();
    const first = document('a', {
      numbering: { prefix: 'INV', includeYear: false, padding: 2, startAt: 5 },
    });
    const changed = document('b', {
      numbering: { prefix: 'BILL', includeYear: true, padding: 3, startAt: 1 },
    });
    const newBusiness = document('c', { businessId: 'another-business' });
    const po = document('d', {
      kind: 'purchase-order',
      numbering: defaultDocumentNumbering('purchase-order'),
    });
    expect((await issue(scope, first)).officialNumber).toBe('INV-05');
    const issued = await issue(scope, changed);
    expect(issued.officialNumber).toBe(
      `BILL-${issued.issuedAt.slice(0, 4)}-006`,
    );
    expect((await issue(scope, newBusiness)).officialNumber).toBe('INV-0001');
    expect((await issue(scope, po)).officialNumber).toBe('PO-0001');
    expect((await issue(freshScope(), document('a'))).officialNumber).toBe(
      'INV-0001',
    );
  });

  it('normalizes manual numbers, previews reviewed import conflicts, and preserves ordinary references independently', async () => {
    const scope = freshScope();
    const first = document('a');
    const legacy = {
      businessId: first.draft.businessId,
      kind: first.draft.kind,
      numbering: first.draft.numbering,
      source: {
        model: 'LegacyInvoice',
        recordId: 'source-row',
        reference: 'inv-0008',
        date: '2017-09-12',
      },
    };
    const denied = document('d', { allowManualNumber: false });
    await expect(
      issue(scope, denied, { officialNumber: 'INV-0008' }),
    ).rejects.toThrow('Permission');
    await expect(
      transaction((tx) => previewOfficialDocumentImport(tx, scope, legacy)),
    ).resolves.toEqual({
      ok: true,
      number: 'INV-0008',
      counter: 8,
    });
    expect(
      (await issue(scope, first, { officialNumber: ' inv-0008 ' }))
        .officialNumber,
    ).toBe('INV-0008');
    await expect(
      transaction((tx) => previewOfficialDocumentImport(tx, scope, legacy)),
    ).resolves.toEqual({
      ok: false,
      reason: 'number-conflict',
    });
    await expect(
      issue(scope, document('b'), { officialNumber: 'Inv-0008' }),
    ).rejects.toThrow('already reserved');
    const incompatible = {
      ...legacy,
      source: { ...legacy.source, reference: 'old-x' },
    };
    await expect(
      transaction((tx) =>
        previewOfficialDocumentImport(tx, scope, incompatible),
      ),
    ).resolves.toEqual({
      ok: false,
      reason: 'pattern-conflict',
    });
    const reviewed = {
      ...legacy,
      source: { ...legacy.source, reference: 'INV-0012' },
    };
    await expect(
      transaction((tx) =>
        reserveOfficialDocumentImport(tx, scope, 'owner', async () => reviewed),
      ),
    ).resolves.toBe('INV-0012');
    await expect(
      transaction((tx) =>
        reserveOfficialDocumentImport(tx, scope, 'owner', async () => reviewed),
      ),
    ).rejects.toThrow('legacy reference separately');
    const repeatedSource = {
      ...reviewed,
      source: { ...reviewed.source, reference: 'INV-0020' },
    };
    await expect(
      transaction((tx) =>
        previewOfficialDocumentImport(tx, scope, repeatedSource),
      ),
    ).resolves.toEqual({
      ok: false,
      reason: 'source-conflict',
    });
    const next = await issue(scope, document('b'));
    expect(next.officialNumber).toBe('INV-0013');
    expect(next.header.sourceReference).toBe('legacy-number');
  });

  it('finds old attempts by scoped sale and retains the order of deleted drafts', async () => {
    const scope = freshScope();
    const dialect = backend === 'sqlite' ? 'sqlite' : 'postgres';
    const source = {
      model: 'Sale',
      modelStamp: 'sales',
      recordId: 'legacy-sale',
    };
    const { identity: target } = document('old-draft');
    const old = {
      identity: target,
      attemptId: randomUUID(),
      requestDigest: 'b'.repeat(64),
      source: {
        model: source.model,
        recordId: source.recordId,
        lineModel: 'SaleLine',
        lineIds: ['line'],
      },
    };
    await transaction(async (tx) => {
      // The test database may already hold a package's `invoices` (Commerce
      // is a dev dependency since #6516); this test wants its own bare one.
      await tx.query(
        `DROP TABLE IF EXISTS invoices${backend === 'sqlite' ? '' : ' CASCADE'}`,
      );
      await tx.query('CREATE TABLE invoices (id TEXT PRIMARY KEY)');
      await tx.query('INSERT INTO invoices (id) VALUES (?), (?)', [
        'old-draft',
        'new-draft',
      ]);
      await lockDocumentIssuance(tx, scope);
      await recordDocumentDraftOrigin(tx, scope, old);
      expect(
        await readInvoiceDraftSource(tx, dialect, scope, source, target),
      ).toEqual({ id: 'old-draft', highWater: 0 });
      expect(
        await readInvoiceDraftSource(
          tx,
          dialect,
          { ...scope, appId: 'another-app' },
          source,
          target,
        ),
      ).toEqual({ highWater: 0 });
      expect(
        await readInvoiceDraftSource(
          tx,
          dialect,
          { ...scope, tenantId: 'another-tenant' },
          source,
          target,
        ),
      ).toEqual({ highWater: 0 });
      expect(
        await readInvoiceDraftSource(
          tx,
          dialect,
          scope,
          { ...source, recordId: 'another-sale' },
          target,
        ),
      ).toEqual({ highWater: 0 });
      expect(
        await readInvoiceDraftSource(tx, dialect, scope, source, {
          ...target,
          model: 'OtherInvoice',
        }),
      ).toEqual({ highWater: 0 });
      await recordDocumentDraftOrigin(tx, scope, {
        ...old,
        identity: { ...target, recordId: 'new-draft' },
        attemptId: randomUUID(),
        sourceOrdinal: 1,
      });
      expect(
        await readInvoiceDraftSource(tx, dialect, scope, source, target),
      ).toEqual({ id: 'new-draft', highWater: 1 });
      await tx.query('DELETE FROM invoices WHERE id = ?', ['new-draft']);
      expect(
        await readInvoiceDraftSource(tx, dialect, scope, source, target),
      ).toEqual({ id: 'old-draft', highWater: 1 });
      await tx.query('DELETE FROM invoices WHERE id = ?', ['old-draft']);
      expect(
        await readInvoiceDraftSource(tx, dialect, scope, source, target),
      ).toEqual({ highWater: 1 });
      expect(await readDocumentDraftAttempt(tx, scope, old.attemptId)).toEqual(
        old,
      );
    });
  });

  it('keeps only committed draft lineage and refuses a copy that would lose document history', async () => {
    const scope = freshScope();
    const draft = document('a');
    const attemptId = randomUUID();
    const origin = {
      identity: draft.identity,
      attemptId,
      requestDigest: 'b'.repeat(64),
      source: {
        model: 'Sale',
        recordId: 'existing-sale',
        lineModel: 'SaleLine',
        lineIds: ['first', 'second'],
      },
      counterpartyLabel: 'Existing buyer',
    };
    const before = await transaction(documentIssuanceState);
    await expect(
      transaction(async (tx) => {
        await lockDocumentIssuance(tx, scope);
        await recordDocumentDraftOrigin(tx, scope, origin);
        throw new Error('draft save ended early');
      }),
    ).rejects.toThrow('ended early');
    expect(await transaction(documentIssuanceState)).toBe(before);
    await transaction(async (tx) => {
      await lockDocumentIssuance(tx, scope);
      await recordDocumentDraftOrigin(tx, scope, origin);
    });
    expect(
      await transaction((tx) => readDocumentDraftAttempt(tx, scope, attemptId)),
    ).toEqual(origin);
    expect(
      await transaction((tx) =>
        readDocumentDraftOrigin(tx, scope, draft.identity),
      ),
    ).toEqual(origin);
    expect(
      await transaction((tx) =>
        readDocumentDraftAttempt(tx, freshScope(), attemptId),
      ),
    ).toBeUndefined();
    expect(
      (await issue(scope, document('a', { lineage: origin.source }))).lineage,
    ).toEqual(origin.source);
    const after = await transaction(documentIssuanceState);
    expect(await transaction(hasDocumentIssuanceHistory)).toBe(true);
    expect(() => assertDocumentIssuancePreserved(after, before)).toThrow(
      'replace official document history',
    );
    expect(() => assertDocumentIssuancePreserved(after, after)).not.toThrow();
  });
});

async function unexpectedDraftRead(): Promise<never> {
  throw new Error(
    'retry must return the existing issue before reading a new draft',
  );
}
