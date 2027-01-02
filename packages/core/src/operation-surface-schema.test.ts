import { describe, expect, it } from 'vitest';
import {
  type RecipeSurfaceCheck,
  type RecipeSurfaceDefinition,
  runRecipeSurfaceChecks,
  validateOperationInput,
} from './operation-surface.js';

describe('validateOperationInput', () => {
  it('accepts unknown keys only on an object that declares itself open', () => {
    const closed = { type: 'object', properties: {} };
    expect(validateOperationInput(closed, { extra: 1 })).not.toBeNull();
    expect(
      validateOperationInput(
        { ...closed, additionalProperties: false },
        { extra: 1 },
      ),
    ).not.toBeNull();
    expect(
      validateOperationInput(
        { ...closed, additionalProperties: true },
        { extra: 1 },
      ),
    ).toBeNull();
  });
});

describe('runRecipeSurfaceChecks', () => {
  const input = {
    database: {},
    tenantId: 'tenant-a',
    subject: { id: 'location-1' },
  };
  const name = 'inventory:location-in-use';
  function definition(check: RecipeSurfaceCheck): RecipeSurfaceDefinition {
    return {
      recipeId: 'stock',
      operations: [],
      permissions: [],
      checks: { [name]: check },
      create: async () => {
        throw new Error('A check must not mount an operation');
      },
    };
  }

  it('distinguishes an absent check from an answer without objections', async () => {
    const definitions = [definition(() => undefined)];
    expect(
      await runRecipeSurfaceChecks(definitions, 'toString', input),
    ).toEqual({
      answered: false,
    });
    expect(await runRecipeSurfaceChecks(definitions, name, input)).toEqual({
      answered: true,
    });
  });

  it('passes the original tenant and database to each check and stops at the first objection', async () => {
    const definitions = [
      definition((call) => {
        expect(call).toBe(input);
        return undefined;
      }),
      definition(async (call) => {
        expect(call).toBe(input);
        return 'Location is in use';
      }),
      definition(() => {
        throw new Error('Unexpected check after an objection');
      }),
    ];
    expect(await runRecipeSurfaceChecks(definitions, name, input)).toEqual({
      answered: true,
      reason: 'Location is in use',
    });
  });
});
