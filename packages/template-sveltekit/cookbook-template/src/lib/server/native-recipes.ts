import { nativeStockProfile } from 'virtual:smrt-cookbook-native-profile';
import type { RecipeSurfaceProvider } from '@happyvertical/smrt-app-runtime/sveltekit';
import type { DatabaseConfig } from '@happyvertical/smrt-core';
import type {
  InstalledRecipeRelationships,
  RecipeRelationshipSelection,
  ResolvedRecipeBinding,
} from '@happyvertical/smrt-core/cookbook/engine';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import {
  type HostOperationDefinition,
  OperationError,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceFactory,
  type RecipeSurfaceFactoryHost,
  runRecipeSurfaceChecks,
} from '@happyvertical/smrt-core/operation-surface';
import {
  approvedOperationForms,
  type OperationFormSpec,
} from '@happyvertical/smrt-svelte/operations/forms';
import type {
  NativeCookbookRecipeOptions,
  NativeStockLevelsRead,
} from '@happyvertical/smrt-template-sveltekit/host/server';
import { UserCollection } from '@happyvertical/smrt-users';
import {
  declaredSurfaceOffer,
  exactlyOne,
  recipeIn,
} from '../native-operations/contracts.js';
import { operationSetupLink } from '../native-operations/links.js';
import { scopeModels } from '../native-operations/profile-models.js';

const stockConsumers = [
  'commerce.market-stock',
  'commerce.purchase-stock',
] as const;
type StockConsumer = (typeof stockConsumers)[number];
type StockBinding = {
  id: string;
  locationId: string;
  skuUnits: Readonly<Record<string, string>>;
};
type SetupOperation = { recipeId: string; operation: string };
type HistoryProvider = NonNullable<
  NonNullable<NativeCookbookRecipeOptions['workbook']>['history']
>;
type LocationValidator = (input: {
  database: DatabaseInterface;
  tenantId: string;
  locationId: string;
}) => Promise<boolean>;

interface CompiledProfile {
  installed: Record<
    'commerce' | 'inventory' | 'reports' | 'products',
    InstalledRecipeRelationships
  >;
  inventory: {
    inventoryStockForms: readonly OperationFormSpec[];
    inventoryStockSetupOperation: SetupOperation;
    inventoryStockActivationModelIds: readonly string[];
    inventoryStockProtectedModelIds: readonly string[];
    isActiveInventoryStockLocation: LocationValidator;
    listStockBalances(
      database: DatabaseInterface,
      tenantId: string,
    ): Promise<{
      locations: { id: string; name: string; active: boolean }[];
      balances: {
        skuId: string;
        locationId: string;
        available: number;
        allocated: number;
      }[];
    }>;
    /** Absent from an older installed Inventory; the lookup is then not offered. */
    INVENTORY_STOCK_LEVELS_READ?: HostOperationDefinition;
    STOCK_LEVEL_READ_PERMISSIONS?: readonly string[];
    resolveStockLevelQuery?: NativeStockLevelsRead['resolve'];
    stockCountedReader?: NonNullable<NativeStockLevelsRead['counted']>;
    inventoryStockRecipeSurface: RecipeSurfaceFactory;
  };
  commerce: {
    commerceStockForms: readonly OperationFormSpec[];
    commerceStockProtectedModelIds: readonly string[];
    commerceVendorSetupForms: readonly OperationFormSpec[];
    commerceVendorSetupOperation: SetupOperation;
    commerceVendorSetupProtectedModels: readonly string[];
    commerceVendorRecipeSurface: RecipeSurfaceFactory;
    HistoricalSalesRecipe?: { id: string };
    commerceHistoricalSalesPermissions?: readonly HistoryProvider['permission'][];
    recordHistoricalSale?: HistoryProvider['record'];
    listHistoricalSales?: HistoryProvider['list'];
    getHistoricalSale?: HistoryProvider['get'];
    reportHistoricalSales?: HistoryProvider['report'];
    commerceStockRelationshipRegistrations: Pick<
      InstalledRecipeRelationships,
      'events' | 'triggers'
    >;
    normalizeCommerceStockBindingSettings(value: unknown): StockBinding | null;
    validateCommerceStockBindingSettings(input: {
      database: DatabaseInterface;
      tenantId: string;
      settings: unknown;
      validateLocation: LocationValidator;
    }): Promise<boolean>;
    commerceStockRecipeSurfaces: Readonly<
      Record<StockConsumer, RecipeSurfaceFactory>
    >;
  };
  products: {
    productStockForms: readonly OperationFormSpec[];
    productStockSetupOperation: SetupOperation;
    productStockCorrectionOperations: readonly SetupOperation[];
    productStockActivationModelIds: readonly string[];
    productStockProtectedModelIds: readonly string[];
    productStockRecipeSurface: RecipeSurfaceFactory;
    resolveStockProduct(
      database: DatabaseInterface,
      tenantId: string,
      skuCode: string,
      name: string,
    ): Promise<{ productId: string; skuId: string; skuCode: string } | null>;
    listStockProducts(
      database: DatabaseInterface,
      tenantId: string,
    ): Promise<
      {
        productId: string;
        skuId: string;
        skuCode: string;
        name: string;
        ownCode: boolean;
        active: boolean;
      }[]
    >;
  };
  reports: { runtimeReportsRecipeSurface(): RecipeSurfaceDefinition };
}

const profile = nativeStockProfile as CompiledProfile | null;
export const nativeOperationForms = profile
  ? [
      ...profile.inventory.inventoryStockForms,
      ...profile.commerce.commerceStockForms,
    ]
  : [];
export const nativeSetupOperation =
  profile?.inventory.inventoryStockSetupOperation;
export const nativeStorageModels = profile
  ? [
      ...profile.inventory.inventoryStockActivationModelIds,
      ...profile.products.productStockActivationModelIds,
    ]
  : [];
// Every package's factory gets one host per mount. What one package asks of
// another (`check`) is answered by the definitions of that mount, so no package
// is wired to a sibling by hand, and two mounts never share a binding reader.
type ApprovedBindingReader = (
  tenantId: string,
  recipeId: string,
  bindingId: string,
  tx: DatabaseInterface,
) => Promise<unknown>;
function surfaceMount(readApprovedBinding?: ApprovedBindingReader) {
  const definitions: RecipeSurfaceDefinition[] = [];
  const host: RecipeSurfaceFactoryHost = {
    async resolveActorProfileId(context, db) {
      if (context.actor.type === 'system') return null;
      const user = await (
        await UserCollection.create({ db: db as DatabaseConfig })
      ).get(context.actor.id);
      return user?.profileId || null;
    },
    async bindingSettings({ recipeId, bindingId, context, database }) {
      if (!readApprovedBinding) return null;
      return readApprovedBinding(
        context.tenantId,
        recipeId,
        bindingId,
        database as DatabaseInterface,
      );
    },
    check: ({ name, subject, context, database }) =>
      runRecipeSurfaceChecks(definitions, name, {
        database,
        tenantId: context.tenantId,
        subject,
      }),
  };
  return (factory: RecipeSurfaceFactory): RecipeSurfaceDefinition => {
    const definition = factory(host);
    definitions.push(definition);
    return definition;
  };
}
// Mounted once for what a page reads without a host: forms and setup links.
const describeSurface = surfaceMount();
const productSetup = profile
  ? describeSurface(profile.products.productStockRecipeSurface)
  : undefined;
const vendorSetup = profile
  ? describeSurface(profile.commerce.commerceVendorRecipeSurface)
  : undefined;
const recordSetup =
  profile && productSetup && vendorSetup
    ? [
        {
          definition: productSetup,
          authored: profile.products.productStockForms,
          setups: [
            profile.products.productStockSetupOperation,
            ...profile.products.productStockCorrectionOperations,
          ],
        },
        {
          definition: vendorSetup,
          authored: profile.commerce.commerceVendorSetupForms,
          setups: [profile.commerce.commerceVendorSetupOperation],
        },
      ]
    : [];
export const nativeRecordSetupForms = recordSetup.flatMap(
  ({ definition, authored, setups }) =>
    approvedOperationForms(
      [{ recipeId: definition.recipeId, operations: definition.operations }],
      authored,
    ).filter(({ form }) =>
      setups.some(
        (setup) =>
          form.recipeId === setup.recipeId &&
          form.operation === setup.operation,
      ),
    ),
);
/** The owner's changes to one product, each opened on that product. */
export function nativeProductLinks(
  skuId: string,
  hidden: boolean,
  recipes: readonly string[],
) {
  const [correct, hide, show] =
    profile?.products.productStockCorrectionOperations ?? [];
  return [correct, hidden ? show : hide].flatMap((wanted) => {
    const form =
      wanted &&
      recipes.includes(wanted.recipeId) &&
      nativeRecordSetupForms.find(
        ({ form }) =>
          form.recipeId === wanted.recipeId &&
          form.operation === wanted.operation,
      )?.form;
    if (!form) return [];
    const { title, href } = operationSetupLink(form);
    return [{ title, href: `${href}?record=${encodeURIComponent(skuId)}` }];
  });
}
export function nativeRecordSetupLink(
  model: string,
  recipes: readonly string[],
) {
  const setup =
    model === scopeModels.vendor
      ? profile?.commerce.commerceVendorSetupOperation
      : model === scopeModels.product || model === scopeModels.catalogProduct
        ? profile?.products.productStockSetupOperation
        : undefined;
  const match =
    setup &&
    recipes.includes(setup.recipeId) &&
    nativeRecordSetupForms.find(
      ({ form }) =>
        form.recipeId === setup.recipeId && form.operation === setup.operation,
    );
  return match ? operationSetupLink(match.form) : null;
}
const reports = profile?.reports.runtimeReportsRecipeSurface();
const reportOffer =
  profile && reports
    ? declaredSurfaceOffer(profile.installed.reports, reports)
    : undefined;
const reportRun = reports?.operations.find(
  ({ name, effect }) =>
    name === reportOffer?.operations.run && effect === 'read',
);
export const nativeReportRun =
  reports && reportRun
    ? { recipeId: reports.recipeId, operation: reportRun }
    : undefined;

/** The curated review selects the actual Inventory offer compatible with each installed Commerce slot. */
/**
 * The features that share the approved stock location and units. Given an app's
 * own recipes, only those it has: asking to approve one it lacks is refused.
 */
export function nativeStockSelections(
  recipes?: readonly string[],
): readonly (RecipeRelationshipSelection & { recipeId: StockConsumer })[] {
  if (!profile || !nativeSetupOperation) return [];
  const { inventory, commerce } = profile.installed;
  const { recipeId, operation } = nativeSetupOperation;
  const candidates = recipeIn(inventory, recipeId).relationships?.offers ?? [];
  const offer = exactlyOne(
    candidates.filter(({ operations }) =>
      Object.values(operations).includes(operation),
    ),
    'stock offer with the setup operation',
  );
  return stockConsumers
    .filter((id) => !recipes || recipes.includes(id))
    .map((consumer) => {
      const bindings =
        recipeIn(commerce, consumer).relationships?.bindings ?? [];
      const binding = exactlyOne(
        bindings.filter(
          (candidate) =>
            candidate.interface === offer.interface &&
            candidate.versions.includes(offer.version),
        ),
        `stock binding on ${consumer}`,
      );
      return {
        recipeId: consumer,
        bindingId: binding.id,
        provider: {
          packageName: inventory.packageName,
          recipeId,
          offerId: offer.id,
          interface: offer.interface,
          version: offer.version,
        },
      };
    });
}

export async function createNativeRecipes(
  readBinding: (
    tenantId: string,
    recipeId: string,
    bindingId: string,
    tx: DatabaseInterface,
  ) => Promise<unknown>,
): Promise<NativeCookbookRecipeOptions | undefined> {
  if (!profile || !reports || !productSetup || !vendorSetup) return undefined;
  const { installed, inventory, commerce, products } = profile;
  const mountSurface = surfaceMount(readBinding);
  const mountedProducts = mountSurface(products.productStockRecipeSurface);
  const mountedVendors = mountSurface(commerce.commerceVendorRecipeSurface);
  const inventoryDefinition = mountSurface(
    inventory.inventoryStockRecipeSurface,
  );
  const providers: RecipeSurfaceProvider[] = [];
  const mounted: InstalledRecipeRelationships[] = [];
  const stockSelections = nativeStockSelections();
  function isStockBinding({
    consumer,
    binding,
    provider,
  }: ResolvedRecipeBinding) {
    const actual = provider.identity;
    return stockSelections.some(
      ({ recipeId, bindingId, provider: expected }) =>
        expected &&
        recipeId === consumer.id &&
        bindingId === binding.id &&
        expected.recipeId === actual.recipeId &&
        expected.packageName === actual.packageName &&
        expected.offerId === actual.offerId &&
        expected.interface === actual.interface &&
        expected.version === actual.version,
    );
  }

  async function register(
    manifest: InstalledRecipeRelationships,
    definitions: readonly RecipeSurfaceDefinition[],
  ) {
    const offers: NonNullable<
      InstalledRecipeRelationships['offers']
    >[number][] = [];
    for (const surface of definitions) {
      const offer = declaredSurfaceOffer(manifest, surface);
      const registration = await surface.create(
        {
          database: async () => {
            throw new Error('Recipe registration cannot access tenant data');
          },
          secretMasterKey: async () => null,
        },
        { permit: () => false },
      );
      offers.push({
        recipeId: surface.recipeId,
        offerId: offer.id,
        interface: offer.interface,
        version: offer.version,
        surface: registration,
      });
      providers.push({
        packageName: manifest.packageName,
        packageVersion: manifest.packageVersion,
        offerId: offer.id,
        contractId: offer.interface,
        contractVersion: offer.version,
        operations: Object.values(offer.operations),
        surface,
        registration,
      });
    }
    mounted.push({ ...manifest, offers });
  }

  await register(installed.inventory, [inventoryDefinition]);
  await register(
    {
      ...installed.commerce,
      ...commerce.commerceStockRelationshipRegistrations,
    },
    [
      mountedVendors,
      ...stockSelections.map(({ recipeId }) =>
        mountSurface(commerce.commerceStockRecipeSurfaces[recipeId]),
      ),
    ],
  );
  await register(installed.products, [mountedProducts]);
  await register(installed.reports, [reports]);

  const openingOffer = declaredSurfaceOffer(
    installed.inventory,
    inventoryDefinition,
  );
  const openingOperation = openingOffer.operations.receive;
  const correctionOperation = openingOffer.operations.correct;
  /** The stock location and units the owner approved for each feature. */
  async function approvedBindings(
    tenantId: string,
    database: DatabaseInterface,
  ) {
    const approved: StockBinding[] = [];
    for (const { recipeId, bindingId } of stockSelections) {
      const settings = await readBinding(
        tenantId,
        recipeId,
        bindingId,
        database,
      ).catch((error: unknown) => {
        if (error instanceof OperationError && error.code === 'unavailable')
          return undefined;
        throw error;
      });
      const binding = commerce.normalizeCommerceStockBindingSettings(settings);
      if (binding) approved.push(binding);
    }
    return approved;
  }
  const historyRecipe = commerce.HistoricalSalesRecipe;
  const historyPermissions = commerce.commerceHistoricalSalesPermissions;
  const recordPermission = historyPermissions?.find(
    ({ slug }) => slug === 'commerce.historical-sales.record',
  );
  const readPermission = historyPermissions?.find(
    ({ slug }) => slug === 'commerce.historical-sales.read',
  );
  const history =
    historyRecipe &&
    recordPermission &&
    readPermission &&
    commerce.recordHistoricalSale &&
    commerce.listHistoricalSales &&
    commerce.getHistoricalSale &&
    commerce.reportHistoricalSales
      ? {
          recipeId: historyRecipe.id,
          permission: recordPermission,
          readPermission,
          record: commerce.recordHistoricalSale,
          list: commerce.listHistoricalSales,
          get: commerce.getHistoricalSale,
          report: commerce.reportHistoricalSales,
        }
      : undefined;

  const readDefinition = inventory.INVENTORY_STOCK_LEVELS_READ;
  const readPermissions = inventory.STOCK_LEVEL_READ_PERMISSIONS;
  const stockLevels: NativeStockLevelsRead | undefined =
    readDefinition &&
    readPermissions?.length &&
    inventory.resolveStockLevelQuery
      ? {
          definition: readDefinition,
          requires: readPermissions,
          recipeId: inventoryDefinition.recipeId,
          models: {
            sku: scopeModels.product,
            location: scopeModels.location,
            level: scopeModels.level,
          },
          async units({ tenantId, database }) {
            const approved = await approvedBindings(tenantId, database);
            return (skuId) => {
              const units = new Set(
                approved.flatMap(({ skuUnits }) =>
                  Object.hasOwn(skuUnits, skuId) && skuUnits[skuId]
                    ? [skuUnits[skuId]]
                    : [],
                ),
              );
              return units.size === 1
                ? { unit: [...units][0] }
                : { unit: null, conflict: units.size > 1 };
            };
          },
          ...(inventory.stockCountedReader
            ? { counted: inventory.stockCountedReader }
            : {}),
          resolve: inventory.resolveStockLevelQuery,
        }
      : undefined;

  return {
    installed: mounted,
    providers,
    stockLevels,
    setupOperations: [
      inventory.inventoryStockSetupOperation,
      ...recordSetup.flatMap(({ setups }) => setups),
    ].map((setup) => ({ ...setup, addsRecord: true })),
    workbook:
      openingOperation && correctionOperation
        ? {
            cookbookRecipeId: 'commerce.market-stock',
            operations: {
              product: products.productStockSetupOperation,
              location: inventory.inventoryStockSetupOperation,
              opening: {
                recipeId: inventoryDefinition.recipeId,
                operation: openingOperation,
              },
              correction: {
                recipeId: inventoryDefinition.recipeId,
                operation: correctionOperation,
              },
            },
            async records(database, tenantId) {
              const approved = await approvedBindings(tenantId, database);
              const { locations, balances } = await inventory.listStockBalances(
                database,
                tenantId,
              );
              const listed = await products.listStockProducts(
                database,
                tenantId,
              );
              return {
                locations,
                balances,
                hiddenCodes: listed.flatMap(({ active, skuCode }) =>
                  active ? [] : [skuCode],
                ),
                products: listed
                  .filter(({ active }) => active)
                  .map((item) => ({
                    ...item,
                    units: [
                      ...new Set(
                        approved.flatMap(({ skuUnits }) =>
                          Object.hasOwn(skuUnits, item.skuId) &&
                          skuUnits[item.skuId]
                            ? [skuUnits[item.skuId]]
                            : [],
                        ),
                      ),
                    ],
                  })),
              };
            },
            async catalog(database, tenantId) {
              const approved = await approvedBindings(tenantId, database);
              return async ({ sku, product, unit }) => {
                const item = await products.resolveStockProduct(
                  database,
                  tenantId,
                  sku,
                  product,
                );
                if (
                  item &&
                  approved.some((binding) => {
                    const approvedUnit = binding.skuUnits[item.skuId];
                    return approvedUnit && approvedUnit !== unit;
                  })
                )
                  throw new OperationError(
                    'conflict',
                    `The mapped unit for SKU ${sku} differs from the approved stock unit. Reconcile the units before applying.`,
                  );
                return item;
              };
            },
            history,
          }
        : undefined,
    authorizeBinding: (candidate, settings) =>
      isStockBinding(candidate) &&
      commerce.normalizeCommerceStockBindingSettings(settings) !== null,
    validateBindingSettings: ({ tenantId, database, settings, binding }) =>
      isStockBinding(binding) &&
      commerce.validateCommerceStockBindingSettings({
        tenantId,
        database,
        settings,
        validateLocation: inventory.isActiveInventoryStockLocation,
      }),
    references: {
      [scopeModels.product]: {
        labelField: 'name',
        permission: 'skus.read',
        readFields: ['name', 'code', 'active', 'productId'],
        filterFields: ['productId'],
        hidden: { field: 'active' },
        namesRowsOf: [scopeModels.level, scopeModels.movement],
        orderBy: 'name ASC',
        lookup: {
          label: 'Stock items',
          about:
            'products as stock counts them; the id is the skuId a stock change or order needs, and its quantity is in this unit; active is false for one the owner has hidden',
          unitOf: 'id',
        },
      },
      [scopeModels.catalogProduct]: {
        labelField: 'name',
        permission: 'products.read',
        hidden: {
          field: 'active',
          through: { model: scopeModels.product, key: 'productId' },
        },
        orderBy: 'name ASC',
        lookup: { label: 'Products' },
      },
      [scopeModels.location]: {
        labelField: 'name',
        permission: 'inventorylocations.read',
        lookup: { label: 'Locations' },
      },
      [scopeModels.order]: {
        labelField: 'reference',
        permission: 'contracts.read',
        readFields: [
          'reference',
          'status',
          'currency',
          'totalAmount',
          'customerId',
          'createdAt',
        ],
        filterFields: ['status'],
        orderBy: 'createdAt DESC',
        lookup: {
          label: 'Sales orders',
          about:
            'orders recorded in this app; a cancelled one was undone or never posted, so it is no sale',
          seeAlso: 'Past sales',
          date: 'createdAt',
          currency: 'currency',
        },
      },
      [scopeModels.purchaseOrder]: {
        labelField: 'reference',
        permission: 'contracts.read',
        readFields: [
          'reference',
          'status',
          'currency',
          'totalAmount',
          'vendorId',
          'createdAt',
        ],
        filterFields: ['status'],
        orderBy: 'createdAt DESC',
        lookup: {
          label: 'Purchase orders',
          date: 'createdAt',
          currency: 'currency',
          names: { vendorId: 'supplier' },
        },
      },
      [scopeModels.line]: {
        labelField: 'description',
        permission: 'contractlineitems.read',
        readFields: [
          'description',
          'quantity',
          'unit',
          'contractId',
          'skuId',
          'unitPrice',
          'amount',
        ],
        filterFields: ['contractId'],
        lookup: {
          label: 'Order items',
          about: 'one row for each item on an order recorded in this app',
          seeAlso: 'Past sales',
          date: 'createdAt',
          currency: 'currency',
          unit: 'unit',
          names: { contractId: 'order', skuId: 'product' },
          parent: {
            field: 'contractId',
            models: [scopeModels.order, scopeModels.purchaseOrder],
            fields: [
              'status',
              'currency',
              'createdAt',
              'customerId',
              'vendorId',
            ],
          },
          derived: [{ name: 'orderType', type: 'text' }],
          derive: (row) => ({ orderType: row.vendorId ? 'purchase' : 'sale' }),
        },
      },
      [scopeModels.profile]: {
        labelField: 'name',
        permission: 'profiles.read',
      },
      [scopeModels.customer]: {
        labelField: 'profileId',
        permission: 'customers.read',
        readFields: ['status'],
        filterFields: ['status'],
        lookup: { label: 'Customers', names: { profileId: 'name' } },
      },
      [scopeModels.vendor]: {
        labelField: 'profileId',
        permission: 'vendors.read',
        readFields: ['currency'],
        lookup: {
          label: 'Suppliers',
          names: { profileId: 'name' },
          namedBy: 'profileId',
        },
      },
      [scopeModels.level]: {
        labelField: 'skuId',
        permission: 'stocklevels.read',
        readFields: ['skuId', 'locationId', 'state', 'qty'],
        filterFields: ['skuId'],
        lookup: {
          label: 'Stock levels',
          about: 'what is on hand now',
          unitOf: 'skuId',
          names: { skuId: 'product' },
        },
      },
      [scopeModels.movement]: {
        labelField: 'skuId',
        permission: 'stockmovements.read',
        readFields: [
          'skuId',
          'locationId',
          'qty',
          'reasonCode',
          'fromState',
          'toState',
          'occurredAt',
          'note',
        ],
        filterFields: ['skuId'],
        orderBy: 'occurredAt DESC',
        lookup: {
          label: 'Stock movements',
          date: 'occurredAt',
          unitOf: 'skuId',
          names: { skuId: 'product' },
          derived: [{ name: 'direction', type: 'text' }],
          derive: (row) => ({
            direction:
              row.fromState && !row.toState
                ? 'out'
                : row.toState && !row.fromState
                  ? 'in'
                  : 'moved',
          }),
        },
      },
    },
    readOnlyModels: [
      ...commerce.commerceStockProtectedModelIds,
      ...commerce.commerceVendorSetupProtectedModels,
      ...inventory.inventoryStockProtectedModelIds,
      ...products.productStockProtectedModelIds,
    ],
  };
}
