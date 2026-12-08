/**
 * Collection for {@link BudgetCommitment}. Reads only: links are made and
 * removed through the budget actions.
 *
 * @packageDocumentation
 */

import { SmrtCollection, smrt } from '@happyvertical/smrt-core';
import { BudgetCommitment } from '../models/BudgetCommitment.js';

/** Tenant-scoped reads of {@link BudgetCommitment} rows. */
@smrt({
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'] },
})
export class BudgetCommitmentCollection extends SmrtCollection<BudgetCommitment> {
  static readonly _itemClass = BudgetCommitment;
}
