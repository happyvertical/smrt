import assert from 'node:assert/strict';
import {
  type EngineRecipe,
  type InstalledRecipeRelationships,
  resolveRecipeRelationships,
} from '@happyvertical/smrt-core/cookbook/engine';
import {
  createOperationSurface,
  type HostOperationDefinition,
  type OperationContext,
  OperationError,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceHost,
  type RecipeSurfaceTransaction,
} from '@happyvertical/smrt-core/operation-surface';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { isTransactionHandle } from '@happyvertical/sql/query';
import { afterEach, expect, it } from 'vitest';
import {
  createRecipeSurfaceMount,
  type RecipeSurfaceProvider,
} from './sveltekit/recipe-surfaces.js';
import {
  type RecipeSurfaceComposition,
  recipeTransactionDelegations,
} from './sveltekit/recipe-transactions.js';

const tenantId = 'tenant-a';
const sourceId = 'fixture.source';
const targetId = 'fixture.target';
const context: OperationContext = {
  tenantId,
  actor: { type: 'user', id: 'actor-a' },
};
const locals = {
  user: { id: context.actor.id },
  tenantId,
  principalKind: 'human',
  permissions: ['source.publish', 'target.append', 'target.escalated'],
};

const operation = (
  name: string,
  permission: string,
): HostOperationDefinition => ({
  name,
  permission,
  tool: permission.replace('.', '_'),
  description: name,
  effect: 'write',
  idempotent: false,
  openWorld: false,
  http: { method: 'POST', path: `/${name}` },
  cli: { command: [name, name] },
  inputSchema: {
    type: 'object',
    properties: { label: { type: 'string' } },
    required: ['label'],
    additionalProperties: false,
  },
});

const dbs: DatabaseInterface[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.close?.();
});

async function fixture(
  options: {
    legacy?: boolean;
    counterfeit?: boolean;
    type?: 'sqlite' | 'pglite';
  } = {},
) {
  const type = options.type ?? 'sqlite';
  const db = await getDatabase({
    type,
    url: type === 'pglite' ? 'memory://' : ':memory:',
  });
  dbs.push(db);
  await db.query('CREATE TABLE test_recipe_writes (label TEXT NOT NULL)');
  const state = {
    allowSource: true,
    failChild: false,
    catchChild: false,
    detachChild: false,
    port: 'journal',
    childTransaction: undefined as DatabaseInterface | undefined,
    requestDatabase: undefined as DatabaseInterface | undefined,
    rootScope: undefined as RecipeSurfaceTransaction | undefined,
    rootHost: undefined as RecipeSurfaceHost | undefined,
    childHost: undefined as RecipeSurfaceHost | undefined,
    beforeChild: undefined as (() => void) | undefined,
    afterChild: undefined as (() => void) | undefined,
  };
  const sourceOperation = operation('publish', 'source.publish');
  const targetOperation = operation('append', 'target.append');
  const escalatedOperation = operation('escalate', 'target.escalated');
  const event = '@test/source:published';
  const trigger = {
    event,
    effect: '@test/target:journal',
    phase: 'transaction',
    binding: 'journal',
    operation: 'record',
    implementation: 'publish',
  } as const;
  const source: EngineRecipe = {
    id: sourceId,
    label: 'Source',
    models: [],
    requires: [],
    nav: [],
    relationshipPackage: '@test/source',
    relationships: {
      offers: [
        {
          id: 'writer',
          interface: '@test/source:writer',
          version: 1,
          operations: { publish: 'publish' },
        },
      ],
      bindings: [
        {
          id: 'journal',
          interface: '@test/target:journal',
          versions: [1],
          required: true,
          operations: ['record'],
        },
      ],
      emits: [{ event, phase: 'transaction' }],
      triggers: [trigger],
    },
  };
  const target: EngineRecipe = {
    id: targetId,
    label: 'Target',
    models: [],
    requires: [],
    nav: [],
    relationshipPackage: '@test/target',
    relationships: {
      offers: [
        {
          id: 'journal',
          interface: '@test/target:journal',
          version: 1,
          operations: { record: 'append', escalate: 'escalate' },
        },
      ],
    },
  };

  const sourceDefinition: RecipeSurfaceDefinition = {
    recipeId: sourceId,
    operations: [sourceOperation],
    permissions: [],
    create: async (host, hooks) =>
      createOperationSurface<string>({
        operations: [sourceOperation],
        ...hooks,
        async run(_name, caller, input) {
          expect(caller).toEqual(context);
          if (!host.transaction)
            throw new OperationError('unavailable', 'No transaction host.');
          state.rootHost = host;
          return host.transaction(async (scope) => {
            state.rootScope = scope;
            const transaction = scope.database as DatabaseInterface;
            expect(isTransactionHandle(transaction)).toBe(true);
            expect(await host.database()).toBe(transaction);
            await transaction.query(
              'INSERT INTO test_recipe_writes VALUES (?)',
              input.label,
            );
            state.beforeChild?.();
            const child = scope.invoke(state.port, 'record', {
              label: 'participant',
            });
            if (state.detachChild) return { result: 'detached' };
            try {
              await child;
            } catch (error) {
              if (!state.catchChild) throw error;
            }
            state.afterChild?.();
            return { result: 'published' };
          });
        },
      }),
  };
  const targetDefinition: RecipeSurfaceDefinition = {
    recipeId: targetId,
    operations: [targetOperation, escalatedOperation],
    permissions: [],
    create: async (host, hooks) =>
      createOperationSurface<string>({
        operations: [targetOperation, escalatedOperation],
        ...hooks,
        async run(name, caller, input) {
          expect(name).toBe('append');
          expect(caller).toEqual(context);
          state.childHost = host;
          expect(host.transaction).toBeUndefined();
          const transaction = (await host.database()) as DatabaseInterface;
          state.childTransaction = transaction;
          expect(transaction).toBe(state.rootScope?.database);
          await transaction.query(
            'INSERT INTO test_recipe_writes VALUES (?)',
            input.label,
          );
          if (state.failChild)
            throw new OperationError('conflict', 'Child refused.');
          return { appended: true };
        },
      }),
  };
  const registryHost: RecipeSurfaceHost = {
    database: async () => {
      throw new Error('Registration has no database');
    },
    secretMasterKey: async () => null,
  };
  const registry = async (
    recipe: EngineRecipe,
    definition: RecipeSurfaceDefinition,
  ): Promise<RecipeSurfaceProvider> => {
    const offer = recipe.relationships?.offers?.[0];
    assert(offer && recipe.relationshipPackage);
    return {
      packageName: recipe.relationshipPackage,
      packageVersion: '1.0.0',
      offerId: offer.id,
      contractId: offer.interface,
      contractVersion: offer.version,
      operations: Object.values(offer.operations),
      surface: definition,
      registration: await definition.create(registryHost, {
        permit: () => false,
      }),
    };
  };
  const sourceProvider = await registry(source, sourceDefinition);
  const targetProvider = await registry(target, targetDefinition);
  const providers = [sourceProvider, targetProvider];
  const installed: InstalledRecipeRelationships[] = providers.map(
    (provider, index) => {
      const recipe = index === 0 ? source : target;
      assert(provider.registration);
      return {
        packageName: provider.packageName,
        packageVersion: provider.packageVersion,
        recipes: [recipe],
        offers: [
          {
            recipeId: recipe.id,
            offerId: provider.offerId,
            interface: provider.contractId,
            version: provider.contractVersion,
            surface: provider.registration,
          },
        ],
        ...(index === 0 && {
          events: [{ recipeId: recipe.id, event, phase: 'transaction' }],
          triggers: [{ recipeId: recipe.id, ...trigger }],
        }),
      };
    },
  );
  const relationships = {
    catalog: { recipes: [source, target], models: [] },
    cookbook: {
      $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
      version: 1 as const,
      recipes: [sourceId, targetId],
      features: [],
      policies: [],
    },
    installed,
    scope: { tenantId, modelIds: [], authorize: () => true },
  };
  const resolved = resolveRecipeRelationships(relationships);
  assert(resolved.ok, resolved.ok ? '' : JSON.stringify(resolved.diagnostics));
  let composition: RecipeSurfaceComposition = {
    relationships: { ...relationships, selections: resolved.plan.selections },
    delegations: recipeTransactionDelegations(resolved.plan),
  };
  const approved = [
    {
      recipeId: sourceId,
      packageName: sourceProvider.packageName,
      offerId: sourceProvider.offerId,
      contractId: sourceProvider.contractId,
      contractVersion: 1,
      operations: ['publish'],
    },
  ];
  const runtime = {
    databaseConfig: () =>
      options.counterfeit
        ? {
            ...db,
            transaction: <T>(
              run: (transaction: DatabaseInterface) => Promise<T>,
            ) => run(db),
          }
        : (state.requestDatabase ?? db),
    secretMasterKey: async () => null,
  };
  const mount = createRecipeSurfaceMount(
    runtime,
    options.legacy
      ? {
          surfaces: [sourceDefinition, targetDefinition],
        }
      : {
          providers,
          approvalFor: (tenant, transaction) => {
            expect(tenant).toBe(tenantId);
            if (transaction)
              expect(isTransactionHandle(transaction)).toBe(true);
            return state.allowSource ? approved : [];
          },
          compositionFor: (tenant, transaction) => {
            expect(tenant).toBe(tenantId);
            expect(isTransactionHandle(transaction)).toBe(true);
            return composition;
          },
        },
  );
  return {
    state,
    mount,
    db,
    setComposition: (
      update: (prior: RecipeSurfaceComposition) => RecipeSurfaceComposition,
    ) => {
      composition = update(composition);
    },
    publish: (as = locals) =>
      mount.invoke(sourceId, 'publish', as, { label: 'source' }),
    writes: async (connection = db) =>
      (
        await connection.query(
          'SELECT label FROM test_recipe_writes ORDER BY label',
        )
      ).rows,
  };
}

it('binds one real database and preserves root and child authority', async () => {
  const f = await fixture();
  await expect(f.publish()).resolves.toEqual({ result: 'published' });
  expect(await f.writes()).toEqual([
    { label: 'participant' },
    { label: 'source' },
  ]);
  await expect(
    f.mount.invoke(targetId, 'append', locals, { label: 'direct' }),
  ).rejects.toMatchObject({ code: 'not_found' });
  assert(
    f.state.rootScope && f.state.rootHost?.transaction && f.state.childHost,
  );
  await expect(f.state.childHost.database()).rejects.toMatchObject({
    code: 'unavailable',
  });
  await expect(
    f.state.rootScope.invoke('journal', 'record'),
  ).rejects.toMatchObject({ code: 'unavailable' });
  await expect(
    f.state.rootHost.transaction(async () => undefined),
  ).rejects.toMatchObject({ code: 'unavailable' });
});

it('rejects a legacy catalog missing a selected recipe before writing', async () => {
  const f = await fixture();
  f.setComposition((state) => {
    const { relationships } = state;
    assert('catalog' in relationships);
    return {
      ...state,
      relationships: {
        ...relationships,
        cookbook: { recipes: [sourceId, targetId, 'missing.recipe'] },
      },
    };
  });
  await expect(f.publish()).rejects.toMatchObject({ code: 'unavailable' });
  expect(await f.writes()).toEqual([]);
});

it('rolls back both writes even when the package catches a sibling failure', async () => {
  const f = await fixture();
  f.state.failChild = f.state.catchChild = true;
  await expect(f.publish()).rejects.toMatchObject({ code: 'conflict' });
  expect(f.state.childTransaction).toBe(f.state.rootScope?.database);
  expect(await f.writes()).toEqual([]);
});

it('requires the sibling role permission in the original credential', async () => {
  const f = await fixture();
  await expect(
    f.publish({ ...locals, permissions: ['source.publish'] }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  expect(await f.writes()).toEqual([]);
});

it('refuses authorization revoked before the child or before commit', async () => {
  const root = await fixture();
  root.state.beforeChild = () => {
    root.state.allowSource = false;
  };
  await expect(root.publish()).rejects.toMatchObject({ code: 'forbidden' });
  expect(await root.writes()).toEqual([]);

  const child = await fixture();
  child.state.afterChild = () =>
    child.setComposition((state) => ({ ...state, delegations: [] }));
  await expect(child.publish()).rejects.toMatchObject({ code: 'forbidden' });
  expect(await child.writes()).toEqual([]);
});

it('refuses foreign, duplicate, or legacy-conflicting effects', async () => {
  const foreign = await fixture();
  foreign.state.port = 'fixture.target';
  await expect(foreign.publish()).rejects.toMatchObject({ code: 'forbidden' });
  expect(await foreign.writes()).toEqual([]);

  const duplicate = await fixture();
  duplicate.setComposition((state) => ({
    ...state,
    delegations: [...state.delegations, ...state.delegations],
  }));
  await expect(duplicate.publish()).rejects.toMatchObject({
    code: 'forbidden',
  });
  expect(await duplicate.writes()).toEqual([]);

  const unauthored = await fixture();
  unauthored.setComposition((state) => ({
    ...state,
    delegations: state.delegations.map((grant) => ({
      ...grant,
      effect: '@test/target:different',
    })),
  }));
  await expect(unauthored.publish()).rejects.toMatchObject({
    code: 'forbidden',
  });
  expect(await unauthored.writes()).toEqual([]);

  const legacy = await fixture();
  legacy.setComposition((state) => ({
    ...state,
    relationships: {
      ...state.relationships,
      legacyEffects: [
        { event: '@test/source:published', effect: '@test/target:journal' },
      ],
    },
  }));
  await expect(legacy.publish()).rejects.toMatchObject({ code: 'unavailable' });
  expect(await legacy.writes()).toEqual([]);
});

it('rejects a non-transaction database, a legacy mount, or a detached child', async () => {
  const counterfeit = await fixture({ counterfeit: true });
  await expect(counterfeit.publish()).rejects.toMatchObject({
    code: 'unavailable',
  });
  expect(await counterfeit.writes()).toEqual([]);

  const legacy = await fixture({ legacy: true });
  await expect(legacy.publish()).rejects.toMatchObject({ code: 'unavailable' });
  expect(await legacy.writes()).toEqual([]);

  const detached = await fixture();
  detached.state.detachChild = true;
  await expect(detached.publish()).rejects.toMatchObject({ code: 'conflict' });
  expect(await detached.writes()).toEqual([]);
});

it('refuses a replacement registration with identical names and calls', async () => {
  const f = await fixture();
  f.setComposition((state) => ({
    ...state,
    relationships: {
      ...state.relationships,
      installed: state.relationships.installed.map((installed) =>
        installed.packageName === '@test/target'
          ? {
              ...installed,
              offers: installed.offers?.map((offer) => ({
                ...offer,
                surface: { ...offer.surface },
              })),
            }
          : installed,
      ),
    },
  }));
  await expect(f.publish()).rejects.toMatchObject({ code: 'forbidden' });
  expect(await f.writes()).toEqual([]);
});

it('retains the ambient SQLite connection and rolls back with the outer transaction', async () => {
  const f = await fixture();
  assert(f.db.transaction);
  await expect(
    f.db.transaction(async (outer) => {
      f.state.requestDatabase = outer;
      await expect(f.publish()).resolves.toEqual({ result: 'published' });
      expect(await f.writes(outer)).toEqual([
        { label: 'participant' },
        { label: 'source' },
      ]);
      throw new Error('Outer transaction refused.');
    }),
  ).rejects.toThrow('Outer transaction refused.');
  expect(await f.writes()).toEqual([]);
});

it('runs on PGlite and rolls both writes back after a caught sibling failure', async () => {
  const f = await fixture({ type: 'pglite' });
  await expect(f.publish()).resolves.toEqual({ result: 'published' });
  const before = await f.writes();
  expect(before).toEqual([{ label: 'participant' }, { label: 'source' }]);
  f.state.failChild = f.state.catchChild = true;
  await expect(f.publish()).rejects.toMatchObject({ code: 'conflict' });
  expect(await f.writes()).toEqual(before);
});
