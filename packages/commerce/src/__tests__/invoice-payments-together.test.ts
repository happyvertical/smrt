import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CustomerCollection } from '../collections/CustomerCollection.js';
import { InvoiceCollection } from '../collections/InvoiceCollection.js';
import { setDocumentLines } from '../document-lines.js';
import { ensureCommerceTenant } from '../index.js';
import {
  recordInvoicePayment,
  recordInvoiceSent,
} from '../invoice-payments.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

/**
 * A desktop app keeps its data in one SQLite file, where every write waits its
 * turn. An in-memory database has no such queue, so it cannot show a deadlock.
 */
describe.skipIf(process.env.SMRT_TEST_PGLITE === '1')(
  'invoices on a database file',
  () => {
    let folder: string;
    let db: DatabaseInterface;
    beforeEach(async () => {
      folder = await mkdtemp(join(tmpdir(), 'smrt-invoice-file-'));
      db = await getTestDatabase({
        type: 'sqlite',
        url: `file:${join(folder, 'app.db')}`,
      });
      enableTenancy();
      await ensureCommerceTenant(db, TENANT);
    });
    afterEach(async () => {
      disableTenancy();
      await db.close?.();
      await rm(folder, { recursive: true, force: true });
    });
    const inTenant = <T>(run: () => Promise<T>) =>
      withTenant({ tenantId: TENANT }, run);
    const customer = (name: string) =>
      inTenant(async () =>
        (await CustomerCollection.create({ db })).create({ name }),
      );
    const draft = async (invoiceNumber: string) => {
      const { id } = await customer(`Cafe ${invoiceNumber}`);
      return inTenant(async () =>
        String(
          (
            await (
              await InvoiceCollection.create({ db })
            ).create({
              customerId: id,
              invoiceNumber,
              currency: 'AUD',
            })
          ).id,
        ),
      );
    };
    const lines = (documentId: string, unitPrice = 1775) =>
      setDocumentLines(db, TENANT, {
        document: 'invoice',
        documentId,
        lines: [{ description: 'Loaves', quantity: 5, unitPrice }],
      });
    const pay = (invoiceId: string, operationId: string, amountMinor = 3000) =>
      recordInvoicePayment(db, TENANT, { invoiceId, operationId, amountMinor });

    it('lets several people work at the same time', async () => {
      const ids = await Promise.all(['1', '2', '3'].map(draft));
      await Promise.all(ids.map((id) => lines(id)));
      await Promise.all(ids.map((id) => recordInvoiceSent(db, TENANT, id)));
      const paid = await Promise.all([
        ...ids.map((id) => pay(id, `pay-${id}`)),
        customer('Saved meanwhile'),
        ensureCommerceTenant(db, OTHER),
      ]);
      expect(paid.slice(0, 3)).toMatchObject(
        ids.map(() => ({ paidMinor: 3000 })),
      );
    }, 15_000);

    it('keeps an unrelated save when a payment is refused', async () => {
      const id = await draft('4');
      await lines(id);
      await recordInvoiceSent(db, TENANT, id);
      const results = await Promise.allSettled([
        pay(id, 'a', 8875),
        pay(id, 'b', 8875),
        ...Array.from({ length: 8 }, (_, n) => customer(`Extra ${n}`)),
      ]);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
      // Every save that reported success is still there.
      const customers = await inTenant(async () =>
        (await CustomerCollection.create({ db })).count(),
      );
      expect(customers).toBe(9);
    }, 15_000);
  },
);
