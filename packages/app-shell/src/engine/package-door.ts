// The one door to the operations SMRT packages publish (#6516). It names no
// package: everything it knows about one comes from that package's manifest
// (the recipe catalog) and from the surface the manifest's
// `operationSurface` export builds.
//
// One recipe's operation may need another's: a sale takes stock. The door
// does not join them itself. It hands the work to SMRT's own coordinator
// (`@happyvertical/smrt-app-runtime/recipe-transactions`), which lets the
// source operation call exactly what core's resolver
// (`resolveRecipeRelationships`) verifies from the manifests, the mounted
// surfaces and the owner's approved settings, re-checked inside the
// transaction of every call.
//
// What counts as the owner's approval here:
//   - which recipes work together: the recipes that are on. Turning one on is
//     an approved app change, and with one provider for a binding there is
//     nothing further to choose. Two providers for one binding resolve to
//     nothing, and the operation answers unavailable.
//   - what one operation may call on the other: what the consuming recipe's
//     manifest declares (its `triggers`), no more.
//   - the settings a binding needs (which location, which unit): rows the
//     owner saved through `approvePackageBinding` (`db/package-bindings.ts`),
//     accepted by the consuming package's own `normalize` and `validate`.
import {
  createRecipeTransactionHost,
  type RecipeSurfaceComposition,
  type RecipeSurfaceProvider,
  recipeTransactionDelegations,
} from '@happyvertical/smrt-app-runtime/recipe-transactions';
import { ObjectRegistry } from '@happyvertical/smrt-core';
import {
  type InstalledRecipeRelationships,
  type ResolvedRecipeBinding,
  resolveRecipeRelationships,
} from '@happyvertical/smrt-core/cookbook/engine';
import {
  type HostOperationDefinition,
  type OperationContext,
  OperationError,
  type OperationSurface,
  type OperationSurfaceOptions,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceFactory,
  type RecipeSurfaceFactoryHost,
  runRecipeSurfaceChecks,
} from '@happyvertical/smrt-core/operation-surface';
import type { DatabaseInterface } from '@happyvertical/sql';
import { importPackageModule } from './package-import.ts';
import { type DeclaredRecipe, RECIPES } from './recipe-catalog.ts';

type RelationshipInput = Parameters<typeof resolveRecipeRelationships>[0];
type Around = NonNullable<OperationSurfaceOptions<string>['around']>;

/** What the door asks of the app it serves. */
export interface PackageDoorApp {
  tenantId(): string;
  /** The recipes that are on, in the definition's order. */
  recipes(): readonly string[];
  /** The owner's saved settings for a binding, read on `db`, or null. */
  bindingSettings(
    db: DatabaseInterface,
    recipeId: string,
    bindingId: string,
  ): Promise<unknown | null>;
}

/** One caller's request, as the engine decided it. */
export interface PackageCall {
  context: OperationContext;
  /** The caller's own permissions. */
  permissions: readonly string[];
  /** May this caller run the operation? The engine's answer, never the package's. */
  may(operation: { permission: string }): boolean;
  /** Wraps each operation that runs, the source and any it calls. */
  around?: Around;
}

interface DeclaredRelationships {
  offers?: Array<{
    id: string;
    interface: string;
    version: number;
    operations: Record<string, string>;
  }>;
  bindings?: Array<{ id: string }>;
  emits?: Array<Record<string, unknown>>;
  triggers?: Array<Record<string, unknown>>;
}

interface Mounted {
  definitions: Map<string, RecipeSurfaceDefinition>;
  providers: Map<string, RecipeSurfaceProvider>;
  relationships: Omit<RelationshipInput, 'scope' | 'selections' | 'choices'>;
  modelIds: string[];
  /** Every binding the recipes that are on declare. */
  bindings: Array<{ recipeId: string; bindingId: string }>;
}

const relationshipsOf = (recipe: DeclaredRecipe) =>
  (recipe.relationships ?? {}) as DeclaredRelationships;

const packageIdOf = (name: string) =>
  name.slice(name.lastIndexOf('/') + 1).replace(/^smrt-/, '');

const settingsKey = (recipeId: string, bindingId: string) =>
  JSON.stringify([recipeId, bindingId]);

const notReady = () =>
  new OperationError(
    'unavailable',
    'This works together with another feature of the app. The owner has to finish setting that up first.',
  );

/** A registration reads no data and permits nothing: it only names operations. */
const register = (definition: RecipeSurfaceDefinition) =>
  definition.create(
    {
      database: async () => {
        throw new Error('Recipe registration cannot access app data');
      },
      secretMasterKey: async () => null,
    },
    { permit: () => false },
  );

export class PackageDoor {
  private definitions = new Map<string, RecipeSurfaceDefinition>();
  private key: string | null = null;
  private state: Promise<Mounted> | null = null;

  private readonly app: PackageDoorApp;

  constructor(app: PackageDoorApp) {
    this.app = app;
  }

  /** The package recipes of this app that publish operations. */
  private published(): string[] {
    return this.app
      .recipes()
      .filter(
        (id) =>
          Object.hasOwn(RECIPES, id) &&
          !!RECIPES[id].package &&
          !!RECIPES[id].operationSurface,
      );
  }

  /** The one host every package's factory is given. */
  private readonly factoryHost: RecipeSurfaceFactoryHost = {
    // The engine keeps users, not a Profile row for each of them, and a user
    // id is never a Profile id: the answer is none. Only a signed-in user
    // gets this far, so none here means a person with no Profile row, never
    // nobody.
    resolveActorProfileId: () => null,
    // A package refuses a caller with no Profile unless its host keeps its
    // own record of who acted. This one does (`recordPackageOperation`), in
    // the operation's own transaction.
    allowUnattributed: true,
    // Every operation runs on its own open transaction.
    requireTransaction: true,
    bindingSettings: ({ recipeId, bindingId, database }) =>
      this.app.bindingSettings(
        database as DatabaseInterface,
        recipeId,
        bindingId,
      ),
    // A question one package asks of the others: every recipe that is on and
    // publishes operations is asked, not only the one running.
    check: async ({ name, subject, context, database }) => {
      const definitions: RecipeSurfaceDefinition[] = [];
      for (const id of this.published())
        definitions.push(await this.definition(id));
      return runRecipeSurfaceChecks(definitions, name, {
        database,
        tenantId: context.tenantId,
        subject,
      });
    },
  };

  /**
   * What a package recipe publishes: its operations and how to build them.
   * Loaded from the export its manifest names, once per worker. The caller
   * has checked that the recipe is on and publishes operations.
   */
  async definition(recipeId: string): Promise<RecipeSurfaceDefinition> {
    const known = this.definitions.get(recipeId);
    if (known) return known;
    const recipe = RECIPES[recipeId];
    if (!recipe?.package || !recipe.operationSurface)
      throw new Error(`'${recipeId}' publishes no operations`);
    const [module, exportName] = recipe.operationSurface;
    const factory = (await importPackageModule(module))[exportName] as
      | RecipeSurfaceFactory
      | undefined;
    if (typeof factory !== 'function')
      throw new Error(`${recipe.package.name} does not export ${exportName}`);
    // The one shape: a factory takes the host and nothing else. A package's
    // build refuses any other (the scanner); this is the last check, for a
    // package built without it.
    if (factory.length > 1)
      throw new Error(
        `${recipe.package.name}: ${exportName} takes more than the host`,
      );
    const definition = factory(this.factoryHost);
    if (definition.recipeId !== recipeId)
      throw new Error(
        `${recipe.package.name}: ${exportName} is the surface of '${definition.recipeId}', not '${recipeId}'`,
      );
    this.definitions.set(recipeId, definition);
    return definition;
  }

  /** Everything mounted for the recipes that are on. Kept per set of recipes. */
  private mounted(): Promise<Mounted> {
    const on = this.app
      .recipes()
      .filter((id) => Object.hasOwn(RECIPES, id) && !!RECIPES[id].package);
    const key = on.join('|');
    if (this.key === key && this.state) return this.state;
    this.key = key;
    this.state = this.mount(on);
    // A failed mount is tried again by the next call.
    this.state.catch(() => {
      if (this.key === key) this.key = null;
    });
    return this.state;
  }

  private async mount(on: readonly string[]): Promise<Mounted> {
    const definitions = new Map<string, RecipeSurfaceDefinition>();
    const providers = new Map<string, RecipeSurfaceProvider>();
    const installed = new Map<
      string,
      {
        packageName: string;
        packageVersion: string;
        recipes: DeclaredRecipe[];
        offers: Array<{
          recipeId: string;
          offerId: string;
          interface: string;
          version: number;
          surface: OperationSurface<string>;
        }>;
        events: Array<Record<string, unknown>>;
        triggers: Array<Record<string, unknown>>;
      }
    >();
    const declared: DeclaredRecipe[] = [];
    const bindings: Mounted['bindings'] = [];
    for (const id of on) {
      const recipe = RECIPES[id];
      const pkg = recipe.package as { name: string; version: string };
      if (!recipe.declared) continue;
      declared.push(recipe.declared);
      const entry = installed.get(pkg.name) ?? {
        packageName: pkg.name,
        packageVersion: pkg.version,
        recipes: [],
        offers: [],
        events: [],
        triggers: [],
      };
      installed.set(pkg.name, entry);
      entry.recipes.push(recipe.declared);
      // The manifest is the installed package: what it declares is what its
      // code registers.
      const rel = relationshipsOf(recipe.declared);
      for (const event of rel.emits ?? [])
        entry.events.push({ ...event, recipeId: id });
      for (const trigger of rel.triggers ?? [])
        entry.triggers.push({ ...trigger, recipeId: id });
      for (const binding of rel.bindings ?? [])
        bindings.push({ recipeId: id, bindingId: binding.id });
      if (!recipe.operationSurface) continue;
      const definition = await this.definition(id);
      definitions.set(id, definition);
      const names = definition.operations.map((o) => o.name);
      // The declared offer this surface implements, if it declares one.
      const offer = (rel.offers ?? []).find((o) =>
        Object.values(o.operations).every((name) => names.includes(name)),
      );
      const registration = offer ? await register(definition) : undefined;
      if (offer && registration)
        entry.offers.push({
          recipeId: id,
          offerId: offer.id,
          interface: offer.interface,
          version: offer.version,
          surface: registration,
        });
      providers.set(id, {
        packageName: pkg.name,
        packageVersion: pkg.version,
        offerId: offer?.id ?? '',
        contractId: offer?.interface ?? '',
        contractVersion: offer?.version ?? 0,
        operations: offer ? Object.values(offer.operations) : names,
        surface: definition,
        ...(registration ? { registration } : {}),
      });
    }
    // The catalog and the cookbook core's resolver reads, both derived: the
    // catalog from the manifests of the recipes that are on, the cookbook
    // from the app's definition (recipe ids only).
    const models = [...new Set(declared.flatMap((r) => r.models))];
    const relationships = {
      catalog: {
        recipes: declared.map((r) => ({ nav: [], ...r })),
        models: models.map((id) => ({
          id,
          name: id.slice(id.lastIndexOf(':') + 1),
          packageId: packageIdOf(id.slice(0, id.lastIndexOf(':'))),
          exposed: true,
        })),
      },
      cookbook: {
        $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
        version: 1,
        recipes: declared.map((r) => r.id).sort(),
        features: [],
        policies: [],
      },
      installed: [...installed.values()],
    } as unknown as Mounted['relationships'] & {
      installed: readonly InstalledRecipeRelationships[];
    };
    return {
      definitions,
      providers,
      relationships,
      // A model is mounted when this worker registered its class: the engine
      // made the tables of every recipe that is on at boot.
      modelIds: models.filter((id) => !!ObjectRegistry.getSchema(id)),
      bindings,
    };
  }

  /**
   * What the coordinator may join for `sourceId`, as the app stands on `db`:
   * null when its recipes do not resolve (a binding with no provider, with
   * two, or with no approved settings). Another recipe that still waits for
   * its own approval does not hold this one up: when the whole app does not
   * resolve, the recipes whose own binding is not approved yet are left out,
   * all but `sourceId`.
   */
  private async composition(
    db: DatabaseInterface,
    sourceId: string,
  ): Promise<RecipeSurfaceComposition | null> {
    const s = await this.mounted();
    const saved = new Map<string, unknown>();
    for (const { recipeId, bindingId } of s.bindings)
      saved.set(
        settingsKey(recipeId, bindingId),
        await this.app.bindingSettings(db, recipeId, bindingId),
      );
    const scope = {
      modelIds: s.modelIds,
      // The consuming package says whether the saved settings are enough.
      // One that asks for none has nothing more to approve.
      authorize: ({ consumer, binding }: ResolvedRecipeBinding) => {
        const definition = s.definitions.get(consumer.id);
        if (!definition) return false;
        const contract = definition.bindings?.[binding.id];
        if (!contract) return true;
        const settings = saved.get(settingsKey(consumer.id, binding.id));
        return settings != null && contract.normalize(settings) !== null;
      },
    };
    const all = s.relationships.cookbook.recipes;
    // Only a recipe whose own approval is still missing is left out. Two
    // approved recipes that cannot work together stay refused, both.
    const waiting = new Set(
      s.bindings
        .filter(({ recipeId, bindingId }) => {
          const contract = s.definitions.get(recipeId)?.bindings?.[bindingId];
          const settings = saved.get(settingsKey(recipeId, bindingId));
          return (
            !!contract &&
            (settings == null || contract.normalize(settings) === null)
          );
        })
        .map((b) => b.recipeId),
    );
    const own = all.filter((id) => id === sourceId || !waiting.has(id));
    for (const recipes of own.length < all.length ? [all, own] : [all]) {
      const relationships = {
        ...s.relationships,
        cookbook: { ...s.relationships.cookbook, recipes },
      };
      const resolved = resolveRecipeRelationships({
        ...relationships,
        scope: { ...scope, tenantId: this.app.tenantId() },
      });
      if (resolved.ok)
        return {
          relationships: {
            ...relationships,
            scope,
            selections: resolved.plan.selections,
          },
          delegations: recipeTransactionDelegations(resolved.plan),
        };
    }
    return null;
  }

  /**
   * The operations of one recipe, bound to `call` on `tx`, the engine's open
   * transaction. An operation that calls another recipe's runs it on the same
   * transaction, through the coordinator.
   */
  async surface(
    recipeId: string,
    call: PackageCall,
    tx: DatabaseInterface,
  ): Promise<OperationSurface<string>> {
    const definition = await this.definition(recipeId);
    const provider = (await this.mounted()).providers.get(recipeId);
    return this.bind(definition, provider, call, tx);
  }

  private async bind(
    definition: RecipeSurfaceDefinition,
    provider: RecipeSurfaceProvider | undefined,
    call: PackageCall,
    tx: DatabaseInterface,
    participant?: {
      permits(operation: HostOperationDefinition<string>): Promise<boolean>;
    },
  ): Promise<OperationSurface<string>> {
    const { context } = call;
    const compound =
      !participant && provider?.registration
        ? createRecipeTransactionHost({
            database: async () => tx,
            tenantId: this.app.tenantId(),
            source: provider,
            providers: (await this.mounted()).providers,
            compositionFor: async (_tenantId, transaction) => {
              const composition = await this.composition(
                transaction,
                definition.recipeId,
              );
              if (!composition) throw notReady();
              return composition;
            },
            permitsSource: async (operation) => call.may(operation),
            invokeParticipant: async (target, db, operation, check, input) => {
              let active = true;
              try {
                const surface = await this.bind(
                  target.surface,
                  target,
                  call,
                  db,
                  { permits: async (op) => active && (await check(op)) },
                );
                return await surface.invoke(
                  operation,
                  context,
                  input as Record<string, unknown>,
                );
              } finally {
                active = false;
              }
            },
          })
        : undefined;
    return definition.create(
      {
        database: compound?.database ?? (async () => tx),
        permissions: () => call.permissions,
        secretMasterKey: async () => null,
        ...(compound ? { transaction: compound.transaction } : {}),
      },
      {
        ...(call.around ? { around: call.around } : {}),
        ...(compound ? { runScoped: compound.runScoped } : {}),
        // Decided here, never by the package: this app's tenant, this caller,
        // and the permission of the operation asked for. An operation another
        // recipe's calls also needs the coordinator's yes.
        permit: async ({ operation, context: as }) =>
          as.tenantId === context.tenantId &&
          as.actor.type === context.actor.type &&
          as.actor.id === context.actor.id &&
          call.may(operation) &&
          (!participant || (await participant.permits(operation))),
      },
    );
  }

  /** The bindings the recipes that are on declare, with what is saved for each. */
  async bindings(db: DatabaseInterface): Promise<
    Array<{
      recipe: string;
      binding: string;
      /** The package asks for settings before this binding works. */
      needsSettings: boolean;
      settings: unknown | null;
    }>
  > {
    const s = await this.mounted();
    const out = [];
    for (const { recipeId, bindingId } of s.bindings) {
      const contract = s.definitions.get(recipeId)?.bindings?.[bindingId];
      const saved = contract
        ? await this.app.bindingSettings(db, recipeId, bindingId)
        : null;
      out.push({
        recipe: recipeId,
        binding: bindingId,
        needsSettings: !!contract,
        settings: saved == null ? null : (contract?.normalize(saved) ?? null),
      });
    }
    return out;
  }

  /**
   * What the consuming package makes of settings the owner wants to approve,
   * checked against the app's records on `db`: the settings to save, or null
   * when the package refuses them. Throws when the recipe has no such binding.
   */
  async acceptBinding(
    db: DatabaseInterface,
    recipeId: string,
    bindingId: string,
    settings: unknown,
    context: OperationContext,
  ): Promise<
    | { status: 'missing' }
    | { status: 'invalid' }
    | { status: 'accepted'; settings: unknown }
  > {
    const s = await this.mounted();
    const contract = s.bindings.some(
      (b) => b.recipeId === recipeId && b.bindingId === bindingId,
    )
      ? s.definitions.get(recipeId)?.bindings?.[bindingId]
      : undefined;
    if (!contract) return { status: 'missing' };
    const normalized = contract.normalize(settings);
    if (normalized === null) return { status: 'invalid' };
    const ask = this.factoryHost.check as NonNullable<
      RecipeSurfaceFactoryHost['check']
    >;
    const valid = await contract.validate({
      database: db,
      tenantId: this.app.tenantId(),
      settings: normalized,
      check: (name, subject) => ask({ name, subject, context, database: db }),
    });
    return valid === true
      ? { status: 'accepted', settings: normalized }
      : { status: 'invalid' };
  }
}
