/**
 * Permission slugs contributed by `@happyvertical/smrt-budgets`.
 *
 * @packageDocumentation
 */

import {
  type PermissionDefinition,
  registerPermissionDefinitions,
} from '@happyvertical/smrt-users';

/** Create, revise, close budgets and link commitments. */
export const MANAGE_BUDGETS_PERMISSION = 'budgets.manage';

/** Ask for a revision to be approved (agents may hold this). */
export const REQUEST_BUDGET_APPROVAL_PERMISSION = 'budgets.request';

/** Approve or reject a budget revision (people only, enforced twice). */
export const APPROVE_BUDGET_PERMISSION = 'budgets.approve';

/** Read positions and run the spend check (agents hold this). */
export const CHECK_BUDGETS_PERMISSION = 'budgets.check';

/** Catalog definitions for this package's slugs. */
export const BUDGET_PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  {
    slug: MANAGE_BUDGETS_PERMISSION,
    category: 'accounting',
    name: 'Manage Budgets',
    description:
      'Create, revise and close budgets and link purchase commitments to them',
  },
  {
    slug: REQUEST_BUDGET_APPROVAL_PERMISSION,
    category: 'accounting',
    name: 'Request Budget Approval',
    description: 'Ask for a budget revision to be approved by a person',
  },
  {
    slug: APPROVE_BUDGET_PERMISSION,
    category: 'accounting',
    name: 'Approve Budgets',
    description:
      'Approve or reject a budget revision; only people can use this, never agents',
  },
  {
    slug: CHECK_BUDGETS_PERMISSION,
    category: 'accounting',
    name: 'Check Budgets',
    description: 'Read budget positions and check whether a spend is allowed',
  },
];

let registered = false;

/** Register the package slugs once per process (package entry side effect). */
export function ensureBudgetPermissionsRegistered(): void {
  if (registered) return;
  registered = true;
  registerPermissionDefinitions(BUDGET_PERMISSION_DEFINITIONS);
}
