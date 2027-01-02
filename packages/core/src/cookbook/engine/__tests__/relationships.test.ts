import type { RecipeRelationshipTrigger } from '@happyvertical/smrt-types';
import { describe, expect, it, vi } from 'vitest';
import {
  createOperationSurface,
  resolveActiveRecipeRelationships,
} from '../../../operation-surface.js';
import { emptyCookbook } from '../document.js';
import {
  type EngineRecipe,
  type InstalledRecipeRelationships,
  type RecipeRelationshipScope,
  type RecipeRelationshipSelection,
  resolveRecipeRelationships,
} from '../index.js';

const contract = '@test/contracts:journal';
const trigger: RecipeRelationshipTrigger = {
  event: '@test/consumer:publish',
  effect: '@test/contracts:record',
  phase: 'transaction',
  binding: 'journal',
  operation: 'record',
  implementation: 'recordEntry',
};

const sourceEvent = { event: trigger.event, phase: trigger.phase };

const invoke = vi.fn(async () => ({ accepted: true }));
const surface = createOperationSurface({
  operations: [
    {
      name: 'append',
      tool: 'append_record',
      description: 'Append a record.',
      permission: 'record.append',
      effect: 'write',
      idempotent: true,
      openWorld: false,
      http: { method: 'POST', path: '/append' },
      cli: { command: ['record', 'append'] },
      inputSchema: { type: 'object' },
    },
  ],
  permit: async () => true,
  run: invoke,
});

function fixture(required = true) {
  const base = { label: 'Recipe', models: [], nav: [], requires: [] };
  const legacy = { ...base, id: 'legacy.records' };
  const consumer: EngineRecipe = {
    ...base,
    id: 'consumer.editor',
    requiresAny: [[legacy.id]],
    relationshipPackage: '@test/consumer',
    relationships: {
      bindings: [
        {
          id: 'journal',
          interface: contract,
          versions: [1],
          required,
          operations: ['record'],
        },
      ],
      emits: [sourceEvent],
      triggers: [trigger],
    },
  };
  const provider: EngineRecipe = {
    ...base,
    id: 'provider.journal',
    relationshipPackage: '@test/provider',
    models: ['@test/provider:Journal'],
    relationships: {
      offers: [
        {
          id: 'entries',
          interface: contract,
          version: 1,
          operations: { record: 'append' },
        },
      ],
    },
  };
  const consumerPackage = {
    packageName: '@test/consumer',
    packageVersion: '2.0.1',
    recipes: [consumer],
    events: [{ recipeId: consumer.id, ...sourceEvent }],
    triggers: [{ recipeId: consumer.id, ...trigger }],
  } satisfies InstalledRecipeRelationships;
  const providerPackage = {
    packageName: '@test/provider',
    packageVersion: '3.0.1',
    recipes: [provider],
    offers: [
      {
        recipeId: provider.id,
        offerId: 'entries',
        interface: contract,
        version: 1,
        surface,
      },
    ],
  } satisfies InstalledRecipeRelationships;
  const scope: RecipeRelationshipScope = {
    tenantId: 'tenant-a',
    modelIds: provider.models,
    authorize: () => true,
  };
  const catalog = {
    recipes: [consumer, provider, legacy],
    models: [
      { id: provider.models[0], name: 'Journal', packageId: 'provider' },
    ],
  };
  const cookbook = {
    ...emptyCookbook(),
    recipes: catalog.recipes.map(({ id }) => id),
  };
  return {
    catalog,
    cookbook,
    installed: [consumerPackage, providerPackage],
    scope,
    consumer,
    provider,
    legacy,
    consumerPackage,
    providerPackage,
  };
}

function codes(
  input: Parameters<typeof resolveRecipeRelationships>[0],
): string[] {
  const result = resolveRecipeRelationships(input);
  return result.ok ? [] : result.diagnostics.map(({ code }) => code);
}

describe('active recipe relationships', () => {
  it('resolves the same approved bindings without a cookbook document', () => {
    const { catalog, cookbook, scope, installed } = fixture();
    const planned = resolveRecipeRelationships({
      catalog,
      cookbook,
      scope,
      installed,
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(
      resolveActiveRecipeRelationships({
        activeRecipes: catalog.recipes,
        scope,
        installed,
        selections: planned.plan.selections,
      }),
    ).toEqual(planned);
  });

  it('rejects an executable recipe that omits an installed kept model', () => {
    const { catalog, scope, installed, provider } = fixture();
    const result = resolveActiveRecipeRelationships({
      activeRecipes: catalog.recipes,
      scope,
      installed: installed.map((pkg) =>
        pkg.packageName === provider.relationshipPackage
          ? { ...pkg, recipes: [{ ...provider, keeps: provider.models }] }
          : pkg,
      ),
    });
    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'unverified_recipe' }],
    });
  });

  it('rejects missing prerequisites, duplicate ids and stale selections', () => {
    const { catalog, scope, installed, consumer, provider } = fixture();
    const activeRecipes = catalog.recipes;
    const resolve = (
      input: Parameters<typeof resolveActiveRecipeRelationships>[0],
    ) => {
      const result = resolveActiveRecipeRelationships(input);
      return result.ok ? [] : result.diagnostics.map(({ code }) => code);
    };
    expect(
      resolve({ activeRecipes: [consumer, provider], scope, installed }),
    ).toContain('missing_requirement');
    expect(
      resolve({
        activeRecipes: [...activeRecipes, consumer],
        scope,
        installed,
      }),
    ).toContain('duplicate_recipe_relationships');
    expect(
      resolve({ activeRecipes, scope, installed, selections: [] }),
    ).toContain('missing_relationship_selection');
    expect(
      resolve({
        activeRecipes,
        scope,
        installed,
        selections: [
          { recipeId: consumer.id, bindingId: 'unknown', provider: null },
        ],
      }),
    ).toContain('unknown_relationship_selection');
  });
});

describe('cookbook executable recipe relationships', () => {
  it('preserves data-only and prerequisite behavior', () => {
    const input = fixture();
    expect(
      codes({
        ...input,
        cookbook: { ...input.cookbook, recipes: [input.consumer.id] },
      }),
    ).toContain('missing_requirement');
    expect(
      resolveRecipeRelationships({
        ...input,
        cookbook: { ...input.cookbook, recipes: [input.legacy.id] },
        installed: [],
      }),
    ).toEqual({
      ok: true,
      plan: { offers: [], bindings: [], selections: [], triggers: [] },
    });
  });

  it('resolves active registrations deterministically and preserves approved identity across patch releases', () => {
    const input = fixture();
    const first = resolveRecipeRelationships(input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.plan.bindings[0].operations).toEqual({ record: 'append' });
    expect(first.plan.triggers).toEqual([
      { recipeId: input.consumer.id, packageName: '@test/consumer', trigger },
    ]);
    expect(
      resolveRecipeRelationships({
        ...input,
        cookbook: {
          ...input.cookbook,
          recipes: input.cookbook.recipes.toReversed(),
        },
        catalog: {
          ...input.catalog,
          recipes: input.catalog.recipes.toReversed(),
        },
        installed: input.installed.toReversed(),
      }),
    ).toEqual(first);

    const reopened = resolveRecipeRelationships({
      ...input,
      selections: JSON.parse(JSON.stringify(first.plan.selections)),
      installed: [
        input.consumerPackage,
        { ...input.providerPackage, packageVersion: '3.0.2' },
      ],
    });
    expect(reopened.ok && reopened.plan.selections).toEqual(
      first.plan.selections,
    );
    expect(
      reopened.ok && reopened.plan.bindings[0].provider.packageVersion,
    ).toBe('3.0.2');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('projects verified standalone offers without a synthetic consumer', () => {
    const input = fixture();
    const result = resolveRecipeRelationships({
      ...input,
      cookbook: { ...input.cookbook, recipes: [input.provider.id] },
    });
    expect(result).toEqual({
      ok: true,
      plan: {
        offers: [
          {
            identity: {
              packageName: '@test/provider',
              recipeId: input.provider.id,
              offerId: 'entries',
              interface: contract,
              version: 1,
            },
            packageVersion: '3.0.1',
            recipe: input.provider,
            operations: { record: 'append' },
            surface,
          },
        ],
        bindings: [],
        selections: [],
        triggers: [],
      },
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('preserves explicit optional standalone and refuses missing required or unauthorized providers', () => {
    const input = fixture();
    const omit = (arg: ReturnType<typeof fixture>) => ({
      ...arg.cookbook,
      recipes: [arg.consumer.id, arg.legacy.id],
    });
    expect(codes({ ...input, cookbook: omit(input) })).toContain(
      'unresolved_recipe_binding',
    );
    expect(
      codes({ ...input, scope: { ...input.scope, authorize: () => false } }),
    ).toContain('unresolved_recipe_binding');
    const optional = fixture(false);
    const result = resolveRecipeRelationships({
      ...optional,
      cookbook: omit(optional),
    });
    expect(result).toEqual({
      ok: true,
      plan: {
        offers: [],
        selections: [
          { recipeId: input.consumer.id, bindingId: 'journal', provider: null },
        ],
        bindings: [],
        triggers: [],
      },
    });
    if (result.ok) {
      const reopened = resolveRecipeRelationships({
        ...optional,
        selections: result.plan.selections,
      });
      expect(reopened.ok && reopened.plan.selections).toEqual(
        result.plan.selections,
      );
      expect(reopened.ok && reopened.plan.bindings).toEqual([]);
      expect(reopened.ok && reopened.plan.triggers).toEqual([]);
    }
  });

  it('refuses malformed catalog relationship metadata before resolution', () => {
    const input = fixture();
    const malformed = {
      ...input.provider,
      relationships: { offers: [] },
    };
    expect(
      codes({
        ...input,
        catalog: {
          ...input.catalog,
          recipes: [input.consumer, malformed, input.legacy],
        },
      }),
    ).toContain('invalid_recipe_relationships');
  });

  it('rejects catalog imitations, wrong model scope and unmounted or incompatible offers', () => {
    const input = fixture();
    expect(codes({ ...input, installed: [input.consumerPackage] })).toContain(
      'unverified_recipe',
    );
    expect(
      codes({
        ...input,
        installed: [...input.installed, input.providerPackage],
      }),
    ).toContain('unverified_recipe');
    expect(
      codes({ ...input, scope: { ...input.scope, modelIds: [] } }),
    ).toContain('unverified_recipe');
    expect(
      codes({
        ...input,
        installed: [
          input.consumerPackage,
          { ...input.providerPackage, offers: [] },
        ],
      }),
    ).toContain('unverified_offer');
    for (const changes of [
      { version: 2 },
      { surface: { ...surface, operations: [] } },
    ]) {
      expect(
        codes({
          ...input,
          installed: [
            input.consumerPackage,
            {
              ...input.providerPackage,
              offers: [{ ...input.providerPackage.offers[0], ...changes }],
            },
          ],
        }),
      ).toContain('unverified_offer');
    }
  });

  it('requires an exact owner choice for competing providers', () => {
    const input = fixture();
    const extra: EngineRecipe = {
      ...input.provider,
      id: 'backup.journal',
      models: [],
      relationshipPackage: '@test/backup',
    };
    const combined = {
      ...input,
      catalog: { ...input.catalog, recipes: [...input.catalog.recipes, extra] },
      cookbook: {
        ...input.cookbook,
        recipes: [...input.cookbook.recipes, extra.id],
      },
      installed: [
        ...input.installed,
        {
          ...input.providerPackage,
          packageName: '@test/backup',
          recipes: [extra],
          offers: [{ ...input.providerPackage.offers[0], recipeId: extra.id }],
        },
      ],
    };
    expect(codes({ ...combined, selections: [] })).toEqual([
      'missing_relationship_selection',
    ]);
    const ambiguous = resolveRecipeRelationships(combined);
    expect(
      !ambiguous.ok &&
        ambiguous.availableChoices?.[0].providers.map(
          ({ recipeId }) => recipeId,
        ),
    ).toEqual([extra.id, input.provider.id]);
    expect(codes(combined)).toEqual(['ambiguous_recipe_binding']);
    const choice: RecipeRelationshipSelection = {
      recipeId: input.consumer.id,
      bindingId: 'journal',
      provider: {
        packageName: '@test/backup',
        recipeId: extra.id,
        offerId: 'entries',
        interface: contract,
        version: 1,
      },
    };
    expect(codes({ ...combined, choices: [choice] })).toEqual([]);
    expect(codes({ ...combined, selections: [choice, choice] })).toContain(
      'duplicate_relationship_selection',
    );
    expect(codes({ ...input, selections: [choice] })).toContain(
      'unresolved_recipe_binding',
    );
  });

  it('accepts an events-only recipe and refuses unverified installed emissions', () => {
    const input = fixture();
    const emitter: EngineRecipe = {
      ...input.consumer,
      relationships: { emits: [sourceEvent] },
    };
    const registered = { recipeId: emitter.id, ...sourceEvent };
    const pkg = { ...input.consumerPackage, recipes: [emitter] };
    const producer = {
      ...input,
      catalog: { ...input.catalog, recipes: [emitter, input.legacy] },
      cookbook: { ...input.cookbook, recipes: [emitter.id, input.legacy.id] },
    };
    expect(codes({ ...producer, installed: [pkg] })).toEqual([]);
    for (const badEvents of [
      [],
      [registered, registered],
      [{ ...registered, phase: 'after-commit' as const }],
    ]) {
      expect(
        codes({
          ...producer,
          installed: [{ ...pkg, events: badEvents }],
        }),
      ).toContain('unverified_recipe_event');
    }
    expect(
      codes({
        ...producer,
        installed: [
          {
            ...pkg,
            events: [
              registered,
              { ...registered, event: '@test/consumer:unknown' },
            ],
          },
        ],
      }),
    ).toContain('undeclared_recipe_event');
    expect(
      codes({
        ...producer,
        installed: [
          {
            ...pkg,
            events: [registered, { ...registered, recipeId: input.legacy.id }],
          },
        ],
      }),
    ).toContain('undeclared_recipe_event');

    const duplicate: EngineRecipe = { ...emitter, id: 'consumer.duplicate' };
    expect(
      codes({
        ...producer,
        catalog: {
          ...producer.catalog,
          recipes: [...producer.catalog.recipes, duplicate],
        },
        cookbook: {
          ...producer.cookbook,
          recipes: [...producer.cookbook.recipes, duplicate.id],
        },
        installed: [
          {
            ...pkg,
            recipes: [emitter, duplicate],
            events: [registered, { ...registered, recipeId: duplicate.id }],
          },
        ],
      }),
    ).toContain('duplicate_recipe_event');
  });

  it('verifies an active event source independently of the consuming recipe package', () => {
    const input = fixture();
    const source = {
      event: '@test/publisher:published',
      phase: 'transaction',
    } as const;
    const publisher: EngineRecipe = {
      ...input.legacy,
      id: 'publisher.records',
      relationshipPackage: '@test/publisher',
      relationships: { emits: [source] },
    };
    const consumingTrigger = { ...trigger, ...source };
    const consumer: EngineRecipe = {
      ...input.consumer,
      relationships: {
        bindings: input.consumer.relationships?.bindings,
        triggers: [consumingTrigger],
      },
    };
    const publisherPackage = {
      packageName: '@test/publisher',
      packageVersion: '1.0.0',
      recipes: [publisher],
      events: [{ ...source, recipeId: publisher.id }],
    };
    const integration = {
      ...input,
      catalog: {
        ...input.catalog,
        recipes: [consumer, publisher, input.provider, input.legacy],
      },
      cookbook: {
        ...input.cookbook,
        recipes: [...input.cookbook.recipes, publisher.id],
      },
      installed: [
        {
          ...input.consumerPackage,
          recipes: [consumer],
          events: [],
          triggers: [{ ...consumingTrigger, recipeId: consumer.id }],
        },
        input.providerPackage,
        publisherPackage,
      ],
    };
    expect(codes(integration)).toEqual([]);
    expect(
      codes({
        ...integration,
        cookbook: input.cookbook,
      }),
    ).toContain('unverified_recipe_trigger');
  });

  it('requires a trigger to name an active verified source and its exact phase', () => {
    const input = fixture();
    for (const [changed, diagnostic] of [
      [{ ...trigger, phase: 'after-commit' }, 'recipe_trigger_phase_mismatch'],
      [
        { ...trigger, event: '@test/consumer:unknown' },
        'unverified_recipe_trigger',
      ],
    ] as const) {
      const consumer: EngineRecipe = {
        ...input.consumer,
        relationships: { ...input.consumer.relationships, triggers: [changed] },
      };
      expect(
        codes({
          ...input,
          catalog: {
            ...input.catalog,
            recipes: [consumer, input.provider, input.legacy],
          },
          installed: [
            {
              ...input.consumerPackage,
              recipes: [consumer],
              triggers: [{ recipeId: consumer.id, ...changed }],
            },
            input.providerPackage,
          ],
        }),
      ).toContain(diagnostic);
    }
  });

  it('rejects missing or duplicate registrations and concurrent effect owners', () => {
    const input = fixture();
    expect(
      codes({
        ...input,
        installed: [
          { ...input.consumerPackage, events: [] },
          input.providerPackage,
        ],
      }),
    ).toContain('unverified_recipe_event');
    const registered = input.consumerPackage.triggers[0];
    expect(
      codes({
        ...input,
        installed: [
          { ...input.consumerPackage, triggers: [registered, registered] },
          input.providerPackage,
        ],
      }),
    ).toContain('unverified_recipe_trigger');
    expect(codes({ ...input, legacyEffects: [trigger] })).toContain(
      'conflicting_recipe_effect',
    );
    const extra: EngineRecipe = {
      ...input.consumer,
      id: 'consumer.duplicate',
      relationships: {
        bindings: input.consumer.relationships?.bindings,
        triggers: [trigger],
      },
    };
    expect(
      codes({
        ...input,
        catalog: {
          ...input.catalog,
          recipes: [...input.catalog.recipes, extra],
        },
        cookbook: {
          ...input.cookbook,
          recipes: [...input.cookbook.recipes, extra.id],
        },
        installed: [
          {
            ...input.consumerPackage,
            recipes: [input.consumer, extra],
            triggers: [registered, { recipeId: extra.id, ...trigger }],
          },
          input.providerPackage,
        ],
      }),
    ).toContain('conflicting_recipe_effect');
  });
});
