// The coordinator that lets one recipe's operation call another's inside one
// transaction. It knows no web framework: a SvelteKit host mounts it through
// `./sveltekit`, and a host with its own request handling (App Shell's engine)
// imports it from `@happyvertical/smrt-app-runtime/recipe-transactions`.
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  type RecipeRelationshipPlan,
  type RecipeRelationshipSelection,
  type ResolvedRecipeOffer,
  resolveRecipeRelationships,
} from '@happyvertical/smrt-core/cookbook/engine';
import {
  type HostOperationDefinition,
  OperationError,
  type OperationSurface,
  type OperationSurfaceOptions,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceHost,
  type RecipeSurfaceTransaction,
} from '@happyvertical/smrt-core/operation-surface';
import type { DatabaseInterface } from '@happyvertical/sql';
import { isTransactionHandle } from '@happyvertical/sql/query';

/** A package implementation statically admitted by the host. */
export interface RecipeSurfaceProvider {
  packageName: string;
  packageVersion: string;
  offerId: string;
  contractId: string;
  contractVersion: number;
  operations: readonly string[];
  surface: RecipeSurfaceDefinition;
  /** Exact operation surface supplied to the installed relationship registry. */
  registration?: OperationSurface<string>;
}

type RelationshipInput = Parameters<typeof resolveRecipeRelationships>[0];
type RunScoped = NonNullable<OperationSurfaceOptions<string>['runScoped']>;

/** Owner-approved authority for one source operation to call one bound port. */
export interface RecipeSurfaceDelegation {
  recipeId: string;
  sourceOperation: string;
  event: string;
  effect: string;
  phase: 'transaction';
  bindingId: string;
  operation: string;
}

/** The transaction delegations an owner can approve from a verified plan. */
export function recipeTransactionDelegations(
  plan: RecipeRelationshipPlan,
): RecipeSurfaceDelegation[] {
  return plan.triggers.flatMap(({ recipeId, packageName, trigger }) => {
    if (trigger.phase !== 'transaction') return [];
    const publishesOperation = plan.offers.some(
      ({ identity, operations }) =>
        identity.recipeId === recipeId &&
        identity.packageName === packageName &&
        Object.values(operations).includes(trigger.implementation),
    );
    const binding = plan.bindings.find(
      ({ consumer, binding }) =>
        consumer.id === recipeId && binding.id === trigger.binding,
    );
    if (
      !publishesOperation ||
      !binding ||
      !Object.hasOwn(binding.operations, trigger.operation)
    )
      return [];
    return [
      {
        recipeId,
        sourceOperation: trigger.implementation,
        event: trigger.event,
        effect: trigger.effect,
        phase: trigger.phase,
        bindingId: trigger.binding,
        operation: trigger.operation,
      },
    ];
  });
}

function sameDelegation(
  left: RecipeSurfaceDelegation,
  right: RecipeSurfaceDelegation,
): boolean {
  return (
    left.recipeId === right.recipeId &&
    left.sourceOperation === right.sourceOperation &&
    left.event === right.event &&
    left.effect === right.effect &&
    left.phase === right.phase &&
    left.bindingId === right.bindingId &&
    left.operation === right.operation
  );
}

/** Trusted inputs loaded from the tenant's saved definition and installed registry. */
export interface RecipeSurfaceComposition {
  relationships: Omit<RelationshipInput, 'scope' | 'selections' | 'choices'> & {
    scope: Omit<RelationshipInput['scope'], 'tenantId'>;
    selections: readonly RecipeRelationshipSelection[];
  };
  delegations: readonly RecipeSurfaceDelegation[];
}

export type RecipeSurfaceCompositionFor = (
  tenantId: string,
  transaction: DatabaseInterface,
) => RecipeSurfaceComposition | null | Promise<RecipeSurfaceComposition | null>;

type BoundOperation = HostOperationDefinition<string>;
interface Execution {
  operation: BoundOperation;
  open: boolean;
  started: boolean;
  pending?: Promise<unknown>;
  failed: boolean;
  error?: unknown;
  database?: DatabaseInterface;
}

const unavailable = () =>
  new OperationError('unavailable', 'Recipe transaction is not available.');
const forbidden = () =>
  new OperationError('forbidden', 'Recipe delegation is not approved.');

const portKey = (bindingId: string, operation: string) =>
  JSON.stringify([bindingId, operation]);

function matchesOffer(
  provider: RecipeSurfaceProvider,
  offer: ResolvedRecipeOffer,
): boolean {
  return (
    provider.registration === offer.surface &&
    provider.surface.recipeId === offer.identity.recipeId &&
    provider.packageName === offer.identity.packageName &&
    provider.packageVersion === offer.packageVersion &&
    provider.offerId === offer.identity.offerId &&
    provider.contractId === offer.identity.interface &&
    provider.contractVersion === offer.identity.version
  );
}

export function createRecipeTransactionHost(options: {
  database: () => Promise<DatabaseInterface>;
  tenantId: string;
  source: RecipeSurfaceProvider;
  providers: ReadonlyMap<string, RecipeSurfaceProvider>;
  compositionFor: RecipeSurfaceCompositionFor;
  permitsSource: (
    operation: BoundOperation,
    transaction: DatabaseInterface,
  ) => Promise<boolean>;
  invokeParticipant: (
    provider: RecipeSurfaceProvider,
    transaction: DatabaseInterface,
    operation: string,
    check: (operation: BoundOperation) => Promise<boolean>,
    input: unknown,
  ) => ReturnType<OperationSurface<string>['invoke']>;
}): {
  database: () => Promise<DatabaseInterface>;
  transaction: NonNullable<RecipeSurfaceHost['transaction']>;
  runScoped: RunScoped;
} {
  const executions = new AsyncLocalStorage<Execution>();
  const { source, tenantId, providers } = options;

  async function resolve(execution: Execution, transaction: DatabaseInterface) {
    if (
      !execution.open ||
      !(await options.permitsSource(execution.operation, transaction))
    )
      throw forbidden();
    const configured = await options.compositionFor(tenantId, transaction);
    if (!configured || !Array.isArray(configured.relationships.selections))
      throw unavailable();
    const { relationships, delegations } = configured;
    const resolved = resolveRecipeRelationships({
      ...relationships,
      choices: undefined,
      scope: { ...relationships.scope, tenantId },
    });
    if (!resolved.ok) throw unavailable();
    const sourceOffers = resolved.plan.offers.filter((offer) =>
      matchesOffer(source, offer),
    );
    if (
      sourceOffers.length !== 1 ||
      !Object.values(sourceOffers[0].operations).includes(
        execution.operation.name,
      ) ||
      !source.operations.includes(execution.operation.name) ||
      source.registration?.operations.find(
        ({ name }) => name === execution.operation.name,
      )?.permission !== execution.operation.permission
    )
      throw forbidden();

    const proposed = recipeTransactionDelegations(resolved.plan);
    const ports = new Map<
      string,
      {
        provider: RecipeSurfaceProvider;
        name: string;
        grant: RecipeSurfaceDelegation;
      }
    >();
    for (const entry of delegations) {
      if (
        entry.recipeId !== source.surface.recipeId ||
        entry.sourceOperation !== execution.operation.name
      )
        continue;
      const key = portKey(entry.bindingId, entry.operation);
      const bindings = resolved.plan.bindings.filter(
        ({ consumer, binding }) =>
          consumer.id === source.surface.recipeId &&
          binding.id === entry.bindingId,
      );
      const binding = bindings[0];
      if (
        bindings.length !== 1 ||
        binding.provider.identity.recipeId === source.surface.recipeId ||
        !Object.hasOwn(binding.operations, entry.operation) ||
        ports.has(key) ||
        !proposed.some((candidate) => sameDelegation(candidate, entry))
      )
        throw forbidden();
      const name = binding.operations[entry.operation];
      const target = providers.get(binding.provider.identity.recipeId);
      if (
        !target ||
        !matchesOffer(target, binding.provider) ||
        !target.operations.includes(name)
      )
        throw forbidden();
      ports.set(key, { provider: target, name, grant: { ...entry } });
    }
    return ports;
  }

  async function compound<T>(
    execution: Execution,
    transaction: DatabaseInterface,
    run: (scope: RecipeSurfaceTransaction) => Promise<T>,
  ): Promise<T> {
    if (!isTransactionHandle(transaction)) throw unavailable();
    const initial = await resolve(execution, transaction);
    let active = true;
    let pending: Promise<Record<string, unknown>> | undefined;
    let failed = false;
    let failure: unknown;

    const refresh = async () => {
      const live = await resolve(execution, transaction);
      if (
        live.size !== initial.size ||
        [...initial].some(([key, expected]) => {
          const actual = live.get(key);
          return (
            actual?.provider !== expected.provider ||
            actual.name !== expected.name ||
            !sameDelegation(actual.grant, expected.grant)
          );
        })
      )
        throw forbidden();
      return live;
    };

    execution.database = transaction;
    try {
      const result = await run(
        Object.freeze({
          database: transaction,
          invoke(bindingId: string, operation: string, input?: unknown) {
            if (!active) return Promise.reject(unavailable());
            if (
              typeof bindingId !== 'string' ||
              typeof operation !== 'string'
            ) {
              failed = true;
              failure = forbidden();
              return Promise.reject(failure);
            }
            if (pending || failed) {
              failed = true;
              failure = new OperationError(
                'conflict',
                'A sibling operation is already in progress or failed.',
              );
              return Promise.reject(failure);
            }
            const key = portKey(bindingId, operation);
            pending = (async () => {
              const port = (await refresh()).get(key);
              if (!active || !port) throw forbidden();
              const permission = port.provider.registration?.operations.find(
                ({ name }) => name === port.name,
              )?.permission;
              return options.invokeParticipant(
                port.provider,
                transaction,
                port.name,
                async (target) =>
                  active &&
                  target.name === port.name &&
                  target.permission === permission &&
                  (await refresh()).has(key),
                input,
              );
            })()
              .catch((error: unknown) => {
                failed = true;
                failure = error;
                throw error;
              })
              .finally(() => {
                pending = undefined;
              });
            // A detached call is still drained and poisons the enclosing transaction.
            void pending.catch(() => undefined);
            return pending;
          },
        }),
      );
      active = false;
      if (pending)
        throw new OperationError(
          'conflict',
          'A sibling operation is still in progress.',
        );
      if (failed) throw failure;
      await refresh();
      return result;
    } finally {
      active = false;
      await pending?.catch(() => undefined);
      execution.database = undefined;
    }
  }

  return {
    database: () => {
      const execution = executions.getStore();
      if (execution && !execution.open) return Promise.reject(unavailable());
      return execution?.database
        ? Promise.resolve(execution.database)
        : options.database();
    },
    transaction<T>(
      run: (scope: RecipeSurfaceTransaction) => Promise<T>,
    ): Promise<T> {
      const execution = executions.getStore();
      if (!execution?.open || execution.started)
        return Promise.reject(unavailable());
      execution.started = true;
      const work = (async () => {
        const db = await options.database();
        if (!db.transaction) throw unavailable();
        return db.transaction((transaction) =>
          compound<T>(execution, transaction, run),
        );
      })()
        .catch((error: unknown) => {
          execution.failed = true;
          execution.error = error;
          throw error;
        })
        .finally(() => {
          execution.pending = undefined;
        });
      execution.pending = work;
      void work.catch(() => undefined);
      return work;
    },
    runScoped: async ({ operation }, run) => {
      const execution: Execution = {
        operation,
        open: true,
        started: false,
        failed: false,
      };
      return executions.run(execution, async () => {
        try {
          const result = await run();
          if (execution.pending) throw unavailable();
          if (execution.failed) throw execution.error;
          return result;
        } finally {
          execution.open = false;
          await execution.pending?.catch(() => undefined);
        }
      });
    },
  };
}
