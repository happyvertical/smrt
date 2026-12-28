import { AsyncLocalStorage } from 'node:async_hooks';
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { isApprovalOwner } from '@happyvertical/smrt-app-runtime';
import {
  type ApprovedRecipeSurface,
  createRecipeSurfaceMount,
  type RecipeSurfaceComposition,
  type RecipeSurfaceDelegation,
  type RecipeSurfaceProvider,
  recipeTransactionDelegations,
  type SmrtRuntimeLocals,
  type SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import { MINOR_UNITS_HINT } from '@happyvertical/smrt-chat';
import {
  assertQueryAccess,
  ObjectRegistry,
  publicSerializerOf,
  QueryFieldError,
} from '@happyvertical/smrt-core';
import {
  coveredModels,
  createCookbookEngine,
  type EngineCatalog,
  type InstalledRecipeRelationships,
  type RecipeRelationshipSelection,
  type ResolvedRecipeBinding,
  resolveRecipeRelationships,
} from '@happyvertical/smrt-core/cookbook/engine';
import {
  type HostOperationDefinition,
  OperationError,
  type OperationHostTool,
  validateOperationInput,
} from '@happyvertical/smrt-core/operation-surface';
import {
  getRuntimeModelReadiness,
  isRuntimeModelEnabled,
} from '@happyvertical/smrt-core/runtime-exposure';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { Cookbook } from '@happyvertical/smrt-types';
import { PermissionResolver } from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import { isTransactionHandle } from '@happyvertical/sql/query';
import type { RequestEvent } from '@sveltejs/kit';
import type { RecordField } from './record-tools.js';
import { dayBounds } from './record-tools.js';
import type { createCookbookHostState } from './state.js';
import type {
  NativeWorkbookOperations,
  WorkbookOperation,
  WorkbookOwnerAccess,
} from './workbook-apply-types.js';

export type NativeRecipeSettings = Record<
  string,
  Record<string, Record<string, unknown>>
>;

type SetupOperation = {
  recipeId: string;
  operation: string;
  /** It adds or corrects a record of the owner's, so an assistant may propose it. */
  addsRecord?: boolean;
};

/** The permission-checked reads the host lends to a stock-level lookup. */
export interface NativeStockLevelsReader {
  pageSkus(page: number): Promise<{
    rows: { id: string; label: string }[];
    more: boolean;
  }>;
  skusByIds(ids: readonly string[]): Promise<{ id: string; label: string }[]>;
  pageLocations(page: number): Promise<{
    rows: { id: string; label: string }[];
    more: boolean;
  }>;
  locationsByIds(
    ids: readonly string[],
  ): Promise<{ id: string; label: string }[]>;
  levelsForSku(
    skuId: string,
  ): Promise<{ locationId: string; state: string; qty: number }[]>;
  unitFor(
    skuId: string,
  ): { unit: string | null; conflict?: boolean } | undefined;
  /** `false` for a product whose stock is not counted (#6503). */
  isStockCounted?(skuId: string): Promise<boolean>;
}

/**
 * A read-only stock-level lookup mounted over the same screen projection the
 * Stock levels view uses (#6293). It is not a provider operation, so the
 * owner's approved authority fingerprint is unchanged. Offered only while the
 * Inventory stock recipe is approved and active for the tenant.
 */
export interface NativeStockLevelsRead {
  definition: HostOperationDefinition;
  /** Permissions the caller needs; the first is the tool's scope slug. */
  requires: readonly string[];
  /** The Inventory stock recipe that must be approved. */
  recipeId: string;
  models: { sku: string; location: string; level: string };
  /** Approved per-SKU units for one tenant, read inside its admitted executor. */
  units(input: {
    tenantId: string;
    database: DatabaseInterface;
  }): Promise<(skuId: string) => { unit: string | null; conflict?: boolean }>;
  /** Absent with an older Inventory: every product then reads as counted. */
  counted?(input: {
    tenantId: string;
    database: DatabaseInterface;
  }): (skuId: string) => Promise<boolean>;
  resolve(reader: NativeStockLevelsReader, input: unknown): Promise<unknown>;
}

/** An import review shows the products, locations and stock in the app. */
const workbookRecordReads = [
  'products.read',
  'skus.read',
  'inventorylocations.read',
  'stocklevels.read',
] as const;

/** Recipe operation inputs that are amounts in minor units. */
export const OPERATION_MONEY: ReadonlySet<string> = new Set(['unitPrice']);
/** The same schema, saying which numbers are cents. */
function withMinorUnits(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withMinorUnits);
  if (!schema || typeof schema !== 'object') return schema;
  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [
      key,
      OPERATION_MONEY.has(key) && value && typeof value === 'object'
        ? { ...value, description: MINOR_UNITS_HINT }
        : withMinorUnits(value),
    ]),
  );
}

/** Whether the owner or an installed recipe keeps this field off every page. */
export function isFieldHidden(
  cookbook: {
    recipes: readonly string[];
    policies: readonly {
      objectRef: string;
      fieldName: string;
      visibility?: string | null;
    }[];
  },
  recipes: readonly { id: string; options?: unknown }[],
  modelIds: ReadonlySet<string>,
  field: string,
): boolean {
  return (
    cookbook.policies.some(
      (policy) =>
        modelIds.has(policy.objectRef) &&
        policy.fieldName === field &&
        policy.visibility === 'hidden',
    ) ||
    recipes.some(
      (recipe) =>
        cookbook.recipes.includes(recipe.id) &&
        [...modelIds].some((id) => {
          const options = recipe.options as
            | Record<
                string,
                { fields?: Record<string, { visibility?: string }> }
              >
            | undefined;
          return own(own(options, id)?.fields, field)?.visibility === 'hidden';
        }),
    )
  );
}

/** How a list reads in the assistant's lookups and reports. */
export interface NativeListLookup {
  label: string;
  about?: string;
  date?: string;
  currency?: string;
  /** Another list that may hold the answer when this one does not. */
  seeAlso?: string;
  /** The field holding each quantity's unit, when a row has its own. */
  unit?: string;
  /** A row whose record here cannot be named is left out, as on its page. */
  namedBy?: string;
  /** The item field whose approved stock unit applies to each quantity. */
  unitOf?: string;
  /** Names for id fields, such as `skuId` shown as `product`. */
  names?: Readonly<Record<string, string>>;
  /** Facts kept on the record a row belongs to, copied onto the row. */
  parent?: {
    field: string;
    models: readonly string[];
    fields: readonly string[];
  };
  /** Values worked out from a row, and what they are. */
  derived?: readonly RecordField[];
  derive?: (row: Readonly<Record<string, unknown>>) => Record<string, unknown>;
}

/** A static, manifest-verified package registry supplied by the compiled host. */
export interface NativeCookbookRecipeOptions {
  stockLevels?: NativeStockLevelsRead;
  providers: readonly RecipeSurfaceProvider[];
  /** Package writes used exclusively through a separate owner-reviewed setup. */
  setupOperations?: readonly SetupOperation[];
  installed: readonly InstalledRecipeRelationships[];
  workbook?: NativeWorkbookOperations;
  authorizeBinding?: (
    candidate: ResolvedRecipeBinding,
    settings: Readonly<Record<string, unknown>>,
  ) => boolean;
  references?: Readonly<
    Record<
      string,
      {
        labelField: string;
        permission: string;
        readFields?: readonly string[];
        filterFields?: readonly string[];
        /**
         * Models whose rows point at this one. While any of them is enabled,
         * this model's label fields can be read here, so their rows can be
         * named. It gains no screen, REST route or tool of its own.
         */
        namesRowsOf?: readonly string[];
        /**
         * What the owner has hidden, which a list then leaves out: this
         * model's rows switched off by `field`, or the rows whose every
         * `through` record is, matched by its `key`. Reads by id still answer,
         * so history keeps its names.
         */
        hidden?: { field: string; through?: { model: string; key: string } };
        /** The order a list shows, such as newest first. Defaults to the id. */
        orderBy?: string;
        /** Offers this list to the assistant's lookups and reports. */
        lookup?: NativeListLookup;
      }
    >
  >;
  /** Verify dynamic binding targets using only this tenant's admitted executor. */
  validateBindingSettings?: (input: {
    tenantId: string;
    database: DatabaseInterface;
    binding: ResolvedRecipeBinding;
    settings: Readonly<Record<string, unknown>>;
  }) => boolean | Promise<boolean>;
  /** Qualified models that are read-only outside native operations. */
  readOnlyModels?: readonly string[];
  legacyEffects?: NonNullable<
    Parameters<typeof resolveRecipeRelationships>[0]['legacyEffects']
  >;
}

interface NativeRecipeAuthority {
  operations: readonly ApprovedRecipeSurface[];
  selections: readonly RecipeRelationshipSelection[];
  delegations: readonly RecipeSurfaceDelegation[];
  settings: NativeRecipeSettings;
}

export interface NativeRecipeApproval extends NativeRecipeAuthority {
  id: string;
  actor: string;
  fingerprint: string;
}

type LocalState = Awaited<ReturnType<typeof createCookbookHostState>>;
type ModelRow = { id: string } & Record<
  string,
  string | number | boolean | null
>;

const nativePageSize = 50;
const maxNativeSelectedIds = 1_000;
const maxNativeIdLength = 200;
/** Stock settings for 20,000 products, with room for long unit names. */
const maxNativeApprovalBytes = 8 * 1024 * 1024;
const PAST_SALE_LINES = '@happyvertical/smrt-commerce:HistoricalSaleSourceRow';
const maxNativeSearchLength = 100;

type RowRead =
  | { filter: { field: string; value: string } }
  | { ids: readonly string[] }
  | {
      page: number;
      /** Rows a page, for a lookup that reads a whole list. */
      size?: number;
      /** Only rows from around these days; the caller settles the exact edge. */
      between?: { field: string; from?: string; to?: string };
      search: string;
      among?: { field: string; values: readonly string[] };
      /** Leave hidden records out, or read nothing else. All by default. */
      hidden?: 'omit' | 'only';
    };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function own<T>(
  map: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  return map && Object.hasOwn(map, key) ? map[key] : undefined;
}

function publicDatetime(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (value instanceof Date)
    return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
  if (typeof value !== 'string') return undefined;

  // Some package serializers already emit the canonical wire value.
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) && instant.toISOString() === value
    ? value
    : undefined;
}

function fingerprint(value: unknown): string {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_key, entry: unknown) =>
        record(entry)
          ? Object.fromEntries(
              Object.keys(entry)
                .sort()
                .map((key) => [key, entry[key]]),
            )
          : entry,
      ),
    )
    .digest('hex');
}

function caller(locals: object) {
  const { user, tenantId, permissions, principalKind } =
    locals as SmrtRuntimeLocals;
  if (
    !user?.id ||
    !tenantId ||
    (principalKind !== 'human' && principalKind !== 'agent')
  )
    return null;
  return {
    tenantId,
    actor: {
      id: user.id,
      type: principalKind === 'human' ? ('user' as const) : ('agent' as const),
    },
    permissions: [...(permissions ?? [])],
  };
}

/** Attach the native mount to durable approval in the local cookbook row. */
export function createNativeCookbookRecipes(options: {
  runtime: SmrtSvelteKitRuntime;
  installed: NativeCookbookRecipeOptions;
  ready: () => Promise<{ state: LocalState; catalog: EngineCatalog }>;
}) {
  const { runtime, installed } = options;
  const byRecipe = new Map(
    installed.providers.map((provider) => [
      provider.surface.recipeId,
      provider,
    ]),
  );
  /** Bound to the open database: a cached one may outlive a restart here. */
  const liveCollection = async (name: string) =>
    ObjectRegistry.getCollection(name, {
      ...runtime.classOptions(name),
      db: await runtime.database(),
    });
  // A setup that is also an everyday operation stays behind its approval.
  const proposable = (installed.setupOperations ?? []).filter(
    ({ addsRecord }) => addsRecord,
  );
  const setupOperations = (installed.setupOperations ?? []).map((setup) => {
    const provider = byRecipe.get(setup.recipeId);
    if (
      !provider?.operations.includes(setup.operation) ||
      !provider.registration?.operations.some(
        ({ name }) => name === setup.operation,
      )
    )
      throw new Error(
        'A native setup operation must match its installed provider.',
      );
    return { ...setup };
  });
  const isSetup = (recipeId: string, operation: string) =>
    setupOperations.some(
      (entry) => entry.recipeId === recipeId && entry.operation === operation,
    );

  async function relationshipInput(
    tenantId: string,
    catalog: EngineCatalog,
    cookbook: Cookbook,
    settings: NativeRecipeSettings,
    database: DatabaseInterface,
  ) {
    const modelIds = [];
    for (const qualifiedName of coveredModels(catalog, cookbook)) {
      const model = ObjectRegistry.getExposureModel(qualifiedName);
      const table =
        model?.qualifiedName === qualifiedName ||
        model?.replacedQualifiedNames?.includes(qualifiedName)
          ? ObjectRegistry.getTableName(qualifiedName)
          : undefined;
      if (table && (await database.tableExists?.(table)))
        modelIds.push(qualifiedName);
    }
    return {
      catalog,
      cookbook,
      installed: installed.installed,
      legacyEffects: installed.legacyEffects,
      scope: {
        tenantId,
        modelIds,
        authorize: (binding: ResolvedRecipeBinding) =>
          installed.authorizeBinding?.(
            binding,
            own(own(settings, binding.consumer.id), binding.binding.id) ?? {},
          ) ?? true,
      },
    };
  }

  function compile(
    input: Awaited<ReturnType<typeof relationshipInput>>,
    settings: NativeRecipeSettings,
    selection: {
      choices?: readonly RecipeRelationshipSelection[];
      selections?: readonly RecipeRelationshipSelection[];
    },
    setup?: SetupOperation,
  ) {
    const active = new Set(input.cookbook.recipes);
    const mounted = new Set(input.scope.modelIds);
    const missing = [
      ...new Set(
        input.catalog.recipes
          .filter((recipe) => recipe.relationships && active.has(recipe.id))
          .flatMap((recipe) => recipe.models)
          .filter((id) => !mounted.has(id)),
      ),
    ];
    if (missing.length)
      return {
        ok: false as const,
        diagnostics: missing.map((id) => ({
          code: 'recipe_storage_unavailable',
          message: `Installed recipe storage is unavailable for ${id}.`,
        })),
      };
    const result = resolveRecipeRelationships({ ...input, ...selection });
    if (!result.ok) return result;
    const operations: ApprovedRecipeSurface[] = [];
    for (const offer of result.plan.offers) {
      const { identity } = offer;
      const provider = byRecipe.get(identity.recipeId);
      if (
        !provider ||
        provider.packageName !== identity.packageName ||
        provider.packageVersion !== offer.packageVersion ||
        provider.offerId !== identity.offerId ||
        provider.contractId !== identity.interface ||
        provider.contractVersion !== identity.version ||
        provider.registration !== offer.surface ||
        !provider.operations.length ||
        provider.operations.some(
          (name) => !Object.values(offer.operations).includes(name),
        )
      )
        return {
          ok: false as const,
          diagnostics: [
            {
              code: 'provider_mismatch',
              message:
                'An installed recipe operation surface does not match its package offer.',
            },
          ],
        };
      const admitted = provider.operations.filter((operation) =>
        setup
          ? setup.recipeId === identity.recipeId &&
            setup.operation === operation
          : !isSetup(identity.recipeId, operation),
      );
      if (admitted.length)
        operations.push({
          recipeId: identity.recipeId,
          packageName: identity.packageName,
          offerId: identity.offerId,
          contractId: identity.interface,
          contractVersion: identity.version,
          operations: admitted.sort(),
        });
    }
    for (const [recipeId, bindings] of Object.entries(settings))
      for (const bindingId of Object.keys(bindings))
        if (
          !result.plan.bindings.some(
            (entry) =>
              entry.consumer.id === recipeId && entry.binding.id === bindingId,
          )
        )
          return {
            ok: false as const,
            diagnostics: [
              {
                code: 'binding_settings',
                message: 'Settings must belong to a resolved recipe binding.',
              },
            ],
          };
    return {
      ok: true as const,
      bindings: result.plan.bindings,
      offers: result.plan.offers.map(({ identity, packageVersion }) => ({
        ...identity,
        packageVersion,
      })),
      authority: {
        operations,
        selections: result.plan.selections,
        delegations: setup
          ? []
          : recipeTransactionDelegations(result.plan).filter((delegation) => {
              if (isSetup(delegation.recipeId, delegation.sourceOperation))
                return false;
              const binding = result.plan.bindings.find(
                ({ consumer, binding }) =>
                  consumer.id === delegation.recipeId &&
                  binding.id === delegation.bindingId,
              );
              return (
                !!binding &&
                !isSetup(
                  binding.provider.identity.recipeId,
                  binding.operations[delegation.operation],
                )
              );
            }),
        settings,
      } satisfies NativeRecipeAuthority,
    };
  }

  async function validSettings(
    database: DatabaseInterface,
    tenantId: string,
    bindings: readonly ResolvedRecipeBinding[],
    settings: NativeRecipeSettings,
  ) {
    if (!installed.validateBindingSettings) return true;
    for (const binding of bindings)
      if (
        !(await installed.validateBindingSettings({
          tenantId,
          database,
          binding,
          settings:
            own(own(settings, binding.consumer.id), binding.binding.id) ?? {},
        }))
      )
        return false;
    return true;
  }

  async function current(tenantId: string, tx?: DatabaseInterface) {
    const { state, catalog } = await options.ready();
    const saved = await state.nativeState(tenantId, tx);
    if (!saved?.approval) return null;
    const { approval, cookbook } = saved;
    const database = tx ?? (await runtime.database());
    if (
      !(await isApprovalOwner(database, {
        id: approval.actor,
        tenantId,
      }))
    )
      return null;
    const input = await relationshipInput(
      tenantId,
      catalog,
      cookbook,
      approval.settings,
      database,
    );
    const verified = compile(input, approval.settings, {
      selections: approval.selections,
    });
    if (
      !verified.ok ||
      fingerprint(verified.authority) !== approval.fingerprint ||
      !(await validSettings(
        database,
        tenantId,
        verified.bindings,
        approval.settings,
      ))
    )
      return null;
    return { approval, input, authority: verified.authority };
  }

  const mount = createRecipeSurfaceMount(runtime, {
    providers: installed.providers,
    approvalFor: async (tenantId, tx) =>
      (await current(tenantId, tx))?.authority.operations ?? null,
    compositionFor: async (
      tenantId,
      tx,
    ): Promise<RecipeSurfaceComposition | null> => {
      const checked = await current(tenantId, tx);
      if (!checked) return null;
      const { input, authority } = checked;
      return {
        relationships: {
          ...input,
          scope: {
            modelIds: input.scope.modelIds,
            authorize: input.scope.authorize,
          },
          selections: authority.selections,
        },
        delegations: authority.delegations,
      };
    },
  });

  const json = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: { 'cache-control': 'no-store' } });

  async function ownerSession(event: RequestEvent) {
    const principal = caller(event.locals);
    if (principal?.actor.type !== 'user') return null;
    const { tenantId, actor } = principal;
    const sessionToken = event.cookies.get(runtime.sessionCookie.name);
    const local = await runtime.localRuntime();
    const session = sessionToken
      ? await local.restoreSession(sessionToken)
      : null;
    if (
      !session ||
      session.user.id !== actor.id ||
      session.tenantId !== tenantId ||
      session.parent ||
      session.permissionCeiling !== null ||
      !['local-bootstrap', 'password', 'passkey'].includes(
        session.authMethod ?? '',
      )
    )
      return null;
    const owner = (tx: DatabaseInterface) =>
      isApprovalOwner(tx, { id: actor.id, tenantId });
    return (await owner(await runtime.database()))
      ? { principal, sessionId: session.sessionId, owner }
      : null;
  }

  const setupGrant = new AsyncLocalStorage<{
    tenantId: string;
    database: DatabaseInterface;
    approval: ApprovedRecipeSurface;
  }>();
  const workbookConfig = installed.workbook;
  const workbookTargets = workbookConfig
    ? Object.values(workbookConfig.operations)
    : [];
  if (
    workbookTargets.some(
      (target) =>
        !byRecipe.get(target.recipeId)?.operations.includes(target.operation),
    )
  )
    throw new Error('A workbook operation must match its installed provider.');
  const setupReviewKey = randomBytes(32);
  const setupMount =
    setupOperations.length || workbookTargets.length
      ? createRecipeSurfaceMount(
          {
            databaseConfig: () => setupGrant.getStore()?.database,
            secretMasterKey: () => runtime.secretMasterKey(),
          },
          {
            providers: installed.providers.filter(({ surface }) =>
              [...setupOperations, ...workbookTargets].some(
                ({ recipeId }) => surface.recipeId === recipeId,
              ),
            ),
            approvalFor: (tenantId) => {
              const grant = setupGrant.getStore();
              return grant?.tenantId === tenantId ? [grant.approval] : null;
            },
          },
        )
      : undefined;

  /** Runs one reviewed setup write inside the caller's transaction. */
  async function applySetup(
    tx: DatabaseInterface,
    by: { tenantId: string; actorId: string; locals: object },
    recipeId: string,
    checked: NonNullable<Awaited<ReturnType<typeof setupProposal>>>,
    input: Record<string, unknown>,
  ) {
    if (!setupMount)
      throw new OperationError('unavailable', 'Setup is unavailable.');
    const { tenantId, actorId } = by;
    const { permission, name: operation } = checked.operation;
    const { permissions } = await (
      await PermissionResolver.create({ db: tx })
    ).resolvePermissions(actorId, tenantId);
    if (!permissions.has(permission))
      throw new OperationError(
        'forbidden',
        'The setup operation is not permitted.',
      );
    const result = await setupGrant.run(
      { tenantId, database: tx, approval: checked.approval },
      () =>
        setupMount.invoke(
          recipeId,
          operation,
          { ...by.locals, permissions: [permission] },
          input,
        ),
    );
    const { state } = await options.ready();
    await state.auditNativeSetup(
      tenantId,
      { actor: actorId, revision: checked.revision, recipeId, operation },
      tx,
    );
    return result;
  }

  async function setupProposal(
    tenantId: string,
    recipeId: string,
    operationName: string,
    database: DatabaseInterface,
  ) {
    const { state, catalog } = await options.ready();
    const saved = await state.nativeState(tenantId, database);
    const available = new Set(saved?.cookbook.recipes ?? []);
    const recipe = catalog.recipes.find((item) => item.id === recipeId);
    if (
      !saved ||
      !available.has(recipeId) ||
      !recipe?.relationships ||
      recipe.relationships.bindings?.some((binding) => binding.required) ||
      recipe.relationships.triggers?.some(
        (trigger) => trigger.implementation === operationName,
      )
    )
      return null;

    // Dependencies come only from already active recipes. Other, unconfigured
    // operation recipes do not participate in this narrow setup approval.
    const setupCatalog = {
      ...catalog,
      recipes: catalog.recipes.filter((item) => available.has(item.id)),
    };
    const cookbook = createCookbookEngine({
      catalog: setupCatalog,
      cookbook: {
        $schema: saved.cookbook.$schema,
        version: 1,
        recipes: [recipeId],
        features: [],
        policies: [],
      },
    }).cookbook();
    const resolved = compile(
      await relationshipInput(tenantId, setupCatalog, cookbook, {}, database),
      {},
      {},
      { recipeId, operation: operationName },
    );
    if (!resolved.ok) return null;
    const approved = resolved.authority.operations.find(
      (offer) => offer.recipeId === recipeId,
    );
    const operation = byRecipe
      .get(recipeId)
      ?.surface.operations.find(({ name }) => name === operationName);
    if (
      !approved?.operations.includes(operationName) ||
      !operation ||
      operation.effect !== 'write' ||
      !operation.idempotent ||
      operation.openWorld ||
      operation.secretFields?.length
    )
      return null;
    return {
      approval: { ...approved, operations: [operationName] },
      operation,
      revision: saved.revision,
      authority: resolved.authority,
    };
  }

  const workbookOwner: WorkbookOwnerAccess | undefined =
    workbookConfig && setupMount
      ? async (event) => {
          const authenticated = await ownerSession(event);
          if (!authenticated)
            throw new OperationError(
              'forbidden',
              'Workbook review needs an owner session.',
            );
          const { principal, owner } = authenticated;
          const { tenantId, actor } = principal;
          const database = await runtime.database();
          return {
            tenantId,
            actorId: actor.id,
            database,
            async history() {
              const history = workbookConfig.history;
              const { state } = await options.ready();
              const saved = await state.nativeState(tenantId, database);
              if (
                !history ||
                !saved?.cookbook.recipes.includes(history.recipeId)
              )
                throw new OperationError(
                  'not_found',
                  'Historical sales are unavailable in this cookbook.',
                );
              const permission = history.readPermission.slug;
              const permissions = (
                await (
                  await PermissionResolver.create({ db: database })
                ).resolvePermissions(actor.id, tenantId)
              ).permissions;
              if (
                !principal.permissions.includes(permission) ||
                !permissions.has(permission)
              )
                throw new OperationError(
                  'forbidden',
                  'Historical sales are not permitted.',
                );
              const context = { tenantId, permissions: [permission] };
              return {
                list: (filters) => history.list(database, context, filters),
                get: (id) => history.get(database, context, id),
                report: (period) => history.report(database, context, period),
              };
            },
            async missing(needs) {
              const { state, catalog } = await options.ready();
              const saved = await state.nativeState(tenantId, database);
              const active = new Set(saved?.cookbook.recipes ?? []);
              const { cookbookRecipeId, operations, history } = workbookConfig;
              return [
                cookbookRecipeId,
                operations.product.recipeId,
                ...(needs.opening
                  ? [operations.location.recipeId, operations.opening.recipeId]
                  : []),
                ...(needs.history && history ? [history.recipeId] : []),
              ].flatMap((id, index, all) => {
                const recipe = catalog.recipes.find((item) => item.id === id);
                return recipe && !active.has(id) && all.indexOf(id) === index
                  ? [{ id, label: recipe.label }]
                  : [];
              });
            },
            async authority(executor, needs) {
              if (!(await owner(executor)))
                throw new OperationError(
                  'forbidden',
                  'Workbook review needs an owner session.',
                );
              const { state, catalog } = await options.ready();
              const saved = await state.nativeState(tenantId, executor);
              if (
                !saved?.cookbook.recipes.includes(
                  workbookConfig.cookbookRecipeId,
                ) ||
                (saved.approval && !(await current(tenantId, executor)))
              )
                throw new OperationError(
                  'conflict',
                  'Review the current cookbook and its operation settings.',
                );
              const permissions = (
                await (
                  await PermissionResolver.create({ db: executor })
                ).resolvePermissions(actor.id, tenantId)
              ).permissions;
              function requirePermission(permission: string) {
                if (
                  !principal.permissions.includes(permission) ||
                  !permissions.has(permission)
                )
                  throw new OperationError(
                    'forbidden',
                    'A required workbook operation is not permitted.',
                  );
              }
              const granted = new Map<
                WorkbookOperation,
                NonNullable<Awaited<ReturnType<typeof setupProposal>>>
              >();
              const names: WorkbookOperation[] = [
                'product',
                ...(needs.opening ? (['location', 'opening'] as const) : []),
                ...(needs.correction ? (['correction'] as const) : []),
              ];
              for (const name of names) {
                const target = workbookConfig.operations[name];
                const active = await setupProposal(
                  tenantId,
                  target.recipeId,
                  target.operation,
                  executor,
                );
                if (!active || active.revision !== saved.revision)
                  throw new OperationError(
                    'conflict',
                    'Activate the workbook cookbook before confirming this import.',
                  );
                requirePermission(active.operation.permission);
                granted.set(name, active);
              }
              const history = needs.history
                ? workbookConfig.history
                : undefined;
              const historyManifest =
                history &&
                installed.installed.find(({ recipes }) =>
                  recipes.some(({ id }) => id === history.recipeId),
                );
              if (needs.history) {
                const recipe = catalog.recipes.find(
                  (item) => item.id === history?.recipeId,
                );
                if (
                  !history ||
                  !historyManifest?.packageVersion ||
                  !recipe ||
                  !saved.cookbook.recipes.includes(history.recipeId)
                )
                  throw new OperationError(
                    'conflict',
                    'Activate historical sales storage before confirming its import.',
                  );
                for (const model of recipe.models) {
                  const table = ObjectRegistry.getTableName(model);
                  if (!table || !(await executor.tableExists?.(table)))
                    throw new OperationError(
                      'conflict',
                      'Historical sales storage is unavailable in the current cookbook.',
                    );
                }
                requirePermission(history.permission.slug);
              }
              const assertTransaction = () => {
                if (!isTransactionHandle(executor))
                  throw new OperationError(
                    'unavailable',
                    'Workbook apply requires a transaction.',
                  );
              };
              const contracts = {
                granted: [...granted].map(([name, active]) => ({
                  name,
                  authority: active.authority,
                  permission: active.operation.permission,
                  schema: active.operation.inputSchema,
                  providerVersion: byRecipe.get(active.approval.recipeId)
                    ?.packageVersion,
                })),
                history: history && {
                  recipeId: history.recipeId,
                  permission: history.permission.slug,
                  packageName: historyManifest?.packageName,
                  packageVersion: historyManifest?.packageVersion,
                },
              };
              const base = {
                cookbook: saved.cookbook,
                approval: saved.approval,
                ...contracts,
              };
              let catalogLookup:
                | ReturnType<typeof workbookConfig.catalog>
                | undefined;
              return {
                fingerprint: fingerprint({ ...base, revision: saved.revision }),
                previousFingerprint:
                  saved.revision > 0
                    ? fingerprint({ ...base, revision: saved.revision - 1 })
                    : undefined,
                contractFingerprint: fingerprint(contracts),
                async invoke(name, input) {
                  assertTransaction();
                  const active = granted.get(name);
                  if (!active)
                    throw new OperationError(
                      'forbidden',
                      'Workbook operation was not reviewed.',
                    );
                  return setupGrant.run(
                    { tenantId, database: executor, approval: active.approval },
                    () =>
                      setupMount.invoke(
                        active.approval.recipeId,
                        active.operation.name,
                        {
                          tenantId,
                          user: { id: actor.id },
                          principalKind: 'human',
                          permissions: [active.operation.permission],
                        },
                        input,
                      ),
                  );
                },
                async resolveProduct(item) {
                  assertTransaction();
                  catalogLookup ??= workbookConfig.catalog(executor, tenantId);
                  return (await catalogLookup)(item);
                },
                async records() {
                  for (const permission of workbookRecordReads)
                    requirePermission(permission);
                  return withTenant({ tenantId, userId: actor.id }, () =>
                    workbookConfig.records(executor, tenantId),
                  );
                },
                async recordHistory(input) {
                  assertTransaction();
                  if (!history)
                    throw new OperationError(
                      'forbidden',
                      'Historical sales were not reviewed.',
                    );
                  return history.record(
                    executor,
                    { tenantId, actor, permissions: [history.permission.slug] },
                    input,
                  );
                },
              };
            },
          };
        }
      : undefined;

  async function readRows(
    qualifiedName: string,
    locals: object,
    read: RowRead,
  ): Promise<{
    rows: ModelRow[];
    more: boolean;
    searchable: boolean;
    /** False when this person cannot look here at all. */
    available?: boolean;
    /** What a row may hold here; a hidden field is left out. */
    fields?: string[];
  }> {
    const filter = 'filter' in read ? read.filter : undefined;
    const empty = { rows: [], more: false, searchable: false };
    const config = own(installed.references, qualifiedName);
    const principal = caller(locals);
    if (!config || !principal?.permissions.includes(config.permission))
      return empty;
    if (
      filter &&
      filter.field !== 'id' &&
      !config.filterFields?.includes(filter.field)
    )
      throw new OperationError('invalid', 'This record filter is unavailable.');
    if (filter && (!filter.value || filter.value.length > 200))
      throw new OperationError('invalid', 'A record identity is required.');
    if (
      'page' in read &&
      read.among &&
      (!config.filterFields?.includes(read.among.field) ||
        read.among.values.length > maxNativeSelectedIds ||
        read.among.values.some((value) => !value || value.length > 200))
    )
      throw new OperationError('invalid', 'This record filter is unavailable.');
    if (
      'ids' in read &&
      (read.ids.length > maxNativeSelectedIds ||
        read.ids.some((id) => !id || id.length > maxNativeIdLength))
    )
      throw new OperationError('invalid', 'Check the selected records.');
    if (
      'page' in read &&
      (!Number.isSafeInteger(read.page) ||
        read.page < 1 ||
        read.page > 20_000 ||
        read.search.length > maxNativeSearchLength)
    )
      throw new OperationError('invalid', 'Check the record page or search.');
    const pageSize = ('page' in read && read.size) || nativePageSize;
    const { tenantId } = principal;
    const fields = [
      ...new Set([config.labelField, ...(config.readFields ?? [])]),
    ];
    return runtime.runAsPrincipal(
      {
        id: principal.actor.id,
        tenantId,
        scopes: principal.permissions,
        kind: principal.actor.type === 'user' ? 'human' : 'agent',
      },
      async (bound) => {
        const enabled = (name: string) =>
          isRuntimeModelEnabled(ObjectRegistry.getExposureModel(name), {
            surface: 'screen',
            tenantId,
          });
        // An app composed from recipes alone lists the stock but not the
        // items it counts; without them every stock row would be nameless.
        if (
          !bound?.scopes?.includes(config.permission) ||
          !(
            enabled(qualifiedName) ||
            (getRuntimeModelReadiness(qualifiedName) !== false &&
              config.namesRowsOf?.some(enabled))
          )
        )
          return empty;
        const { state, catalog } = await options.ready();
        const saved = await state.nativeState(
          tenantId,
          await runtime.database(),
        );
        const model = ObjectRegistry.getExposureModel(qualifiedName);
        if (!saved || !model?.qualifiedName) return empty;
        const modelIds = new Set([
          qualifiedName,
          model.qualifiedName,
          ...(model.replacedQualifiedNames ?? []),
        ]);
        const visible = fields.filter(
          (field) =>
            !isFieldHidden(saved.cookbook, catalog.recipes, modelIds, field),
        );
        const { qualifiedName: registeredName } = model;
        const declared = await ObjectRegistry.getAllFields(registeredName);
        const collection = await liveCollection(qualifiedName);
        if (filter && filter.field !== 'id' && !visible.includes(filter.field))
          return empty;
        function admitsWhere(where: Record<string, unknown>) {
          try {
            assertQueryAccess(
              registeredName,
              { where },
              { permissions: bound.scopes },
            );
            return true;
          } catch (error) {
            if (error instanceof QueryFieldError) return false;
            throw error;
          }
        }
        if (filter && !admitsWhere({ [filter.field]: filter.value }))
          return empty;
        const searchKey = `${config.labelField} like`;
        const searchable =
          visible.includes(config.labelField) &&
          declared.get(config.labelField)?.type === 'text' &&
          admitsWhere({ [searchKey]: '%' });
        const among = 'page' in read ? read.among : undefined;
        if (
          among &&
          (!visible.includes(among.field) ||
            !admitsWhere({ [`${among.field} in`]: [...among.values] }))
        )
          return empty;
        if ('page' in read && read.search && !searchable) return empty;
        const between: Record<string, string> = {};
        if ('page' in read && read.between) {
          const { field, from, to } = read.between;
          const days = dayBounds(from, to);
          if (days.from) between[`${field} >=`] = days.from;
          if (days.before) between[`${field} <`] = days.before;
          if (!visible.includes(field) || !admitsWhere(between)) return empty;
        }
        const { through, field: shownField } = config.hidden ?? {};
        // Which records are hidden is read from another model, or from a field
        // that can have a permission of its own.
        const linked = through && own(installed.references, through.model);
        const seesHidden = through
          ? !!linked && bound.scopes.includes(linked.permission)
          : !shownField || admitsWhere({ [shownField]: true });
        const wantHidden =
          'page' in read && seesHidden ? read.hidden : undefined;
        if ('page' in read && read.hidden === 'only' && !seesHidden)
          return empty;
        const shown: Record<string, unknown> = {};
        if (wantHidden && shownField && through) {
          const items = await liveCollection(through.model);
          const keys = async (where: Record<string, unknown>) =>
            new Set(
              (await items.list({ where: { tenantId, ...where } })).map(
                (item) =>
                  String(
                    (item as unknown as Record<string, unknown>)[through.key],
                  ),
              ),
            );
          const off = await keys({ [shownField]: false });
          const on = off.size
            ? await keys({
                [shownField]: true,
                [`${through.key} in`]: [...off],
              })
            : off;
          const ids = [...off].filter((id) => !on.has(id));
          if (!ids.length && wantHidden === 'only')
            return {
              rows: [],
              more: false,
              searchable,
              available: true,
              fields: visible,
            };
          if (ids.length)
            shown[wantHidden === 'only' ? 'id in' : 'id not in'] = ids;
        } else if (wantHidden && shownField)
          shown[shownField] = wantHidden === 'omit';
        const rows =
          'ids' in read
            ? await collection.listByIds([...new Set(read.ids)])
            : 'page' in read
              ? await collection.list({
                  limit: pageSize + 1,
                  offset: (read.page - 1) * pageSize,
                  // The id settles ties, so a row never moves between pages.
                  orderBy: config.orderBy
                    ? [config.orderBy, 'id ASC']
                    : 'id ASC',
                  ...(read.search ||
                  among ||
                  read.between ||
                  Object.keys(shown).length
                    ? {
                        where: {
                          ...shown,
                          ...between,
                          // Typed text is searched for as it is, wildcards included.
                          ...(read.search
                            ? {
                                [searchKey]: `%${read.search.replace(/[\\%_]/g, '\\$&')}%`,
                              }
                            : {}),
                          ...(among
                            ? { [`${among.field} in`]: [...among.values] }
                            : {}),
                        },
                      }
                    : {}),
                })
              : await collection.list({
                  where: { [read.filter.field]: read.filter.value },
                  limit: read.filter.field === 'id' ? 1 : 1001,
                });
        if (filter && rows.length > 1000)
          throw new OperationError(
            'unavailable',
            'This record has too many lines to display completely.',
          );
        const more = 'page' in read && rows.length > pageSize;
        const slice = more ? rows.slice(0, pageSize) : rows;
        const projected = slice.flatMap((row) => {
          const entity = row as unknown as Record<string, unknown>;
          if (entity.tenantId !== tenantId || typeof row.id !== 'string')
            return [];
          const values = publicSerializerOf(row)?.({
            permissions: bound.scopes,
          });
          if (!record(values)) return [];
          const projection: Record<string, string | number | boolean | null> =
            {};
          for (const field of visible) {
            if (field === 'id' || Object.hasOwn(Object.prototype, field))
              continue;
            const supplied = own(values, field);
            const value =
              declared.get(field)?.type === 'datetime'
                ? publicDatetime(supplied)
                : supplied;
            if (
              value === null ||
              typeof value === 'string' ||
              typeof value === 'number' ||
              typeof value === 'boolean'
            )
              projection[field] = value;
          }
          return [{ ...projection, id: row.id }];
        });
        return {
          rows: projected,
          more,
          searchable,
          available: true,
          fields: visible,
        };
      },
    );
  }

  const stockLevels = installed.stockLevels;

  /** The lookup for one principal, or null unless it is approved and permitted. */
  async function stockLevelsFor(principal: {
    tenantId: string;
    actor: { id: string; type: 'user' | 'agent' | 'system' };
    permissions: readonly string[];
  }): Promise<{
    slug: string;
    requires: readonly string[];
    tool: OperationHostTool;
  } | null> {
    if (
      !stockLevels ||
      principal.actor.type === 'system' ||
      !stockLevels.requires.every((slug) =>
        principal.permissions.includes(slug),
      )
    )
      return null;
    const { tenantId } = principal;
    const locals = {
      user: { id: principal.actor.id },
      tenantId,
      principalKind: principal.actor.type === 'user' ? 'human' : 'agent',
      permissions: [...principal.permissions],
    };
    const labelOf = (model: string) =>
      own(installed.references, model)?.labelField ?? 'name';
    const labelled = (model: string, rows: ModelRow[]) =>
      rows.flatMap((row) => {
        const label = row[labelOf(model)];
        return typeof label === 'string' ? [{ id: row.id, label }] : [];
      });
    const { models } = stockLevels;
    const database = await runtime.database();
    const checked = await current(tenantId, database);
    if (
      !checked?.authority.operations.some(
        ({ recipeId }) => recipeId === stockLevels.recipeId,
      ) ||
      !checked.input.cookbook.recipes.includes(stockLevels.recipeId)
    )
      return null;
    const { definition } = stockLevels;
    /** Every stock row, named; the lookup itself answers for one product. */
    const allStock = async (
      args: Record<string, unknown>,
      locals: object,
      units: Awaited<ReturnType<NativeStockLevelsRead['units']>>,
    ): Promise<Record<string, unknown>> => {
      const invalid = validateOperationInput(definition.inputSchema, args);
      if (invalid) throw new OperationError('invalid', invalid);
      const levels: ModelRow[] = [];
      let more = true;
      for (let n = 1; more && n <= 10; n++) {
        const read = await readRows(models.level, locals, {
          page: n,
          search: '',
        });
        levels.push(...read.rows);
        more = read.more;
      }
      const names = async (model: string, field: string) => {
        const ids = [
          ...new Set(
            levels.flatMap((row) =>
              typeof row[field] === 'string' ? [row[field] as string] : [],
            ),
          ),
        ];
        const found = new Map<string, string>();
        for (let at = 0; at < ids.length; at += maxNativeSelectedIds) {
          const { rows } = await readRows(model, locals, {
            ids: ids.slice(at, at + maxNativeSelectedIds),
          });
          for (const { id, label } of labelled(model, rows))
            found.set(id, label);
        }
        return found;
      };
      const products = await names(models.sku, 'skuId');
      const places = await names(models.location, 'locationId');
      const wanted =
        typeof args.location === 'string'
          ? args.location.trim().toLocaleLowerCase()
          : undefined;
      const stock = levels.flatMap((row) => {
        const product = products.get(String(row.skuId));
        const location = places.get(String(row.locationId));
        // A record the caller may not read is omitted, not shown as an id.
        if (
          !product ||
          !location ||
          !Number.isFinite(Number(row.qty)) ||
          (args.state !== undefined && row.state !== args.state) ||
          (args.locationId !== undefined &&
            row.locationId !== args.locationId) ||
          (wanted !== undefined &&
            !location.toLocaleLowerCase().includes(wanted))
        )
          return [];
        const { unit, conflict } = units(String(row.skuId));
        return [
          {
            product,
            skuId: String(row.skuId),
            location,
            locationId: String(row.locationId),
            state: row.state,
            qty: Number(row.qty),
            ...(unit && !conflict ? { unit } : {}),
          },
        ];
      });
      stock.sort((a, b) => a.product.localeCompare(b.product));
      return { status: 'ok', stock, more };
    };
    return {
      slug: stockLevels.requires[0],
      requires: stockLevels.requires,
      tool: {
        name: definition.tool,
        description:
          'Read current stock quantities and units. Give a product name (or its id) for one product, or leave it out to list everything in stock. Optionally give a location name (or id). When several products or locations match, the result lists them so the user can choose; never guess.',
        effect: 'read',
        idempotent: true,
        openWorld: false,
        inputSchema: definition.inputSchema as unknown as Record<
          string,
          unknown
        >,
        outputSchema: { type: 'object', additionalProperties: true },
        mapError: (error) =>
          error instanceof OperationError
            ? { code: error.code, message: error.message }
            : { code: 'internal', message: 'The stock lookup failed.' },
        async handler({ arguments: args }) {
          // Approval can lapse between listing and calling.
          if (!(await stockLevelsFor(principal)))
            throw new OperationError(
              'unavailable',
              'Stock levels are not available.',
            );
          const executor = await runtime.database();
          const units = await stockLevels.units({
            tenantId,
            database: executor,
          });
          const isStockCounted = stockLevels.counted?.({
            tenantId,
            database: executor,
          });
          if (args.product === undefined && args.skuId === undefined)
            return allStock(args, locals, units);
          const page = async (model: string, n: number) => {
            const read = await readRows(model, locals, { page: n, search: '' });
            return { rows: labelled(model, read.rows), more: read.more };
          };
          const result = await stockLevels.resolve(
            {
              pageSkus: (n) => page(models.sku, n),
              skusByIds: async (ids) =>
                labelled(
                  models.sku,
                  (await readRows(models.sku, locals, { ids })).rows,
                ),
              pageLocations: (n) => page(models.location, n),
              locationsByIds: async (ids) =>
                labelled(
                  models.location,
                  (await readRows(models.location, locals, { ids })).rows,
                ),
              levelsForSku: async (skuId) =>
                (
                  await readRows(models.level, locals, {
                    filter: { field: 'skuId', value: skuId },
                  })
                ).rows.flatMap((row) =>
                  typeof row.locationId === 'string' &&
                  typeof row.state === 'string' &&
                  Number.isFinite(Number(row.qty))
                    ? [
                        {
                          locationId: row.locationId,
                          state: row.state,
                          qty: Number(row.qty),
                        },
                      ]
                    : [],
                ),
              unitFor: units,
              ...(isStockCounted ? { isStockCounted } : {}),
            },
            args,
          );
          return result as Record<string, unknown>;
        },
      },
    };
  }

  /** Approved units for the Stock levels view; empty when none are approved. */
  async function stockUnits(locals: object, skuIds: readonly string[]) {
    const principal = caller(locals);
    if (!stockLevels || !principal) return new Map<string, string>();
    const { tenantId } = principal;
    const lookup = await stockLevels.units({
      tenantId,
      database: await runtime.database(),
    });
    return new Map(
      skuIds.flatMap((id) => {
        const { unit, conflict } = lookup(id);
        return unit && !conflict ? [[id, unit] as const] : [];
      }),
    );
  }

  return {
    ...mount,
    async mcp(principal: Parameters<typeof mount.mcp>[0]) {
      const listed = await mount.mcp(principal);
      return {
        ...listed,
        tools: listed.tools.map((tool) => ({
          ...tool,
          inputSchema: withMinorUnits(tool.inputSchema) as Record<
            string,
            unknown
          >,
        })),
      };
    },
    stockLevels: stockLevelsFor,
    stockUnits,
    workbookOwner,
    async rest(event: RequestEvent) {
      const read = stockLevels?.definition;
      if (
        !read ||
        event.request.method !== 'GET' ||
        event.url.pathname !== `/api/recipes${read.http.path}`
      )
        return mount.rest(event);
      const principal = caller(event.locals);
      if (!principal) return json({ code: 'unauthenticated' }, 401);
      if (
        !stockLevels.requires.every((slug) =>
          principal.permissions.includes(slug),
        )
      )
        return json({ code: 'forbidden' }, 403);
      const listed = await stockLevelsFor(principal);
      if (!listed) return json({ code: 'not_found' }, 404);
      const input = Object.fromEntries(event.url.searchParams);
      try {
        return json(
          await listed.tool.handler({
            arguments: input,
            principal: { tenantId: principal.tenantId },
          }),
        );
      } catch (error) {
        const { code, message } = listed.tool.mapError(error);
        return json(
          { code, message },
          error instanceof OperationError ? error.status : 500,
        );
      }
    },
    async definitions(locals: object) {
      const allowed = await mount.allowed(locals);
      return installed.providers.flatMap(({ surface }) => {
        const names = own(allowed, surface.recipeId);
        return names?.length
          ? [
              {
                recipeId: surface.recipeId,
                operations: surface.operations.filter((entry) =>
                  names.includes(entry.name),
                ),
              },
            ]
          : [];
      });
    },
    async bindingSettings(
      tenantId: string,
      recipeId: string,
      bindingId: string,
      tx?: DatabaseInterface,
    ) {
      const checked = await current(tenantId, tx);
      const settings = own(
        own(checked?.authority.settings, recipeId),
        bindingId,
      );
      if (!settings)
        throw new OperationError(
          'unavailable',
          'No approved settings for this recipe binding.',
        );
      return settings;
    },
    async references(qualifiedName: string, locals: object) {
      const projection = own(installed.references, qualifiedName);
      if (!projection) return [];
      const { rows } = await readRows(qualifiedName, locals, {
        page: 1,
        search: '',
      });
      return rows.flatMap((row) => {
        const label = row[projection.labelField];
        return typeof label === 'string' ? [{ id: row.id, label }] : [];
      });
    },
    async modelRows(model: string, locals: object) {
      return (await readRows(model, locals, { page: 1, search: '' })).rows;
    },
    modelPage: (
      model: string,
      locals: object,
      page: number,
      search = '',
      /** Only rows whose field holds one of these values. */
      among?: { field: string; values: readonly string[] },
      /** Pages leave hidden records out unless they ask for them. */
      hidden: 'omit' | 'only' | 'include' = 'omit',
    ) =>
      readRows(model, locals, {
        page,
        search,
        ...(among ? { among } : {}),
        ...(hidden === 'include' ? {} : { hidden }),
      }),
    async modelRowsByIds(
      model: string,
      locals: object,
      ids: readonly string[],
    ) {
      return (await readRows(model, locals, { ids })).rows;
    },
    /** Which ids are records of `model`, or null if it cannot be looked up. */
    async findRecords(model: string, ids: readonly string[], locals: object) {
      const possible = ids.filter((id) => id && id.length <= maxNativeIdLength);
      if (!possible.length) return new Set<string>();
      const { rows, available } = await readRows(model, locals, {
        ids: possible,
      });
      return available ? new Set(rows.map(({ id }) => id)) : null;
    },
    /**
     * The lists this person's screens show, with the fields each may hold. The
     * rows still pass every check of `listRows`; this only says what to offer.
     */
    async readableLists(locals: object) {
      const principal = caller(locals);
      if (!principal) return [];
      const { permissions } = principal;
      const lists: {
        model: string;
        fields: string[];
        permission: string;
        lookup: NativeListLookup;
      }[] = [];
      for (const [model, config] of Object.entries(installed.references ?? {}))
        if (config.lookup && permissions.includes(config.permission)) {
          const { fields = [] } = await readRows(model, locals, {
            page: 1,
            size: 1,
            search: '',
          });
          lists.push({
            model,
            fields,
            permission: config.permission,
            lookup: config.lookup,
          });
        }
      return lists.filter(({ fields }) => fields.length);
    },
    /** Every row asked for, read at once, or null past `most`. */
    async listRows(
      model: string,
      locals: object,
      most: number,
      only: {
        between?: { field: string; from?: string; to?: string };
        among?: { field: string; values: readonly string[] };
      } = {},
    ) {
      const read = await readRows(model, locals, {
        page: 1,
        size: most,
        search: '',
        ...only,
      });
      return read.more ? null : read.rows;
    },
    /**
     * Imported past sales, one row for each product sold, or null when this
     * app or person has none to read. The package's own reader decides which
     * sales may be seen; the lines are read only for those.
     */
    async pastSales(
      locals: object,
      {
        from,
        to,
        most,
        probe,
      }: { from?: string; to?: string; most: number; probe?: boolean },
    ) {
      const reader = installed.workbook?.history;
      const principal = caller(locals);
      const permission = reader?.readPermission.slug;
      if (
        !reader ||
        !permission ||
        !principal?.permissions.includes(permission)
      )
        return null;
      const { tenantId } = principal;
      const { state } = await options.ready();
      const saved = await state.nativeState(tenantId);
      if (!saved?.cookbook.recipes.includes(reader.recipeId)) return null;
      return runtime.runAsPrincipal(
        {
          id: principal.actor.id,
          tenantId,
          scopes: principal.permissions,
          kind: principal.actor.type === 'user' ? 'human' : 'agent',
        },
        async (bound) => {
          if (!bound?.scopes?.includes(permission)) return null;
          const database = await runtime.database();
          // Its page is the owner's alone, whatever anyone else was granted.
          if (
            !(await isApprovalOwner(database, {
              id: principal.actor.id,
              tenantId,
            }))
          )
            return null;
          const scope = { tenantId, permissions: [permission] };
          const sales = new Map<
            string,
            Awaited<ReturnType<typeof reader.list>>['sales'][number]
          >();
          let cursor: string | undefined;
          do {
            const page = await reader.list(database, scope, {
              from,
              to,
              cursor,
              limit: probe ? 1 : 100,
            });
            for (const sale of page.sales) sales.set(sale.id, sale);
            cursor = page.nextCursor ?? undefined;
          } while (cursor && !probe && sales.size <= most);
          if (probe || sales.size > most) return { sales, lines: [] };
          const collection = await liveCollection(PAST_SALE_LINES);
          const ids = [...sales.keys()];
          const lines: Record<string, unknown>[] = [];
          for (let at = 0; at < ids.length; at += 500) {
            const rows = await collection.list({
              where: { tenantId, 'saleId in': ids.slice(at, at + 500) },
              limit: most + 1,
            });
            lines.push(...(rows as unknown as Record<string, unknown>[]));
            if (lines.length > most) break;
          }
          return { sales, lines };
        },
      );
    },
    /** The kinds of record this app can look up by id. */
    referenceModels: () => Object.keys(installed.references ?? {}),
    /** The app counts stock, but its owner has not turned recording on. */
    async stockLevelsWaiting(tenantId: string) {
      if (!stockLevels) return false;
      const { state } = await options.ready();
      const saved = await state.nativeState(tenantId);
      return (
        !!saved?.cookbook.recipes.includes(stockLevels.recipeId) &&
        !(await current(tenantId))
      );
    },
    /** The currency of the newest order this person may read. */
    async usualCurrency(locals: object) {
      const order = Object.keys(installed.references ?? {}).find((model) =>
        model.endsWith(':Order'),
      );
      if (!order) return undefined;
      const { rows } = await readRows(order, locals, {
        page: 1,
        search: '',
      }).catch(() => ({ rows: [] as ModelRow[] }));
      const currency = rows[0]?.currency;
      return typeof currency === 'string' ? currency : undefined;
    },
    /** Names for record ids of any kind this app can name. */
    async recordNames(ids: readonly string[], locals: object) {
      const names = new Map<string, string>();
      const find = async (wanted: readonly string[], hops: number) => {
        for (const model of Object.keys(installed.references ?? {})) {
          const left = wanted
            .filter((id) => !names.has(id))
            .slice(0, maxNativeSelectedIds);
          if (!left.length) return;
          const field = own(installed.references, model)?.labelField ?? 'name';
          const { rows } = await readRows(model, locals, { ids: left }).catch(
            () => ({ rows: [] as ModelRow[] }),
          );
          for (const row of rows) {
            const label = row[field];
            if (typeof label !== 'string' || !label) continue;
            // A customer is named by its contact, a stock row by its item.
            if (field.endsWith('Id')) {
              if (hops) await find([label], hops - 1);
              const name = names.get(label);
              if (name) names.set(row.id, name);
            } else names.set(row.id, label);
          }
        }
      };
      // One value too long to be a record must not cost the others their names.
      const possible = ids.filter((id) => id && id.length <= maxNativeIdLength);
      await find([...new Set(possible)], 1);
      return names;
    },
    referenceLabelField(model: string) {
      return own(installed.references, model)?.labelField;
    },
    async modelRecord(model: string, id: string, locals: object) {
      const { rows } = await readRows(model, locals, {
        filter: { field: 'id', value: id },
      });
      return rows[0] ?? null;
    },
    async modelChildren(
      model: string,
      field: string,
      id: string,
      locals: object,
    ) {
      return (await readRows(model, locals, { filter: { field, value: id } }))
        .rows;
    },
    async setup(event: RequestEvent) {
      if (!setupMount) return json({ code: 'not_found' }, 404);
      if (event.request.method !== 'POST')
        return json({ code: 'method_not_allowed' }, 405);
      if (event.request.headers.get('origin') !== event.url.origin)
        return json({ code: 'invalid_origin' }, 403);
      if (
        event.request.headers.get('content-type')?.split(';')[0].trim() !==
        'application/json'
      )
        return json({ code: 'invalid_request' }, 415);
      const authenticated = await ownerSession(event);
      if (!authenticated) return json({ code: 'not_allowed' }, 403);
      const { principal, sessionId, owner } = authenticated;
      const { tenantId, actor } = principal;
      let body: unknown;
      try {
        const text = await event.request.text();
        if (text.length > 65_536) return json({ code: 'invalid_request' }, 413);
        body = JSON.parse(text);
      } catch {
        return json({ code: 'invalid_request' }, 400);
      }
      if (
        !record(body) ||
        (body.action !== 'preview' && body.action !== 'approve') ||
        typeof body.recipeId !== 'string' ||
        typeof body.operation !== 'string' ||
        !record(body.input)
      )
        return json({ code: 'invalid_request' }, 400);
      const { recipeId, operation, input, action, revision, digest } = body;
      if (!isSetup(recipeId, operation))
        return json({ code: 'not_found' }, 404);

      try {
        return await runtime.runAsPrincipal(
          {
            id: actor.id,
            tenantId,
            kind: 'human',
            tenantBinding: 'direct',
            scopes: principal.permissions,
          },
          async (bound) => {
            const database = await runtime.database();
            const review = async (executor: DatabaseInterface) => {
              const proposal = await setupProposal(
                tenantId,
                recipeId,
                operation,
                executor,
              );
              if (!proposal)
                throw new OperationError(
                  'not_found',
                  'The selected setup operation is unavailable.',
                );
              if (!bound?.scopes?.includes(proposal.operation.permission))
                throw new OperationError(
                  'forbidden',
                  'The setup operation is not permitted.',
                );
              const invalid = validateOperationInput(
                proposal.operation.inputSchema,
                input,
              );
              if (invalid) throw new OperationError('invalid', invalid);
              const previewDigest = createHmac('sha256', setupReviewKey)
                .update(
                  fingerprint({
                    tenantId,
                    actor: actor.id,
                    sessionId,
                    recipeId,
                    operation,
                    input,
                    revision: proposal.revision,
                    authority: proposal.authority,
                    permission: proposal.operation.permission,
                    schema: proposal.operation.inputSchema,
                  }),
                )
                .digest('hex');
              return { ...proposal, previewDigest };
            };
            if (action === 'preview') {
              const checked = await review(database);
              return json({
                revision: checked.revision,
                digest: checked.previewDigest,
                operation: {
                  recipeId,
                  operation,
                  description: checked.operation.description,
                },
                input,
              });
            }
            if (!database.transaction)
              throw new OperationError(
                'unavailable',
                'Setup requires a transaction.',
              );
            return database.transaction(async (tx) => {
              if (!(await owner(tx)))
                throw new OperationError(
                  'forbidden',
                  'Owner session required.',
                );
              const checked = await review(tx);
              if (
                revision !== checked.revision ||
                typeof digest !== 'string' ||
                !/^[a-f0-9]{64}$/.test(digest) ||
                !timingSafeEqual(
                  Buffer.from(digest, 'hex'),
                  Buffer.from(checked.previewDigest, 'hex'),
                )
              )
                return json({ code: 'approval_changed' }, 409);
              const result = await applySetup(
                tx,
                { tenantId, actorId: actor.id, locals: event.locals },
                recipeId,
                checked,
                input,
              );
              return json(result);
            });
          },
        );
      } catch (error) {
        if (error instanceof OperationError)
          return json(
            { code: error.code, message: error.message },
            error.status,
          );
        return json({ code: 'setup_unavailable' }, 503);
      }
    },
    /** Known before any tool loads, so none can run without a hold. */
    setupSlugs: () =>
      proposable.flatMap(({ recipeId, operation }) => {
        const found = byRecipe
          .get(recipeId)
          ?.surface.operations.find(({ name }) => name === operation);
        return found ? [found.permission] : [];
      }),
    /**
     * Adding a product or supplier, or correcting a product, for an assistant
     * to propose. The host must hold every call: `invokeSetup` runs only what
     * the owner has approved.
     */
    async setupTools(locals: object) {
      const principal = caller(locals);
      if (!setupMount || principal?.actor.type !== 'user') return [];
      const { state } = await options.ready();
      const saved = await state.nativeState(principal.tenantId);
      return proposable.flatMap(({ recipeId, operation: name }) => {
        const operation = byRecipe
          .get(recipeId)
          ?.surface.operations.find((offered) => offered.name === name);
        return operation &&
          saved?.cookbook.recipes.includes(recipeId) &&
          principal.permissions.includes(operation.permission)
          ? [{ recipeId, operation }]
          : [];
      });
    },
    async invokeSetup(
      by: { tenantId: string; userId: string },
      recipeId: string,
      name: string,
      input: Record<string, unknown>,
    ) {
      const { tenantId, userId } = by;
      if (!isSetup(recipeId, name))
        throw new OperationError('not_found', 'This is unavailable.');
      const locals = {
        user: { id: userId },
        tenantId,
        principalKind: 'human',
      };
      return runtime.runAsPrincipal(
        { id: userId, tenantId, kind: 'human', tenantBinding: 'direct' },
        async () => {
          const database = await runtime.database();
          if (!database.transaction)
            throw new OperationError(
              'unavailable',
              'Setup requires a transaction.',
            );
          return database.transaction(async (tx) => {
            if (!(await isApprovalOwner(tx, { id: userId, tenantId })))
              throw new OperationError(
                'forbidden',
                'Only the owner can do this.',
              );
            const checked = await setupProposal(tenantId, recipeId, name, tx);
            if (!checked)
              throw new OperationError('not_found', 'This is unavailable.');
            const invalid = validateOperationInput(
              checked.operation.inputSchema,
              input,
            );
            if (invalid) throw new OperationError('invalid', invalid);
            return applySetup(
              tx,
              { tenantId, actorId: userId, locals },
              recipeId,
              checked,
              input,
            );
          });
        },
      );
    },
    async approval(event: RequestEvent) {
      const authenticated = await ownerSession(event);
      if (!authenticated) return json({ code: 'not_allowed' }, 403);
      const { principal, owner } = authenticated;
      const { tenantId, actor } = principal;
      const db = await runtime.database();
      const { state, catalog } = await options.ready();
      const saved = await state.nativeState(tenantId);
      if (!saved) return json({ code: 'not_found' }, 404);
      const { revision, cookbook } = saved;
      const active = async () => (await current(tenantId))?.approval ?? null;
      if (event.request.method === 'GET') {
        const approval = await active();
        return json({
          revision,
          // Every feature chosen for this app, on or not yet approved.
          recipes: cookbook.recipes,
          active: approval,
          needsReview: !!saved.approval && !approval,
          savedApprovalId: saved.approval?.id ?? null,
          savedSettings: approval ? undefined : saved.approval?.settings,
        });
      }
      if (event.request.method !== 'POST')
        return json({ code: 'method_not_allowed' }, 405);
      if (event.request.headers.get('origin') !== event.url.origin)
        return json({ code: 'invalid_origin' }, 403);
      if (
        event.request.headers.get('content-type')?.split(';')[0].trim() !==
        'application/json'
      )
        return json({ code: 'invalid_request' }, 415);

      try {
        const text = await event.request.text();
        if (text.length > maxNativeApprovalBytes)
          return json({ code: 'invalid_request' }, 413);
        const body: unknown = JSON.parse(text);
        if (!record(body)) return json({ code: 'invalid_request' }, 400);
        const expectedId = saved.approval?.id ?? null;
        if (body.action === 'revoke') {
          const revoked =
            expectedId &&
            body.id === expectedId &&
            (await state.saveNativeApproval(
              tenantId,
              { actor: actor.id, revision, expectedId },
              null,
              owner,
            ));
          return revoked
            ? json({ revision, active: null })
            : json({ code: 'approval_changed' }, 409);
        }
        if (body.action !== 'preview' && body.action !== 'approve')
          return json({ code: 'invalid_request' }, 400);
        if (
          (body.expectedRevision !== undefined ||
            body.expectedApprovalId !== undefined) &&
          (body.expectedRevision !== revision ||
            body.expectedApprovalId !== expectedId)
        )
          return json({ code: 'approval_changed' }, 409);
        let settings = body.settings ?? {};
        // The stock review uses one settings object for both selected bindings.
        // Expand it before compilation so validation, fingerprint and replay stay identical.
        if (body.sharedSettings !== undefined) {
          const shared = body.sharedSettings;
          if (
            body.settings !== undefined ||
            !record(shared) ||
            !record(shared.value) ||
            !Array.isArray(shared.targets) ||
            shared.targets.length < 1 ||
            shared.targets.length > 2 ||
            !shared.targets.every(
              (target) =>
                record(target) &&
                typeof target.recipeId === 'string' &&
                typeof target.bindingId === 'string',
            ) ||
            new Set(shared.targets.map(({ recipeId }) => recipeId)).size !==
              shared.targets.length
          )
            return json({ code: 'invalid_request' }, 400);
          const value = shared.value;
          settings = Object.fromEntries(
            shared.targets.map(({ recipeId, bindingId }) => [
              recipeId,
              Object.fromEntries([[bindingId, value]]),
            ]),
          );
        }
        if (
          !record(settings) ||
          !Object.values(settings).every(
            (slots) => record(slots) && Object.values(slots).every(record),
          ) ||
          (body.choices !== undefined && !Array.isArray(body.choices))
        )
          return json({ code: 'invalid_request' }, 400);
        const input = await relationshipInput(
          tenantId,
          catalog,
          cookbook,
          settings as NativeRecipeSettings,
          db,
        );
        const proposal = compile(input, settings as NativeRecipeSettings, {
          choices: body.choices as RecipeRelationshipSelection[] | undefined,
        });
        if (!proposal.ok)
          return json({ revision, diagnostics: proposal.diagnostics }, 422);
        const approval = proposal.authority;
        if (
          !(await validSettings(
            db,
            tenantId,
            proposal.bindings,
            approval.settings,
          ))
        )
          return json(
            {
              revision,
              diagnostics: [
                {
                  code: 'binding_settings',
                  message:
                    'A binding setting does not resolve in the active tenant.',
                },
              ],
            },
            422,
          );
        const approvalFingerprint = fingerprint(approval);
        const digest = fingerprint({
          revision,
          actor: actor.id,
          tenantId,
          expectedId,
          approvalFingerprint,
        });
        if (body.action === 'preview')
          return json({
            revision,
            digest,
            approval,
            offers: proposal.offers,
            active: await active(),
          });
        if (body.digest !== digest || body.revision !== revision)
          return json({ code: 'approval_changed' }, 409);
        const approved = {
          ...approval,
          id: randomUUID(),
          actor: actor.id,
          fingerprint: approvalFingerprint,
        };
        const committed = await state.saveNativeApproval(
          tenantId,
          { actor: actor.id, revision, expectedId },
          approved,
          async (tx) => {
            if (!(await owner(tx))) return false;
            const verified = compile(
              await relationshipInput(
                tenantId,
                catalog,
                cookbook,
                approval.settings,
                tx,
              ),
              approval.settings,
              { selections: approval.selections },
            );
            return (
              verified.ok &&
              fingerprint(verified.authority) === approvalFingerprint &&
              (await validSettings(
                tx,
                tenantId,
                verified.bindings,
                approval.settings,
              ))
            );
          },
        );
        return committed
          ? json({ revision, active: approved })
          : json({ code: 'approval_changed' }, 409);
      } catch {
        return json({ code: 'invalid_request' }, 400);
      }
    },
  };
}
