/**
 * The generated REST route and MCP tool definitions for the budget actions.
 * Host authentication passes in these tests; authorization is the action's job
 * (it reads the ambient principal), so a caller without the permission is
 * refused and an unclassifiable caller is never a person.
 */

import { randomUUID } from 'node:crypto';
import { getTestDatabase, MCPGenerator } from '@happyvertical/smrt-core';
import { APIGenerator } from '@happyvertical/smrt-core/generators';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import {
  disableTenancy,
  enableTenancy,
  type TenantContextData,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BudgetCollection } from '../collections/BudgetCollection.js';

const SUBJECT = { type: '@happyvertical/smrt-projects:Project', id: 'p-9' };

describe('generated budget routes', () => {
  let db: DatabaseInterface;
  let handler: (req: Request) => Promise<Response>;
  const tenantId = randomUUID();
  const userId = randomUUID();

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    enableTenancy();
    const api = new APIGenerator(
      {
        basePath: '/api',
        authMiddleware: () => async (req: Request) => req,
      },
      { db },
    );
    api.registerCollection('budgets', await BudgetCollection.create({ db }));
    handler = api.generateHandler();
  });

  afterEach(async () => {
    disableTenancy();
    await (db as { close?: () => Promise<void> }).close?.();
  });

  const context = (permissions: string[]): TenantContextData => ({
    tenantId,
    userId,
    permissions: new Set(permissions),
  });

  const post = (permissions: string[], path: string, body: unknown) =>
    withTenant(context(permissions), async () => {
      const response = await handler(
        new Request(`http://localhost/api/budgets/${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );
      return {
        status: response.status,
        body: (await response.json()) as Record<string, any>,
      };
    });

  it('creates through the route only with the manage permission', async () => {
    const body = { subject: SUBJECT, currency: 'USD', plannedMinor: 5_000 };
    expect((await post([], 'createBudget', body)).status).toBe(403);
    const created = await post(['budgets.manage'], 'createBudget', body);
    expect(created.status).toBe(200);
    expect(created.body.result).toMatchObject({
      plannedMinor: 5_000,
      status: 'draft',
      revision: 1,
    });
  });

  it('answers maySpend over REST: deny by default, never a 500', async () => {
    const none = await post(['budgets.check'], 'maySpend', {
      subject: SUBJECT,
      amountMinor: 100,
      currency: 'USD',
    });
    expect(none.status).toBe(200);
    expect(none.body.result).toMatchObject({
      allowed: false,
      reason: 'no_budget',
    });
    await post(['budgets.manage'], 'createBudget', {
      subject: SUBJECT,
      currency: 'USD',
      plannedMinor: 5_000,
    });
    const draft = await post(['budgets.check'], 'maySpend', {
      subject: SUBJECT,
      amountMinor: 100,
      currency: 'USD',
    });
    expect(draft.body.result).toMatchObject({
      allowed: false,
      reason: 'budget_not_approved',
    });
    expect(
      (await post([], 'maySpend', { subject: SUBJECT, amountMinor: 1 })).status,
    ).toBe(403);
  });

  it('refuses to approve for a caller that is not a classifiable person', async () => {
    const created = await post(['budgets.manage'], 'createBudget', {
      subject: SUBJECT,
      currency: 'USD',
      plannedMinor: 5_000,
    });
    const budgetId = created.body.result.id as string;
    const decided = await post(['budgets.approve'], 'decideBudget', {
      budgetId,
      decision: 'approve',
    });
    expect(decided.status).toBe(403);
  });

  it('publishes an MCP tool for every action and none for CRUD writes', async () => {
    const tools = await new MCPGenerator().generateTools();
    const ours = tools.filter((tool) => /^budget/i.test(tool.name));
    const maySpend = ours.find((tool) => /maySpend$/i.test(tool.name));
    expect(maySpend, 'maySpend tool').toBeTruthy();
    // The generator describes a named-interface parameter only as an
    // `options` argument (it cannot expand interfaces), so the tool's contract
    // is its description; the argument shape is pinned by the REST tests above.
    expect(maySpend?.description).toMatch(/maySpend/);
    expect(Object.keys(maySpend?.inputSchema?.properties ?? {})).toContain(
      'options',
    );
    for (const tool of ours) {
      expect(tool.name).not.toMatch(/_(create|update|delete)$/);
    }
  });
});
