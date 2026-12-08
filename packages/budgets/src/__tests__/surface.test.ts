/**
 * Generated surface: list/get plus the budget actions on REST, MCP and CLI,
 * and no generated create/update/delete anywhere (UI/API/MCP parity).
 */

import { MCPGenerator, ObjectRegistry } from '@happyvertical/smrt-core';
import { describe, expect, it } from 'vitest';
import '../index.js';

const PACKAGE = '@happyvertical/smrt-budgets';
const ACTIONS = [
  'createBudget',
  'reviseBudget',
  'closeBudget',
  'requestBudgetApproval',
  'decideBudget',
  'linkCommitment',
  'unlinkCommitment',
  'budgetPosition',
  'maySpend',
];

type Surface = { include?: string[] } | boolean | undefined;

function config(name: string): Record<'api' | 'mcp' | 'cli', Surface> {
  const registered = ObjectRegistry.getClassInPackage(PACKAGE, name);
  expect(registered, `${name} must be registered`).toBeTruthy();
  return (
    registered as unknown as { config: Record<'api' | 'mcp' | 'cli', Surface> }
  ).config;
}

describe('generated surface', () => {
  it.each([
    'BudgetCommitment',
    'BudgetCommitmentCollection',
  ])('%s is read-only on every transport', (name) => {
    const surface = config(name);
    for (const transport of ['api', 'mcp', 'cli'] as const) {
      expect(surface[transport]).toEqual({ include: ['list', 'get'] });
    }
  });

  // Core applies a collection's config to its item class, so both carry it.
  it.each([
    'Budget',
    'BudgetCollection',
  ])('%s opens list/get and the actions on every transport', (name) => {
    const surface = config(name);
    for (const transport of ['api', 'mcp', 'cli'] as const) {
      expect(surface[transport]).toEqual({
        include: ['list', 'get', ...ACTIONS],
      });
    }
  });

  it('generates MCP tools for every action and no write tool for CRUD', async () => {
    const tools = (await new MCPGenerator().generateTools()).map(
      (tool) => tool.name,
    );
    const ours = tools.filter((name) => /^budget/i.test(name));
    for (const action of ACTIONS) {
      expect(
        ours.some((name) => name.toLowerCase().endsWith(action.toLowerCase())),
        `an MCP tool for ${action}`,
      ).toBe(true);
    }
    for (const name of ours) {
      expect(name).not.toMatch(/_(create|update|delete)$/);
    }
  });
});
