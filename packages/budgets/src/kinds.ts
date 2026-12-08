/**
 * The approval kind that gates a budget revision.
 *
 * Subject: the `Budget` row. Revision hash: {@link computeRevisionHash}, which
 * contains the amount, so an approval is bound to exactly one revision at one
 * amount and is consumed once. `selfApprovalPermission` is deliberately
 * unset: the person who asks for a revision cannot approve it themselves.
 *
 * @packageDocumentation
 */

import { defineApprovalKind } from '@happyvertical/smrt-approvals';
import { APPROVE_BUDGET_PERMISSION } from './permissions.js';

/** Qualified class name of the approval subject. */
export const BUDGET_SUBJECT_TYPE = '@happyvertical/smrt-budgets:Budget';

/** Registered approval kind for one budget revision. */
export const budgetRevisionKind = defineApprovalKind({
  key: 'budgets.revision.approve',
  subject: BUDGET_SUBJECT_TYPE,
  permission: APPROVE_BUDGET_PERMISSION,
  defaults: { requiredApprovals: 1 },
});
