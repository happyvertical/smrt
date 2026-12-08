/**
 * The generated actions resolve the caller from the ambient context only: a
 * person is `human`, anything else (service principal, unknown user, no row)
 * can ask but never approve. These tests call the actions the REST, MCP and
 * CLI transports call, inside a tenant context.
 */

import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { ProfileCollection } from '@happyvertical/smrt-profiles';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { UserCollection } from '@happyvertical/smrt-users';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  budgetPositionAction,
  createBudgetAction,
  decideBudgetAction,
  maySpendAction,
  requestBudgetApprovalAction,
  reviseBudgetAction,
} from '../actions.js';
import { BudgetActionError } from '../principal.js';

describe('budget actions', () => {
  let db: DatabaseInterface;
  let tenantId: string;
  const users = new Map<
    string,
    { principalKind: string | null; profileId: string | null }
  >();
  const profileTypes = new Map<string, string | null>();
  const person = randomUUID();
  const robot = randomUUID();
  const botUser = randomUUID();
  const stranger = randomUUID();
  const subject = { type: '@happyvertical/smrt-projects:Project', id: 'p-1' };

  beforeAll(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    enableTenancy();
  });

  afterAll(async () => {
    disableTenancy();
    await (db as { close?: () => Promise<void> }).close?.();
  });

  beforeEach(() => {
    tenantId = randomUUID();
    users.clear();
    profileTypes.clear();
    addUser(person, null, 'person');
    addUser(robot, 'service', 'person');
    // An agent user: a person-shaped user row whose profile is a bot profile.
    addUser(botUser, null, 'bot');
    vi.spyOn(UserCollection, 'create').mockResolvedValue({
      get: async ({ id }: { id: string }) =>
        users.has(id) ? { id, ...users.get(id) } : null,
    } as never);
    vi.spyOn(ProfileCollection, 'create').mockResolvedValue({
      get: async ({ id }: { id: string }) =>
        profileTypes.has(id)
          ? { id, getTypeSlug: async () => profileTypes.get(id) }
          : null,
    } as never);
  });

  function addUser(id: string, principalKind: string | null, slug: string) {
    users.set(id, { principalKind, profileId: `profile-${id}` });
    profileTypes.set(`profile-${id}`, slug);
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const as = <T>(userId: string, permissions: string[], fn: () => Promise<T>) =>
    withTenant({ tenantId, userId, permissions: new Set(permissions) }, fn);

  const options = () => ({ db }) as never;

  async function status(promise: Promise<unknown>): Promise<number> {
    try {
      await promise;
      return 200;
    } catch (error) {
      if (error instanceof BudgetActionError) return error.status;
      throw error;
    }
  }

  it('runs the whole flow through actions, and the agent cannot approve', async () => {
    const manage = ['budgets.manage', 'budgets.check', 'budgets.request'];
    const created = (await as(person, manage, () =>
      createBudgetAction(options(), {
        subject,
        currency: 'USD',
        plannedMinor: 25_000,
      }),
    )) as { id: string };

    const maySpend = (userId: string, amountMinor: number) =>
      as(userId, ['budgets.check'], () =>
        maySpendAction(options(), { subject, amountMinor, currency: 'USD' }),
      );
    expect(await maySpend(robot, 100)).toMatchObject({
      allowed: false,
      reason: 'budget_not_approved',
    });

    await as(robot, ['budgets.request'], () =>
      requestBudgetApprovalAction(options(), { budgetId: created.id }),
    );
    // The service principal holds approve and is still refused (403).
    expect(
      await status(
        as(robot, ['budgets.approve'], () =>
          decideBudgetAction(options(), {
            budgetId: created.id,
            decision: 'approve',
          }),
        ),
      ),
    ).toBe(403);
    expect(await maySpend(robot, 100)).toMatchObject({ allowed: false });

    // A bot-profile user holding approve is refused too, even though its user
    // row is not a service principal.
    expect(
      await status(
        as(botUser, ['budgets.approve'], () =>
          decideBudgetAction(options(), {
            budgetId: created.id,
            decision: 'approve',
          }),
        ),
      ),
    ).toBe(403);
    expect(await maySpend(robot, 100)).toMatchObject({ allowed: false });

    // A person who did not request it approves.
    const approver = randomUUID();
    addUser(approver, null, 'person');
    await as(approver, ['budgets.approve'], () =>
      decideBudgetAction(options(), {
        budgetId: created.id,
        decision: 'approve',
      }),
    );
    expect(await maySpend(robot, 25_000)).toMatchObject({
      allowed: true,
      reason: 'ok',
      remainingMinor: 25_000,
    });
    expect(await maySpend(robot, 25_001)).toMatchObject({
      allowed: false,
      reason: 'over_remaining',
    });

    const position = await as(robot, ['budgets.check'], () =>
      budgetPositionAction(options(), { subject }),
    );
    expect(position).toMatchObject({ approval: 'approved', revision: 1 });

    // Revising the amount takes the approval away again.
    await as(person, manage, () =>
      reviseBudgetAction(options(), {
        budgetId: created.id,
        plannedMinor: 90_000,
      }),
    );
    expect(await maySpend(robot, 100)).toMatchObject({
      reason: 'budget_not_approved',
      revision: 2,
    });
  });

  it('fails closed without a tenant-bound caller, a permission or a user row', async () => {
    expect(
      await status(
        createBudgetAction(options(), {
          subject,
          currency: 'USD',
          plannedMinor: 1,
        }),
      ),
    ).toBe(403);
    expect(
      await status(
        as(person, [], () =>
          createBudgetAction(options(), {
            subject,
            currency: 'USD',
            plannedMinor: 1,
          }),
        ),
      ),
    ).toBe(403);
    // A user with no row is not a person: it cannot approve.
    expect(
      await status(
        as(stranger, ['budgets.approve'], () =>
          decideBudgetAction(options(), {
            budgetId: randomUUID(),
            decision: 'approve',
          }),
        ),
      ),
    ).toBe(403);
  });

  it('validates the body', async () => {
    expect(
      await status(
        as(person, ['budgets.manage'], () =>
          createBudgetAction(options(), 'nope'),
        ),
      ),
    ).toBe(400);
    expect(
      await status(
        as(person, ['budgets.manage'], () =>
          createBudgetAction(options(), {
            subject,
            currency: 'USD',
            plannedMinor: 'lots',
          }),
        ),
      ),
    ).toBe(400);
    expect(
      await status(
        as(person, ['budgets.approve'], () =>
          decideBudgetAction(options(), {
            budgetId: randomUUID(),
            decision: 'maybe',
          }),
        ),
      ),
    ).toBe(400);
  });
});
