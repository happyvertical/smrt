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
import { TaxCodeCollection } from '../collections/TaxCodeCollection.js';
import { TaxComponentCollection } from '../collections/TaxComponentCollection.js';
import { TaxSettingsCollection } from '../collections/TaxSettingsCollection.js';

describe('InvoiceCollection.countForYear UTC boundaries (#6793)', () => {
  let db: DatabaseInterface;
  const previousTz = process.env.TZ;

  beforeEach(async () => {
    process.env.TZ = 'America/Edmonton';
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    enableTenancy();
  });

  afterEach(async () => {
    disableTenancy();
    if (previousTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = previousTz;
    }
    await db.close?.();
  });

  it('counts UTC January 1 invoices under non-UTC local timezones and excludes prior year UTC end', async () => {
    await withTenant({ tenantId: 'tz-tenant' }, async () => {
      const components = await TaxComponentCollection.create({ db });
      const gst = await components.create({ name: 'GST', percent: '5' });
      const codes = await TaxCodeCollection.create({ db });
      const code = await codes.create({
        code: 'gst',
        name: 'GST',
        components: [{ taxComponentId: gst.id, compound: false }],
      });
      const settings = await TaxSettingsCollection.create({ db });
      const current = await settings.getOrCreateForTenant('tz-tenant');
      current.defaultSalesTaxCodeId = code.id;
      current.defaultLineAmountType = 'exclusive';
      current.taxRoundingScope = 'document';

      const customers = await CustomerCollection.create({ db });
      const customer = await customers.create({ defaultTaxCodeId: code.id });
      const invoices = await InvoiceCollection.create({ db });

      await invoices.create({
        customerId: customer.id,
        invoiceNumber: 'HV-2026-0001',
        currency: 'CAD',
        issueDate: new Date('2026-12-31T23:59:59.999Z'),
      });
      await invoices.create({
        customerId: customer.id,
        invoiceNumber: 'HV-2027-0001',
        currency: 'CAD',
        issueDate: new Date('2027-01-01T00:00:00.000Z'),
      });
      await invoices.create({
        customerId: customer.id,
        invoiceNumber: 'HV-2027-0002',
        currency: 'CAD',
        issueDate: new Date('2027-12-31T23:59:59.999Z'),
      });

      await expect(invoices.countForYear(2026)).resolves.toBe(1);
      await expect(invoices.countForYear(2027)).resolves.toBe(2);
      await expect(invoices.countForYear(2028)).resolves.toBe(0);
    });
  });
});
