/**
 * Manifest-derived permission cataloging and syncing
 * @packageDocumentation
 */

import { getPackageConfig } from '@happyvertical/smrt-config';
import {
  findManifestEntryByQualifiedName,
  inheritedCollectionSurface,
  ObjectRegistry,
  resolveDisplayLabelProjection,
  resolveEffectiveActionMetadata,
  resolveOperationPermissionAlias,
  resolvePermissionCollection,
  type SmartObjectDefinition,
  type SmrtClassOptions,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import { writeInSeedingBatches } from '../collections/seeding-transaction.js';
import {
  isValidPermissionSlug,
  type Permission,
  parsePermissionSlug,
} from '../models/Permission.js';
import type {
  PermissionCatalogSource,
  PermissionDefinition,
  PostgresPermissionAction,
  PostgresPermissionBinding,
} from '../permission-registry.js';

import { getRuntimePermissionRegistrations } from '../permission-registry-state.js';
import { withoutListBounds } from './authorization-read-options.js';

export {
  type PermissionCatalogSource,
  type PermissionDefinition,
  type PostgresPermissionAction,
  type PostgresPermissionBinding,
  registerPermissionDefinitions,
} from '../permission-registry.js';

export interface PermissionCatalog {
  customPermissions: PermissionDefinition[];
  manifestPermissions: PermissionDefinition[];
  permissions: PermissionDefinition[];
  runtimePermissions: PermissionDefinition[];
}

export interface PermissionCatalogSyncResult {
  catalog: PermissionCatalog;
  created: string[];
  unchanged: string[];
  updated: string[];
}

export interface UsersConfig extends Record<string, unknown> {
  permissions?: {
    custom?: PermissionDefinition[];
    /**
     * Guest callers (#5196): collections an unauthenticated caller may be
     * granted. Parsed strictly by `parseGuestPermissionConfig`; a malformed
     * block means no guests.
     */
    guest?: { collections?: string[]; createCollections?: string[] };
    postgres?: {
      bindings?: PostgresPermissionBinding[];
      enabled?: boolean;
    };
  };
}

export interface ConstructorLike {
  name?: string;
}

export interface CollectionLike {
  getItemClass?: () => ConstructorLike;
}

export type OperationPermissionCollectionInput =
  | string
  | ConstructorLike
  | CollectionLike
  | object;

function toSnakeCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase();
}

function pluralize(word: string): string {
  if (word.endsWith('y') && !/[aeiou]y$/i.test(word)) {
    return `${word.slice(0, -1)}ies`;
  }

  if (
    word.endsWith('s') ||
    word.endsWith('x') ||
    word.endsWith('z') ||
    word.endsWith('ch') ||
    word.endsWith('sh')
  ) {
    return `${word}es`;
  }

  return `${word}s`;
}

function deriveCollectionName(className: string): string {
  return pluralize(toSnakeCase(className));
}

function humanizeResource(resource: string): string {
  return resource
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function capitalize(value: string): string {
  return `${value[0]?.toUpperCase() ?? ''}${value.slice(1)}`;
}

function defaultPermissionName(slug: string): string {
  const parsed = parsePermissionSlug(slug);
  if (!parsed.isValid) {
    return humanizeResource(slug);
  }

  return `${humanizeResource(parsed.action)} ${humanizeResource(parsed.resource)}`;
}

function defaultPermissionDescription(slug: string): string {
  const parsed = parsePermissionSlug(slug);
  if (!parsed.isValid) {
    return `Allows ${slug}`;
  }

  return `Allows ${humanizeResource(parsed.action).toLowerCase()} access for ${humanizeResource(parsed.resource).toLowerCase()}`;
}

export function normalizeOperationPermissionAction(action: string): string {
  const trimmed = action.trim();
  const lower = trimmed.toLowerCase();

  if (lower === 'list' || lower === 'get') {
    return 'read';
  }

  if (
    lower === 'read' ||
    lower === 'create' ||
    lower === 'update' ||
    lower === 'delete'
  ) {
    return lower;
  }

  return trimmed;
}

function isConstructorLike(value: unknown): value is ConstructorLike {
  return typeof value === 'function';
}

function isCollectionLike(value: unknown): value is CollectionLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as CollectionLike).getItemClass === 'function'
  );
}

function resolveConstructor(
  value: OperationPermissionCollectionInput,
): ConstructorLike | undefined {
  if (isConstructorLike(value)) {
    return value;
  }

  if (isCollectionLike(value)) {
    return value.getItemClass?.();
  }

  if (typeof value === 'object' && value !== null) {
    const ctor = value.constructor;
    if (typeof ctor === 'function' && ctor.name && ctor.name !== 'Object') {
      return ctor;
    }
  }

  return undefined;
}

export function deriveOperationPermissionCollectionName(
  input: OperationPermissionCollectionInput,
): string {
  if (typeof input === 'string') {
    const collection = input.trim();
    if (!collection) {
      throw new Error('Operation permission collection must not be empty.');
    }
    return collection;
  }

  const ctor = resolveConstructor(input);
  if (!ctor?.name) {
    throw new Error(
      'Operation permission collection must be a collection slug, model class, model instance, or collection instance.',
    );
  }

  const registered =
    ObjectRegistry.getClassByConstructor(
      ctor as Parameters<typeof ObjectRegistry.getClassByConstructor>[0],
    ) ?? ObjectRegistry.getClass(ctor.name);
  if (!registered) {
    return deriveCollectionName(ctor.name);
  }

  // The catalog's resolution (explicit collection, manifest entry, STI base),
  // so an STI subtype never derives a slug the catalog does not list (#3125).
  return resolveCatalogCollectionName(registered, manifestEntryFor(registered));
}

export function deriveOperationPermissionSlug(
  collection: OperationPermissionCollectionInput,
  action: string,
): string {
  const collectionName = deriveOperationPermissionCollectionName(collection);
  const standard = normalizeOperationPermissionAction(action);
  if (['read', 'create', 'update', 'delete'].includes(standard)) {
    return `${collectionName}.${standard}`;
  }
  const ctor =
    typeof collection === 'string' ? undefined : resolveConstructor(collection);
  const registered = ctor
    ? (ObjectRegistry.getClassByConstructor(
        ctor as Parameters<typeof ObjectRegistry.getClassByConstructor>[0],
      ) ?? ObjectRegistry.getClass(ctor.name ?? ''))
    : undefined;
  if (registered) {
    const entry = manifestEntryFor(registered);
    const alias = resolveOperationPermissionAlias(
      entry?.decoratorConfig ?? registered.config,
      action,
    );
    const normalizedAction = normalizeOperationPermissionAction(
      alias?.action ?? action,
    );
    if (!normalizedAction) {
      throw new Error('Operation permission action must not be empty.');
    }
    return `${collectionName}.${normalizedAction}`;
  }
  // Resolve by the catalog slug even for string callers (CLI/MCP/tool runs).
  // Two models sharing a collection must agree. An unaliased matching method
  // conflicts with an alias rather than silently inheriting its broader grant.
  const actions = new Set<string>();
  for (const registered of new Set(ObjectRegistry.getAllClasses().values())) {
    const entry = manifestEntryFor(registered);
    const owner =
      entry && isCollectionClass(registered, entry)
        ? resolveCollectionItemRegistration(registered, entry)
        : registered;
    if (
      !owner ||
      resolveCatalogCollectionName(owner, manifestEntryFor(owner)) !==
        collectionName
    )
      continue;
    const alias = resolveOperationPermissionAlias(
      entry?.decoratorConfig ?? registered.config,
      action,
    );
    if (alias) {
      actions.add(alias.action);
      continue;
    }
    const methodEntries = entry?.methods
      ? Object.values(entry.methods)
      : Array.from(registered.methods.entries());
    if (
      getPublicCustomMethodNames(methodEntries, [
        'list',
        'get',
        'create',
        'update',
        'delete',
      ]).includes(action)
    ) {
      actions.add(action);
    }
  }
  if (actions.size > 1) throw new Error('Ambiguous operation permission alias');
  const normalizedAction = normalizeOperationPermissionAction(
    [...actions][0] ?? action,
  );
  if (!normalizedAction) {
    throw new Error('Operation permission action must not be empty.');
  }

  return `${collectionName}.${normalizedAction}`;
}

type RegisteredCatalogClass = NonNullable<
  ReturnType<typeof ObjectRegistry.getClass>
>;

function manifestEntryFor(
  registered: RegisteredCatalogClass,
): SmartObjectDefinition | undefined {
  return registered.qualifiedName
    ? findManifestEntryByQualifiedName(registered.qualifiedName)
    : undefined;
}

/**
 * The STI base of a registered class: its oldest registered prototype
 * ancestor declaring `tableStrategy: 'sti'` — the manifest generator's
 * `findSTIBase` rule. Ancestors resolve by constructor, so another package's
 * same-named class cannot stand in for the base.
 */
function registeredStiBase(
  registered: RegisteredCatalogClass,
): RegisteredCatalogClass | undefined {
  let base: RegisteredCatalogClass | undefined;
  for (
    let parent = Object.getPrototypeOf(registered.constructor);
    parent && parent !== Function.prototype;
    parent = Object.getPrototypeOf(parent)
  ) {
    const ancestor = ObjectRegistry.getClassByConstructor(parent);
    if (ancestor?.config?.tableStrategy === 'sti') base = ancestor;
  }
  return base === registered ? undefined : base;
}

/**
 * The permission collection of a registered class, shared by the catalog and
 * the operation guards (#3125). Core resolves configured and manifest
 * namespaces. For an STI subtype decorated before its manifest
 * loads, use the STI base's. A built app registers its own classes without a
 * loaded manifest; its generated routes check the registration's collection,
 * so that is the fallback.
 */
function resolveCatalogCollectionName(
  registered: RegisteredCatalogClass,
  manifestEntry: SmartObjectDefinition | undefined,
): string {
  const collection = resolvePermissionCollection({
    collection: manifestEntry?.collection ?? '',
    permissionCollection: manifestEntry?.permissionCollection,
    decoratorConfig: manifestEntry?.decoratorConfig ?? registered.config,
  });
  if (collection) return collection;
  const stiBase = registeredStiBase(registered);
  return stiBase
    ? resolveCatalogCollectionName(stiBase, manifestEntryFor(stiBase))
    : (registered.collection ?? deriveCollectionName(registered.name));
}

interface CatalogAncestor {
  entry: SmartObjectDefinition;
  registered: RegisteredCatalogClass;
}

function packagePrefix(qualifiedName: string | undefined): string | undefined {
  const separator = qualifiedName?.lastIndexOf(':') ?? -1;
  return qualifiedName && separator > 0
    ? qualifiedName.slice(0, separator)
    : undefined;
}

function findCatalogClass(
  name: string,
  nearQualifiedName: string | undefined,
): RegisteredCatalogClass | undefined {
  if (name.includes(':')) return ObjectRegistry.getClassByQualifiedName(name);
  const prefix = packagePrefix(nearQualifiedName);
  return (
    (prefix
      ? ObjectRegistry.getClassByQualifiedName(`${prefix}:${name}`)
      : undefined) ?? ObjectRegistry.getClass(name)
  );
}

/**
 * The class and its manifest ancestors, nearest first — mirroring the route
 * generator's collection-ancestry walk so an inherited collection class (one
 * that extends another collection without its own type argument) is detected
 * and resolved to the same item.
 */
function collectCatalogAncestry(
  registered: RegisteredCatalogClass,
  manifestEntry: SmartObjectDefinition | undefined,
): CatalogAncestor[] {
  const chain: CatalogAncestor[] = [];
  const seen = new Set<string>();
  let current: CatalogAncestor | undefined = manifestEntry
    ? { entry: manifestEntry, registered }
    : undefined;
  while (current && chain.length < 32) {
    const key = current.registered.qualifiedName ?? current.registered.name;
    if (seen.has(key)) break;
    seen.add(key);
    chain.push(current);
    const parentName =
      current.entry.extendsQualified || current.entry.extends || undefined;
    if (!parentName || parentName === 'SmrtCollection') break;
    const parent = findCatalogClass(
      parentName,
      current.registered.qualifiedName,
    );
    const parentEntry = parent?.qualifiedName
      ? findManifestEntryByQualifiedName(parent.qualifiedName)
      : undefined;
    current =
      parent && parentEntry
        ? { entry: parentEntry, registered: parent }
        : undefined;
  }
  return chain;
}

function isCollectionClass(
  registered: RegisteredCatalogClass,
  manifestEntry: SmartObjectDefinition | undefined,
): boolean {
  return collectCatalogAncestry(registered, manifestEntry).some(({ entry }) =>
    isCollectionManifestEntry(entry),
  );
}

function resolveCollectionItemRegistration(
  registered: RegisteredCatalogClass,
  manifestEntry: SmartObjectDefinition,
): RegisteredCatalogClass | undefined {
  const ancestry = collectCatalogAncestry(registered, manifestEntry);
  for (const { entry, registered: ancestor } of ancestry) {
    const typeArg = entry.extendsTypeArg;
    if (typeof typeArg === 'string' && typeArg.length > 0) {
      return findCatalogClass(typeArg, ancestor.qualifiedName);
    }
  }
  for (const { registered: ancestor } of ancestry) {
    if (!ancestor.name.endsWith('Collection')) continue;
    const item = findCatalogClass(
      ancestor.name.slice(0, -'Collection'.length),
      ancestor.qualifiedName,
    );
    if (item) return item;
  }
  return undefined;
}

function getCollectionClassActionDefinitions(
  registered: RegisteredCatalogClass,
  manifestEntry: SmartObjectDefinition | undefined,
  standardActions: readonly string[],
): PermissionDefinition[] {
  if (!manifestEntry) return [];
  const item = resolveCollectionItemRegistration(registered, manifestEntry);
  if (!item) return [];
  const itemEntry = item.qualifiedName
    ? findManifestEntryByQualifiedName(item.qualifiedName)
    : undefined;
  if (isCollectionClass(item, itemEntry)) return [];
  const collection = resolveCatalogCollectionName(item, itemEntry);
  const objectConfig = manifestEntry.decoratorConfig ?? registered.config;
  const methodEntries = manifestEntry.methods
    ? Object.values(manifestEntry.methods)
    : Array.from(registered.methods.entries());
  const catalogApi = ownCollectionApiConfig(
    objectConfig?.api,
    manifestEntry,
    itemEntry,
  );
  return getPublicCustomMethodNames(methodEntries, standardActions)
    .filter((methodName) => isOperationEnabled(catalogApi, methodName))
    .flatMap((methodName) => {
      const alias = resolveOperationPermissionAlias(objectConfig, methodName);
      const action = alias?.action ?? methodName;
      const definition: PermissionDefinition = {
        className: item.name,
        collection,
        description: `Allows ${action} on ${humanizeResource(collection).toLowerCase()}`,
        name: `${capitalize(action)} ${humanizeResource(collection)}`,
        qualifiedName: item.qualifiedName,
        slug: `${collection}.${action}`,
      };
      addAliasDatabaseBindings(definition, alias, item, itemEntry);
      const reads = isReadAction(
        objectConfig,
        methodName,
        manifestEntry.methods?.[methodName] ??
          registered.methods.get(methodName),
      );
      return reads
        ? [
            definition,
            {
              className: item.name,
              collection,
              qualifiedName: item.qualifiedName,
              slug: `${collection}.read`,
            },
          ]
        : [definition];
    });
}

/**
 * The model whose row supplies this model's declared `display.label.via`: the
 * target of that relationship, or of the text field that `display.references`
 * points at a model. The collection and the generated reads resolve it alike.
 */
function linkedLabelTarget(
  registered: RegisteredCatalogClass,
): RegisteredCatalogClass | undefined {
  const display = (
    manifestEntryFor(registered)?.decoratorConfig ?? registered.config
  )?.display;
  const projection = resolveDisplayLabelProjection(display?.label);
  if (!projection) return undefined;
  const target =
    ObjectRegistry.resolveRelationshipTarget(
      registered.qualifiedName ?? registered.name,
      projection.via,
    ) ?? display?.references?.[projection.via];
  return target ? ObjectRegistry.getClass(target) : undefined;
}

type CatalogMethodDefinition = NonNullable<
  Parameters<typeof resolveEffectiveActionMetadata>[0]['method']
>;

/**
 * Whether a custom action is a read the generated surfaces gate on
 * `<collection>.read`: a GET route or a tool declaring the effect `read`, with
 * no `operationPermissions` alias naming another grant.
 */
function isReadAction(
  config: { api?: unknown } | undefined,
  methodName: string,
  method: unknown,
): boolean {
  if (resolveOperationPermissionAlias(config, methodName)) return false;
  const effective = resolveEffectiveActionMetadata({
    actionName: methodName,
    ...(method ? { method: method as CatalogMethodDefinition } : {}),
    apiConfig: config?.api,
  });
  return effective.httpMethod === 'GET' || effective.effect === 'read';
}

/**
 * The collection's own `api` config for cataloguing its operation slugs. A
 * collection's unset surface inherits its model's (smrt-core
 * `inheritedCollectionSurface`), which gates the generated routes; the
 * services in this package still assert the collection's operation slugs
 * (`tenants.moveToParent`, ...), so an inherited include list reads as unset
 * here, exactly as before the collection inherited it. An inherited `false`
 * stays `false`, as it always has.
 */
function ownCollectionApiConfig(
  apiConfig: unknown,
  collectionEntry: SmartObjectDefinition,
  itemEntry: SmartObjectDefinition | undefined,
): unknown {
  if (apiConfig === undefined || apiConfig === false || !itemEntry) {
    return apiConfig;
  }
  const inherited = inheritedCollectionSurface(
    'api',
    itemEntry.decoratorConfig ?? {},
    {
      collection: new Set(Object.keys(collectionEntry.methods ?? {})),
      item: new Set(Object.keys(itemEntry.methods ?? {})),
    },
  );
  return inherited !== undefined &&
    inherited !== false &&
    JSON.stringify(inherited) === JSON.stringify(apiConfig)
    ? undefined
    : apiConfig;
}

function addAliasDatabaseBindings(
  definition: PermissionDefinition,
  alias: ReturnType<typeof resolveOperationPermissionAlias>,
  registered: RegisteredCatalogClass,
  manifestEntry: SmartObjectDefinition | undefined,
): void {
  if (!alias?.databaseActions?.length) return;
  const tableName =
    manifestEntry?.schema?.tableName ??
    registered.schema?.tableName ??
    registered.config.tableName;
  if (!tableName)
    throw new Error('Permission SQL binding requires a table name');
  mergeBindings(definition, {
    slug: definition.slug,
    postgres: {
      bindings: alias.databaseActions.map((action) => ({
        action,
        tableName,
        ...(registered.tenantScopedConfig?.field
          ? { tenantField: toSnakeCase(registered.tenantScopedConfig.field) }
          : {}),
      })),
    },
  });
}

function isCollectionManifestEntry(objectDef?: SmartObjectDefinition): boolean {
  return (
    objectDef?.extends === 'SmrtCollection' ||
    objectDef?.extendsTypeArg !== undefined
  );
}

interface ManifestMethodCandidate {
  isPublic?: boolean;
  name?: string;
}

interface FieldReadPermissionCandidate {
  _meta?: {
    readPermission?: unknown;
  };
  readPermission?: unknown;
}

type MethodCandidate =
  | ManifestMethodCandidate
  | readonly [string, ManifestMethodCandidate];

function isMethodEntryTuple(
  method: MethodCandidate,
): method is readonly [string, ManifestMethodCandidate] {
  return Array.isArray(method);
}

function normalizeMethodCandidate(
  method: MethodCandidate,
): ManifestMethodCandidate {
  if (isMethodEntryTuple(method)) {
    const [name, definition] = method;
    return { ...definition, name: definition.name ?? name };
  }
  return method;
}

function getPublicCustomMethodNames(
  methodEntries: MethodCandidate[],
  standardActions: readonly string[],
): string[] {
  return Array.from(
    new Set(
      methodEntries.flatMap((method) => {
        const { isPublic, name } = normalizeMethodCandidate(method);
        if (!name || isPublic !== true || standardActions.includes(name)) {
          return [];
        }
        return [name];
      }),
    ),
  );
}

function getCustomMethodExposureNames(
  config: unknown,
  availableCustomMethods: string[],
): Set<string> {
  if (!config || config === false) {
    return new Set();
  }

  if (config === true || typeof config !== 'object') {
    return new Set(availableCustomMethods);
  }

  const rawInclude = (config as { include?: string[] }).include;
  const include = Array.isArray(rawInclude) ? [...rawInclude] : undefined;
  const rawExclude = (config as { exclude?: string[] }).exclude;
  const exclude: string[] = Array.isArray(rawExclude) ? [...rawExclude] : [];

  if (!include) {
    return new Set(
      availableCustomMethods.filter(
        (methodName) => !exclude.includes(methodName),
      ),
    );
  }

  const baseMethods = include.filter((methodName) =>
    availableCustomMethods.includes(methodName),
  );

  return new Set(
    baseMethods.filter((methodName) => !exclude.includes(methodName)),
  );
}

/**
 * Identity/RBAC models whose operation slugs are catalogued as their FULL
 * vocabulary (CRUD plus every public custom method), independent of which
 * generated transports they expose (#3742).
 *
 * Their generated REST/MCP surface is read-only (#1400) and their generated
 * CLI is now read-only or closed (#3742), yet the permission-gated users
 * services and consumers' hand-written handlers still assert slugs such as
 * `memberships.create` or `tenants.moveToParent` through
 * `assertOperationPermission()`, which requires catalog presence. Those slugs
 * used to be catalogued only because the CLI accidentally exposed full CRUD;
 * closing the transport must not silently drop them from the catalog (and so
 * from role seeding).
 */
const USERS_AUTHORITY_CATALOG_MODELS: ReadonlySet<string> = new Set(
  [
    'Group',
    'GroupMember',
    'GroupRole',
    'Membership',
    'MembershipOverride',
    'Permission',
    'ResourceGrant',
    'Role',
    'RolePermission',
    'Session',
    'Tenant',
    'TenantGuestGrant',
    'TenantIntegration',
    'TenantPermissionOverride',
    'User',
    'UsersMagicLinkToken',
  ].map((className) => `@happyvertical/smrt-users:${className}`),
);

function isOperationEnabled(config: unknown, action: string): boolean {
  if (config === false) {
    return false;
  }

  if (config && typeof config === 'object') {
    const include = Array.isArray((config as { include?: string[] }).include)
      ? (config as { include?: string[] }).include
      : undefined;
    const rawExclude = (config as { exclude?: string[] }).exclude;
    const exclude: string[] = Array.isArray(rawExclude) ? [...rawExclude] : [];

    if (include && !include.includes(action)) {
      return false;
    }
    if (exclude.includes(action)) {
      return false;
    }
  }

  return true;
}

function normalizePostgresAction(
  action: PostgresPermissionBinding['action'],
): PostgresPermissionAction {
  const normalized = action.toUpperCase();
  if (
    normalized === 'SELECT' ||
    normalized === 'INSERT' ||
    normalized === 'UPDATE' ||
    normalized === 'DELETE'
  ) {
    return normalized;
  }

  throw new Error(
    `Unsupported Postgres permission action '${action}'. Expected SELECT, INSERT, UPDATE, or DELETE.`,
  );
}

function normalizeBinding(
  binding: PostgresPermissionBinding,
  fallbackPermission: string,
): PostgresPermissionBinding {
  return {
    action: normalizePostgresAction(binding.action),
    permission: binding.permission || fallbackPermission,
    schemaName: binding.schemaName,
    tableName: binding.tableName,
    tenantField: binding.tenantField,
  };
}

function mergeStringField(
  fieldName:
    | 'category'
    | 'className'
    | 'collection'
    | 'description'
    | 'name'
    | 'qualifiedName',
  existing: PermissionDefinition,
  incoming: PermissionDefinition,
  slug: string,
): void {
  const existingValue = existing[fieldName];
  const incomingValue = incoming[fieldName];

  if (!incomingValue) {
    return;
  }

  if (!existingValue) {
    existing[fieldName] = incomingValue;
    return;
  }

  if (existingValue !== incomingValue) {
    throw new Error(
      `Conflicting permission metadata for '${slug}' field '${fieldName}': '${existingValue}' !== '${incomingValue}'`,
    );
  }
}

function mergeBindings(
  existing: PermissionDefinition,
  incoming: PermissionDefinition,
): void {
  const existingBindings = existing.postgres?.bindings ?? [];
  const incomingBindings = incoming.postgres?.bindings ?? [];
  if (incomingBindings.length === 0) {
    return;
  }

  const seen = new Set(
    existingBindings.map((binding) =>
      [
        binding.permission,
        binding.action,
        binding.schemaName ?? '',
        binding.tableName,
        binding.tenantField ?? '',
      ].join('|'),
    ),
  );

  const mergedBindings = [...existingBindings];
  for (const binding of incomingBindings) {
    const normalized = normalizeBinding(binding, incoming.slug);
    const key = [
      normalized.permission,
      normalized.action,
      normalized.schemaName ?? '',
      normalized.tableName,
      normalized.tenantField ?? '',
    ].join('|');
    if (!seen.has(key)) {
      seen.add(key);
      mergedBindings.push(normalized);
    }
  }

  existing.postgres = {
    bindings: mergedBindings,
  };
}

function normalizeDefinition(
  definition: PermissionDefinition,
  source: PermissionCatalogSource,
): PermissionDefinition {
  if (!definition.slug || !isValidPermissionSlug(definition.slug.trim())) {
    throw new Error(
      `Invalid permission slug '${definition.slug}'. Expected 'resource.action[.scope...]'.`,
    );
  }

  const slug = definition.slug.trim();
  return {
    category: definition.category ?? parsePermissionSlug(slug).resource,
    className: definition.className,
    collection: definition.collection,
    description: definition.description ?? defaultPermissionDescription(slug),
    name: definition.name ?? defaultPermissionName(slug),
    postgres: definition.postgres?.bindings
      ? {
          bindings: definition.postgres.bindings.map((binding) =>
            normalizeBinding(binding, slug),
          ),
        }
      : undefined,
    qualifiedName: definition.qualifiedName,
    slug,
    source,
  };
}

function mergeDefinitionSet(
  current: Map<string, PermissionDefinition>,
  incomingDefinitions: PermissionDefinition[],
  source: PermissionCatalogSource,
  declaredLabels: Set<string>,
): void {
  for (const rawDefinition of incomingDefinitions) {
    const definition = normalizeDefinition(rawDefinition, source);
    const existing = current.get(definition.slug);

    if (!existing) {
      current.set(definition.slug, definition);
      continue;
    }

    for (const field of ['category', 'description', 'name'] as const) {
      const label = `${field}:${definition.slug}`;
      // The labels of a model's permission are generated from its collection
      // name, so the first explicit declaration replaces them. A second one
      // that disagrees is still a conflict.
      if (existing.source === 'manifest' && !declaredLabels.has(label)) {
        if (!rawDefinition[field]) continue;
        existing[field] = definition[field];
        declaredLabels.add(label);
        continue;
      }
      mergeStringField(field, existing, definition, definition.slug);
    }
    mergeStringField('className', existing, definition, definition.slug);
    mergeStringField('collection', existing, definition, definition.slug);
    mergeStringField('qualifiedName', existing, definition, definition.slug);
    mergeBindings(existing, definition);
  }
}

/** Whether syncing `definition` would change the persisted row. */
function definitionChangesPermission(
  existing: Permission,
  definition: PermissionDefinition,
): boolean {
  return (
    (definition.name ?? existing.name) !== existing.name ||
    (definition.description ?? existing.description) !== existing.description ||
    (definition.category ?? existing.category) !== existing.category
  );
}

export class PermissionCatalogService {
  constructor(private readonly options: SmrtClassOptions = {}) {}

  getUsersConfig(): UsersConfig {
    return getPackageConfig<UsersConfig>('users', {});
  }

  getRuntimePermissionDefinitions(): PermissionDefinition[] {
    return Array.from(getRuntimePermissionRegistrations().values()).flat();
  }

  getCustomPermissionDefinitions(): PermissionDefinition[] {
    return this.getUsersConfig().permissions?.custom ?? [];
  }

  getCatalog(): PermissionCatalog {
    const manifestPermissions = this.getManifestPermissionDefinitions();
    const customPermissions = this.getCustomPermissionDefinitions();
    const runtimePermissions = this.getRuntimePermissionDefinitions();

    const merged = new Map<string, PermissionDefinition>();
    const labels = new Set<string>();
    mergeDefinitionSet(merged, manifestPermissions, 'manifest', labels);
    mergeDefinitionSet(merged, customPermissions, 'config', labels);
    mergeDefinitionSet(merged, runtimePermissions, 'runtime', labels);

    return {
      customPermissions: customPermissions.map((definition) =>
        normalizeDefinition(definition, 'config'),
      ),
      manifestPermissions: manifestPermissions.map((definition) =>
        normalizeDefinition(definition, 'manifest'),
      ),
      permissions: Array.from(merged.values()).sort((left, right) =>
        left.slug.localeCompare(right.slug),
      ),
      runtimePermissions: runtimePermissions.map((definition) =>
        normalizeDefinition(definition, 'runtime'),
      ),
    };
  }

  deriveOperationPermissionSlug(
    collection: OperationPermissionCollectionInput,
    action: string,
  ): string {
    return deriveOperationPermissionSlug(collection, action);
  }

  hasPermissionSlug(slug: string): boolean {
    return this.getCatalog().permissions.some(
      (permission) => permission.slug === slug,
    );
  }

  async syncPermissionCatalog(
    options: { bulkCreates?: boolean } = {},
  ): Promise<PermissionCatalogSyncResult> {
    const catalog = this.getCatalog();
    const permissions = await PermissionCollection.create(
      withoutListBounds(this.options),
    );

    const created: string[] = [];
    const unchanged: string[] = [];
    const updated: string[] = [];

    // Load the live catalog in ONE read rather than a `findBySlug()` per
    // definition (#3022). The catalog is registry-derived, so its size grows
    // with every consumed package's object and action surface: on a consumer
    // app it is thousands of slugs, and a per-slug SELECT made this bootstrap
    // scale linearly with the registry — it is the dominant cost of a cold
    // first write, and it doubled between 0.51.7 and 0.51.11 purely because
    // the catalog grew. `list({})` applies no implicit bound (see
    // `applyListBounds`), so this is the whole table, exactly what the
    // per-slug probes collectively read.
    const existingBySlug = new Map<string, Permission>();
    for (const permission of await permissions.list({})) {
      if (typeof permission.slug === 'string' && permission.slug.length > 0) {
        existingBySlug.set(permission.slug, permission);
      }
    }

    // Unchanged slugs settle from that one read. Only rows that need a write
    // go to the writer, which commits them in batches rather than one durable
    // commit per row (#3323).
    const pending = catalog.permissions.filter((definition) => {
      const existing = existingBySlug.get(definition.slug);
      if (existing && !definitionChangesPermission(existing, definition)) {
        unchanged.push(definition.slug);
        return false;
      }
      return true;
    });

    await writeInSeedingBatches(
      permissions.db as DatabaseInterface,
      pending,
      async (database, batch) => {
        const batchPermissions = await PermissionCollection.create({
          ...this.options,
          db: database,
        });
        for (let index = 0; index < batch.length; index++) {
          const definition = batch[index];
          const existing = existingBySlug.get(definition.slug) ?? null;
          if (!existing) {
            const missing = [definition];
            const missingSlugs = new Set([definition.slug]);
            // A duplicate must observe the row just written by the prior
            // iteration, preserving the per-row update/unchanged decision.
            while (
              options.bulkCreates &&
              index + 1 < batch.length &&
              !existingBySlug.has(batch[index + 1].slug) &&
              !missingSlugs.has(batch[index + 1].slug)
            ) {
              const next = batch[++index];
              missing.push(next);
              missingSlugs.add(next.slug);
            }
            const inputs = missing.map((entry) => ({
              category:
                entry.category ?? parsePermissionSlug(entry.slug).resource,
              description: entry.description ?? '',
              name: entry.name ?? entry.slug,
              slug: entry.slug,
            }));
            // createMany owns validation, lifecycle/audit fallback, and one
            // change-feed record per row. Only opt-in local setup batches it.
            const inserted = options.bulkCreates
              ? await batchPermissions.createMany(inputs)
              : [await batchPermissions.create(inputs[0])];
            for (let row = 0; row < inserted.length; row++) {
              existingBySlug.set(missing[row].slug, inserted[row]);
              created.push(missing[row].slug);
            }
            continue;
          }

          if (!definitionChangesPermission(existing, definition)) {
            unchanged.push(definition.slug);
            continue;
          }

          existing.name = definition.name ?? existing.name;
          existing.description = definition.description ?? existing.description;
          existing.category = definition.category ?? existing.category;
          // The row may have been loaded or created outside this batch's
          // transaction; persist it through the batch's handle.
          await existing.withDatabase(database, (row) => row.save());
          updated.push(definition.slug);
        }
      },
    );

    return {
      catalog,
      created,
      unchanged,
      updated,
    };
  }

  private getManifestPermissionDefinitions(): PermissionDefinition[] {
    const standardActions = ['list', 'get', 'create', 'update', 'delete'];
    const definitions = new Map<string, PermissionDefinition>();
    const seenRegistrations = new Set<RegisteredCatalogClass>();

    for (const [, registered] of ObjectRegistry.getAllClasses()) {
      // A source registration can retain its simple key while manifest
      // hydration adds its qualified key. Build the catalog once per concrete
      // registration, preserving package identity instead of a simple-name
      // first-match lookup.
      if (seenRegistrations.has(registered)) continue;
      seenRegistrations.add(registered);

      const manifestEntry = registered?.qualifiedName
        ? findManifestEntryByQualifiedName(registered.qualifiedName)
        : undefined;

      if (isCollectionClass(registered, manifestEntry)) {
        // Mutating custom API actions hosted on a collection class are
        // generated at the item collection's route and gated on
        // `<itemCollection>.<method>` (#2977), so catalog that slug here.
        for (const definition of getCollectionClassActionDefinitions(
          registered,
          manifestEntry,
          standardActions,
        )) {
          const existing = definitions.get(definition.slug);
          if (existing) mergeBindings(existing, definition);
          else definitions.set(definition.slug, definition);
        }
        continue;
      }

      const className = registered.name;
      const qualifiedName = registered.qualifiedName;
      const objectConfig = manifestEntry?.decoratorConfig ?? registered.config;
      const collection = resolveCatalogCollectionName(
        registered,
        manifestEntry,
      );
      // A shared STI namespace belongs to its effective root, never whichever
      // subtype happens to be visited last. Explicit child namespaces retain
      // their own CRUD; custom methods and field permissions remain below.
      const registryKey = qualifiedName ?? className;
      const ownsCrud =
        !ObjectRegistry.getSTIBase(registryKey) ||
        !ObjectRegistry.getInheritanceChain(registryKey).some((ancestor) => {
          const parent = ObjectRegistry.getClass(ancestor);
          return (
            parent &&
            parent !== registered &&
            resolveCatalogCollectionName(parent, manifestEntryFor(parent)) ===
              collection
          );
        });
      // Authority models catalog their full vocabulary even though their
      // generated CLI is closed or read-only (#3742).
      const catalogCliConfig =
        qualifiedName && USERS_AUTHORITY_CATALOG_MODELS.has(qualifiedName)
          ? true
          : objectConfig.cli;

      const readExposed =
        isOperationEnabled(objectConfig.api, 'list') ||
        isOperationEnabled(objectConfig.api, 'get') ||
        isOperationEnabled(catalogCliConfig, 'list') ||
        isOperationEnabled(catalogCliConfig, 'get') ||
        isOperationEnabled(objectConfig.mcp, 'list') ||
        isOperationEnabled(objectConfig.mcp, 'get');
      const readSlug = `${collection}.read`;
      // Keep the canonical resource name when a separate model reuses its
      // read grant. Both models still authorize operations with that slug.
      const reusesPermissionCollection =
        objectConfig.permissionCollection !== undefined &&
        collection !== (manifestEntry?.collection ?? registered.collection);
      if (
        ownsCrud &&
        readExposed &&
        (!reusesPermissionCollection || !definitions.has(readSlug))
      ) {
        definitions.set(readSlug, {
          ...definitions.get(readSlug),
          className,
          collection,
          qualifiedName,
          slug: readSlug,
        });
      }

      const fieldEntries = manifestEntry?.fields
        ? Object.entries(manifestEntry.fields)
        : Array.from(
            (registered.inheritedFields ?? registered.fields).entries(),
          );
      for (const [fieldName, fieldDef] of fieldEntries) {
        const field = fieldDef as FieldReadPermissionCandidate;
        const readPermission =
          typeof field.readPermission === 'string'
            ? field.readPermission
            : typeof field._meta?.readPermission === 'string'
              ? field._meta.readPermission
              : undefined;
        if (!readPermission || definitions.has(readPermission)) {
          continue;
        }
        definitions.set(readPermission, {
          className,
          collection,
          description: `Allows reading ${fieldName} on ${humanizeResource(collection).toLowerCase()}`,
          name: `Read ${humanizeResource(fieldName)} on ${humanizeResource(collection)}`,
          qualifiedName,
          slug: readPermission,
        });
      }

      for (const action of ['create', 'update', 'delete'] as const) {
        const exposed =
          isOperationEnabled(objectConfig.api, action) ||
          isOperationEnabled(catalogCliConfig, action) ||
          isOperationEnabled(objectConfig.mcp, action);
        if (!ownsCrud || !exposed) {
          continue;
        }

        definitions.set(`${collection}.${action}`, {
          ...definitions.get(`${collection}.${action}`),
          className,
          collection,
          qualifiedName,
          slug: `${collection}.${action}`,
        });
      }

      const methodEntries = manifestEntry?.methods
        ? Object.values(manifestEntry.methods)
        : Array.from(registered.methods.entries());
      const publicCustomMethodNames = getPublicCustomMethodNames(
        methodEntries,
        standardActions,
      );
      const customApiMethods = new Set<string>();
      const customCliMethods = getCustomMethodExposureNames(
        catalogCliConfig,
        publicCustomMethodNames,
      );
      const customMcpMethods = getCustomMethodExposureNames(
        objectConfig.mcp,
        publicCustomMethodNames,
      );

      for (const methodName of publicCustomMethodNames) {
        if (isOperationEnabled(objectConfig.api, methodName)) {
          customApiMethods.add(methodName);
        }
      }

      const customMethods = new Set<string>([
        ...customApiMethods,
        ...customCliMethods,
        ...customMcpMethods,
      ]);

      for (const methodName of customMethods) {
        const alias = resolveOperationPermissionAlias(objectConfig, methodName);
        const permissionAction = alias?.action ?? methodName;
        const slug = `${collection}.${permissionAction}`;
        const definition = definitions.get(slug) ?? {
          className,
          collection,
          qualifiedName,
          slug,
          description: `Allows ${permissionAction} on ${humanizeResource(collection).toLowerCase()}`,
          name: `${capitalize(permissionAction)} ${humanizeResource(collection)}`,
        };
        addAliasDatabaseBindings(definition, alias, registered, manifestEntry);
        definitions.set(slug, definition);
        // A read-only custom action is gated on `<collection>.read`, which a
        // model with no generated list or get would otherwise not catalogue.
        if (
          !definitions.has(readSlug) &&
          isReadAction(
            objectConfig,
            methodName,
            manifestEntry?.methods?.[methodName] ??
              registered.methods.get(methodName),
          )
        ) {
          definitions.set(readSlug, {
            className,
            collection,
            qualifiedName,
            slug: readSlug,
          });
        }
      }
    }

    // A label declared through `display.label.via` is a field of the linked
    // model, so generated reads join it only for a caller holding that model's
    // `.read`. Catalogue it even when the linked model has no surface itself.
    for (const registered of seenRegistrations) {
      const target = linkedLabelTarget(registered);
      if (!target) continue;
      const collection = resolveCatalogCollectionName(
        target,
        manifestEntryFor(target),
      );
      const slug = `${collection}.read`;
      if (definitions.has(slug)) continue;
      definitions.set(slug, {
        className: target.name,
        collection,
        qualifiedName: target.qualifiedName,
        slug,
      });
    }

    return Array.from(definitions.values()).sort((left, right) =>
      left.slug.localeCompare(right.slug),
    );
  }

  static create(options: SmrtClassOptions = {}): PermissionCatalogService {
    return new PermissionCatalogService(options);
  }
}

export async function syncPermissionCatalog(
  options: SmrtClassOptions = {},
): Promise<PermissionCatalogSyncResult> {
  return PermissionCatalogService.create(options).syncPermissionCatalog();
}
