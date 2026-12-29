/**
 * Read permission on the paths that return a model's rows without being that
 * model's own route: the change feed, a linked display label and MCP tools.
 *
 * Every function asks the shared decision (`authorize`, `route-authz.ts`) for
 * `<collection>.read` of the model whose rows would be returned, so these
 * paths and the model's own list and get answer one caller alike.
 */

import type { ChangeFeedReadAccess } from '../change-feed-authz';
import { GUEST_CALLER_KIND } from '../guest-request';
import { ObjectRegistry } from '../registry';
import { resolveRelationshipTargetName } from '../relationship-loader';
import { type MatchedRow, mayUpdateMatchedRow } from '../request-create';
import { foreignRowModel, modelOfInstance } from '../request-input';
import {
  DISPLAY_LABEL_FIELD,
  resolveDisplayLabelProjection,
} from '../ui-metadata';
import { toSnakeCase } from '../utils';
import { isCrudOperation } from './custom-action';
import {
  type APIRequestPrincipal,
  customActionPermission,
  modelRoutePolicy,
  permissionDenied,
  RequestPrincipalRefusal,
  readActionPermission,
} from './request-principal';
import { authorize } from './route-authz';

function mayRead(model: string, principal: APIRequestPrincipal): boolean {
  return authorize({ principal, op: 'read', ...modelRoutePolicy(model) }).allow;
}

/** Whether a generated surface config leaves `list` or `get` open. */
function opensReads(config: unknown): boolean {
  if (config === false) return false;
  if (!config || typeof config !== 'object') return true;
  const { include, exclude } = config as {
    include?: readonly string[];
    exclude?: readonly string[];
  };
  return ['list', 'get'].some(
    (action) =>
      (!include || include.includes(action)) && !exclude?.includes(action),
  );
}

/**
 * Which change-feed tables `principal` may read. A table is readable when the
 * caller may read every model stored in it that has generated reads (a feed
 * entry does not say which member of a shared STI table a row is), and refused
 * when it may not read one of them. A table with no such model has no `.read`
 * permission anyone could hold: it is neither, so only a registered
 * `authorizeChangeFeed` hook can open it.
 */
export function changeFeedReadAccess(
  principal: APIRequestPrincipal,
): ChangeFeedReadAccess {
  let settled: ChangeFeedReadAccess | undefined;
  let settledFor = -1;
  // A long-lived stream keeps this object while models are activated, so the
  // answer is settled again when the registry has grown.
  const current = (): ChangeFeedReadAccess => {
    const { size } = ObjectRegistry.getAllClasses();
    if (!settled || settledFor !== size) {
      settled = settleFeedTables(principal);
      settledFor = size;
    }
    return settled;
  };
  return {
    get readable() {
      return current().readable;
    },
    get refused() {
      return current().refused;
    },
  };
}

function settleFeedTables(
  principal: APIRequestPrincipal,
): ChangeFeedReadAccess {
  const readable = new Set<string>();
  const refused = new Set<string>();
  for (const [key, info] of ObjectRegistry.getAllClasses()) {
    if (info.collectionOf) continue;
    const table = ObjectRegistry.getTableName(key);
    if (!table || refused.has(table)) continue;
    const config = ObjectRegistry.getConfig(key);
    if (![config.api, config.cli, config.mcp].some(opensReads)) continue;
    if (mayRead(key, principal)) {
      readable.add(table);
    } else {
      readable.delete(table);
      refused.add(table);
    }
  }
  return { readable, refused };
}

/** The columns a query can only answer by joining the linked record. */
function linkedColumns(model: string): ReadonlySet<string> {
  const columns = new Set([toSnakeCase(DISPLAY_LABEL_FIELD)]);
  const links = ObjectRegistry.getConfig(model).writeThrough ?? {};
  for (const link of Object.values(links)) {
    for (const name of [
      ...link.fields,
      ...Object.keys(link.virtualFields ?? {}),
    ]) {
      columns.add(toSnakeCase(name));
    }
  }
  return columns;
}

/** Every name a filter's keys and an ordering's terms mention. */
function namesInQuery(value: unknown, names: string[] = []): string[] {
  if (typeof value === 'string') {
    names.push(...(value.match(/\w+/g) ?? []));
  } else if (Array.isArray(value)) {
    for (const entry of value) namesInQuery(entry, names);
  } else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      namesInQuery(key, names);
      // A nested record or list may hold further conditions; a scalar is a
      // value, not a name.
      if (entry && typeof entry === 'object') {
        for (const nested of Array.isArray(entry) ? entry : [entry]) {
          if (nested && typeof nested === 'object') namesInQuery(nested, names);
        }
      }
    }
  }
  return names;
}

/**
 * Whether a read of `model` may join its linked display label
 * (`display.label.via`) for this caller. The label is a field of another
 * model's row, so the caller must be allowed to read that model; otherwise the
 * read is served without the label. A model whose reads are public publishes
 * its declared label with them, and a guest keeps the guest rules.
 *
 * @param query - The caller's filter and ordering
 * @throws {RequestPrincipalRefusal} 403 when the label is not allowed and the
 *   query filters or sorts by a linked field, which would reveal its value
 */
export async function mayReadLinkedLabel(
  model: string,
  principal: APIRequestPrincipal,
  query: { where?: unknown; orderBy?: unknown } = {},
): Promise<boolean> {
  const config = ObjectRegistry.getConfig(model);
  const projection = resolveDisplayLabelProjection(config.display?.label);
  if (!projection) return true;
  if (principal.callerKind === GUEST_CALLER_KIND) return true;
  if (modelRoutePolicy(model).publicAccess !== false) return true;

  const identity = ObjectRegistry.getClass(model)?.qualifiedName ?? model;
  const edge = ObjectRegistry.getRelationships(identity).find(
    (relationship) =>
      relationship.fieldName === projection.via &&
      (relationship.type === 'foreignKey' ||
        relationship.type === 'crossPackageRef'),
  );
  const target = edge
    ? await resolveRelationshipTargetName(edge)
    : config.display?.references?.[projection.via];
  // An unresolvable link is the collection's own error to report.
  if (!target || mayRead(target, principal)) return true;

  const linked = linkedColumns(model);
  const names = [...namesInQuery(query.where), ...namesInQuery(query.orderBy)];
  if (names.some((name) => linked.has(toSnakeCase(name)))) {
    throw permissionDenied();
  }
  return false;
}

/**
 * Refuse an MCP tool to a caller without the permission the model's routes
 * require: `<collection>.read` for a read, `<collection>.<action>` for a write,
 * or the action's declared `operationPermissions` alias. The one permission
 * decision of every MCP tool, made by the same `authorize` as REST.
 *
 * Call it before any lookup, so the refusal never says whether a row exists.
 * A create through an STI base is asked again for the resolved target, and an
 * update, delete or item action again with the loaded `row`, whose own type
 * decides too, by the alias that type declares.
 *
 * @param input.action - A CRUD action, or the method name of a custom action
 *   as declared (never the lowercased tool name: a slug keeps its case)
 * @param input.readOnly - A custom tool that declares the effect `read`
 * @param input.permissions - The caller's grants; `undefined` is a caller with
 *   none. A trusted operator is the host's to recognise, and is not asked.
 * @param input.row - The loaded row. Only a row of a subtype of `model` is
 *   decided; one whose own model cannot be resolved is refused.
 * @throws {RequestPrincipalRefusal} 403 `PERMISSION_DENIED`
 */
export function assertToolPermission(input: {
  model: string;
  action: string;
  readOnly?: boolean;
  permissions: Iterable<string> | undefined;
  row?: object;
}): void {
  const { action } = input;
  let { model } = input;
  if (input.row) {
    const own = foreignRowModel(input.row, model);
    if (own === null) throw permissionDenied();
    if (own === undefined) return;
    model = own;
  }
  const mutating =
    action !== 'list' && action !== 'get' && input.readOnly !== true;
  const decision = authorize({
    principal: {
      tenantId: null,
      allowCrossTenant: false,
      // Sign-in is the MCP host's own rule, decided before this.
      authenticated: true,
      ...(input.permissions ? { permissions: input.permissions } : {}),
    },
    op: action,
    mutating,
    ...(isCrudOperation(action)
      ? {}
      : {
          permissionAction: mutating
            ? customActionPermission(model, action)
            : readActionPermission(model, action),
        }),
    ...modelRoutePolicy(model),
  });
  if (!decision.allow) throw permissionDenied();
}

/** The caller of a tool, whose host has decided sign-in already. */
function toolPrincipal(permissions: Iterable<string>): APIRequestPrincipal {
  return {
    tenantId: null,
    allowCrossTenant: false,
    authenticated: true,
    permissions: [...permissions],
  };
}

/**
 * {@link mayReadLinkedLabel} for a tool's read of `model`.
 *
 * @param input.permissions - The caller's grants; `undefined` is the trusted
 *   operator of the process
 * @throws {RequestPrincipalRefusal} 403 when the query filters or sorts by a
 *   linked field the caller may not read
 */
export async function toolMayReadLinkedLabel(input: {
  model: string;
  permissions: Iterable<string> | undefined;
  where?: unknown;
  orderBy?: unknown;
}): Promise<boolean> {
  return (
    !input.permissions ||
    mayReadLinkedLabel(input.model, toolPrincipal(input.permissions), input)
  );
}

/**
 * Whether the caller of an MCP write may replace the stored row it matched:
 * the update tool is open and permitted for the tool's model and for the row's
 * own, as an update of that row through the same model requires. A linked
 * record needs its own model's create or update tool.
 *
 * @param input.tenantId - The caller's tenant, for the runtime exposure gate
 */
export function toolMayReplaceRow(input: {
  model: string;
  row: MatchedRow;
  permissions: Iterable<string>;
  tenantId?: string | null;
}): Promise<boolean> {
  const permissions = [...input.permissions];
  return mayUpdateMatchedRow(
    input.model,
    input.row,
    'mcp',
    (model, action) => {
      try {
        assertToolPermission({ model, action, permissions });
        return true;
      } catch (error) {
        if (error instanceof RequestPrincipalRefusal) return false;
        throw error;
      }
    },
    { surface: 'mcp', tenantId: input.tenantId },
  );
}

/**
 * The permissions a create or update of `model` may ask for on the models it
 * writes linked records of (`writeThrough`): their create and update, and the
 * update of each subtype a linked row may have. A host that narrows a
 * credential to the operations it offers adds those the caller holds, or the
 * offered operation is refused.
 *
 * @param action - The operation offered; any but `create` and `update` has none
 */
export async function linkedWritePermissions(
  model: string,
  action: string,
): Promise<string[]> {
  if (action !== 'create' && action !== 'update') return [];
  const links = ObjectRegistry.getConfig(model).writeThrough ?? {};
  const identity = ObjectRegistry.getClass(model)?.qualifiedName ?? model;
  const permissions = new Set<string>();
  const add = (target: string, operation: string) =>
    permissions.add(
      `${modelRoutePolicy(target).permissionCollection}.${operation}`,
    );
  for (const edge of ObjectRegistry.getRelationships(identity)) {
    if (!Object.hasOwn(links, edge.fieldName)) continue;
    const target = await resolveRelationshipTargetName(edge);
    for (const type of new Set([
      target,
      links[edge.fieldName].createType ?? target,
    ])) {
      add(type, 'create');
      add(type, 'update');
    }
    if (ObjectRegistry.getTableStrategy(target) === 'sti') {
      for (const subtype of ObjectRegistry.getDescendants(target)) {
        add(subtype, 'update');
      }
    }
  }
  return [...permissions];
}

/**
 * Whether the caller of an MCP create or update may read the row it wrote:
 * `<collection>.read` of the tool's model and of the row's own type. Without
 * it the tool answers a `writeReceipt`, never the stored row.
 *
 * @param input.permissions - The caller's grants; `undefined` is the trusted
 *   operator of the process
 */
export function toolMayReadRow(input: {
  model: string | undefined;
  row: object;
  permissions: Iterable<string> | undefined;
}): boolean {
  if (!input.permissions) return true;
  const principal = toolPrincipal(input.permissions);
  const models = new Set([input.model, modelOfInstance(input.row)]);
  return [...models].every((model) => !model || mayRead(model, principal));
}
