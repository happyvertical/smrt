import { randomUUID } from 'node:crypto';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SHIPPED_TEMPLATES } from '../lib/templates/shipped.ts';
import { hostOwner } from '../test/engine-principal.ts';
import { getBusinessSettings } from './business-settings.ts';
import { openSqlite } from './db/sqlite.ts';
import { AppHost } from './host.ts';
import { onPglite } from './pglite-env.ts';
import { MemoryVersionStore } from './store.ts';

it.skipIf(onPglite)(
  'keeps reserved legacy records immutable and resumes their series after settings undo and DB relocation',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'document-protection-'));
    const original = join(directory, 'original');
    const relocated = join(directory, 'relocated');
    const store = new MemoryVersionStore();
    const open = (path: string) =>
      AppHost.open(path, { store, database: { kind: 'sqlite' } });
    let host = await open(original);
    const owner = () => hostOwner(host);
    const approved = { approved: true, author: 'fixture-owner' };
    const configure = () =>
      host.execute(
        owner(),
        {
          type: 'setBusinessSettings',
          expectedRevision: 0,
          patch: {
            organizationName: 'Fixture Farm',
            organizationAddress: '12 Test Lane',
            invoiceTax: { mode: 'none' },
          },
        },
        approved,
      );
    try {
      const template = SHIPPED_TEMPLATES.find(
        ({ id }) => id === 'customers-invoices-cad',
      );
      if (!template) throw new Error('Invoice template fixture unavailable.');
      await host.execute(
        owner(),
        { type: 'importTemplate', data: template.template },
        approved,
      );
      await configure();
      const officialBusiness = getBusinessSettings(host.def)?.businessId;
      if (!officialBusiness)
        throw new Error('Expected confirmed business settings.');
      const customer = await host.create(owner(), 'Customer', {
        name: 'Fixture Buyer',
      });
      const legacy = await host.create(owner(), 'Invoice', {
        customer: customer.id,
        status: 'Sent',
        number: 'INV-0008',
        issued: '2019-01-05',
      });
      const legacyId = String(legacy.id);
      const review = await host.previewOfficialDocumentNumber(
        owner(),
        'Invoice',
        legacyId,
      );
      if (!review) throw new Error('Expected historical reservation review.');
      expect(review.preview).toMatchObject({ ok: true, number: 'INV-0008' });
      await expect(
        host.adoptOfficialDocumentNumber(owner(), 'Invoice', legacyId, {
          expectedSettingsRevision: review.settingsRevision,
          expectedSourceRevision: review.sourceRevision,
        }),
      ).resolves.toBe('INV-0008');
      await expect(
        host.documentRecordLocks(owner(), 'Invoice', [legacyId]),
      ).resolves.toEqual({
        lockedIds: [legacyId],
        issuedIds: [],
      });
      await expect(
        host.documentRecordState(owner(), 'Invoice', legacyId),
      ).resolves.toMatchObject({
        locked: true,
        issued: false,
        document: null,
      });
      await expect(
        host.get(owner(), 'Invoice', legacyId),
      ).resolves.toMatchObject({
        number: 'INV-0008',
        status: 'Sent',
      });
      await expect(
        host.update(owner(), 'Invoice', legacyId, { number: 'INV-0020' }),
      ).rejects.toThrow(/immutable/);
      await expect(host.remove(owner(), 'Invoice', legacyId)).rejects.toThrow(
        /immutable/,
      );
      await expect(
        host.execute(
          owner(),
          { type: 'removeTransaction', model: 'Invoice' },
          approved,
        ),
      ).rejects.toThrow(/immutable/);

      await host.execute(owner(), { type: 'undo' }, approved);
      expect(getBusinessSettings(host.def)).toBeUndefined();
      await host.close();
      // Simulate a database written before the durable seed was introduced.
      // The official ledger, app metadata, and normal stored version remain intact.
      const old = await openSqlite(original);
      await old.query('DELETE FROM _app_meta WHERE key = ?', [
        'document_business_identity',
      ]);
      await old.close?.();
      await rename(original, relocated);
      host = await open(relocated);
      expect(getBusinessSettings(host.def)).toBeUndefined();
      await configure();
      expect(getBusinessSettings(host.def)?.businessId).toBe(officialBusiness);

      const draft = await host.create(owner(), 'Invoice', {
        customer: customer.id,
        status: 'Draft',
        tax: 0,
        discount: 0,
      });
      const draftId = String(draft.id);
      await host.create(owner(), 'InvoiceLine', {
        document: draftId,
        description: 'Fixture item',
        quantity: 1,
        unitPrice: 300,
      });
      const prepared = await host.prepareDocumentIssue(
        owner(),
        'Invoice',
        draftId,
      );
      if (!prepared?.issue) throw new Error('Expected ready fixture invoice.');
      await expect(
        host.issueDocument(owner(), 'Invoice', draftId, {
          attemptId: randomUUID(),
          expectedSettingsRevision: prepared.issue.settingsRevision,
          expectedDraftRevision: prepared.issue.draftRevision,
        }),
      ).resolves.toMatchObject({ officialNumber: 'INV-0009' });
      await host.close();

      // A second official identity must not be guessed away during settings edits.
      const db = await openSqlite(relocated);
      await db.query(
        'INSERT INTO _app_document_series (tenant_id, app_id, business_id, kind, high_water) VALUES (?, ?, ?, ?, ?)',
        [
          'desktop',
          'generated-app',
          'business-ffffffffffffffffffffffffffffffff',
          'invoice',
          1,
        ],
      );
      await db.close?.();
      host = await open(relocated);
      await expect(
        host.execute(
          owner(),
          {
            type: 'setBusinessSettings',
            expectedRevision: getBusinessSettings(host.def)?.revision ?? 0,
            patch: { organizationName: 'Different fixture name' },
          },
          approved,
        ),
      ).rejects.toThrow(/multiple official business identities/);
    } finally {
      await host.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
