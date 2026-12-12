import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import { describe, it } from 'vitest';
import {
  proveProcurementRfq,
  proveProcurementRfqCallerRollback,
  proveProcurementRfqConcurrentRetries,
} from './helpers/procurement-rfq-suite.js';

describe('procurement RFQ on SQLite', () => {
  for (const [name, test] of [
    [
      'authorization, sealed responses, exact comparison and award rollback',
      proveProcurementRfq,
    ],
    [
      'caller transaction owns RFQ and outbox rollback',
      proveProcurementRfqCallerRollback,
    ],
    [
      'concurrent retries preserve a single issue, response and award',
      proveProcurementRfqConcurrentRetries,
    ],
  ] as const) {
    it(name, async () => {
      const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
      enableTenancy();
      try {
        await test(db);
      } finally {
        disableTenancy();
        await db.close?.();
      }
    });
  }
});
