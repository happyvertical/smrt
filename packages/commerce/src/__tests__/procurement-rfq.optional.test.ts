import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import {
  createIsolatedTestDbFromManifest,
  isPostgresAvailable,
} from '@happyvertical/smrt-vitest';
import { describe, expect, it } from 'vitest';
import {
  proveProcurementRfq,
  proveProcurementRfqCallerRollback,
  proveProcurementRfqConcurrentRetries,
  proveProcurementRfqRecipientRaces,
  proveProcurementRfqResponseRevisions,
  proveProcurementRfqSupplierAppendix,
} from './helpers/procurement-rfq-suite.js';

const describePostgres = isPostgresAvailable() ? describe : describe.skip;

describePostgres('procurement RFQ on PostgreSQL', () => {
  it('preserves the lifecycle, tenant and caller transaction guarantees with native concurrency', async () => {
    const database = await createIsolatedTestDbFromManifest({
      includeObjects: [
        'ProcurementRfqRecord',
        'ProcurementRfqRevisionRecord',
        'ProcurementRfqInvitationRecord',
        'ProcurementRfqResponseRevisionRecord',
        'Contract',
        'ContractLineItem',
        'Customer',
        'Vendor',
        'Invoice',
        'InvoiceLineItem',
        'DocumentTax',
        'TaxCode',
        'TaxComponent',
        'TaxSettings',
      ],
    });
    enableTenancy();
    try {
      expect(database.config.type).toBe('postgres');
      await proveProcurementRfq(database.baseDb);
      await proveProcurementRfqCallerRollback(database.baseDb);
      await proveProcurementRfqConcurrentRetries(database.baseDb);
      await proveProcurementRfqResponseRevisions(database.baseDb);
      await proveProcurementRfqSupplierAppendix(database.baseDb);
      await proveProcurementRfqRecipientRaces(database.baseDb);
    } finally {
      disableTenancy();
      await database.cleanup();
    }
  });
});
