/**
 * A create that acts for a request.
 *
 * In process, saving a new object under a natural key a stored row already has
 * updates that row (`SmrtObject` adopts it). A request-facing create may do
 * that only for a caller who may also update that row, and otherwise answers
 * {@link CreateConflictError}. The decision is made on the row the write
 * matched, so a concurrent create cannot get past it.
 */

import type { SmrtCollection } from './collection';
import { isUniqueViolationError } from './db-errors';
import { TenantIsolationError, ValidationError } from './errors';
import type { SmrtObject } from './object';
import { ObjectRegistry } from './registry';
import type { ExposureSurface } from './registry/collection-exposure';
import { surfaceOpensOperation } from './registry/subclass-exposure';

/** The stored row a create matched by its natural key. */
export interface MatchedRow {
  id: string;
  /** Registry key of the row's own model; `undefined` when it is unknown. */
  model: string | undefined;
}

/** Whether the caller of a create may replace the row it matched. */
export type MayReplaceRow = (row: MatchedRow) => boolean | Promise<boolean>;

/**
 * The record a create names already exists and the caller may not replace it.
 * One answer whatever that row's owner, type or values are: it carries nothing
 * of the row and no id.
 */
export class CreateConflictError extends ValidationError {
  readonly status = 409;
  readonly publicMessage = 'A record with these values already exists.';

  constructor() {
    super('A record with these values already exists.', 'CREATE_CONFLICT');
    this.name = 'CreateConflictError';
  }
}

/**
 * A save matched a stored row its caller has not decided on yet. Internal to
 * `SmrtObject.save()`, which asks and writes again; it never leaves a save.
 * @internal
 */
export class UndecidedReplacement extends ValidationError {
  constructor(readonly row: MatchedRow) {
    super('The matched row is undecided', 'CREATE_REPLACEMENT_UNDECIDED');
  }
}

/**
 * Create a row for a request.
 *
 * @param mayReplaceRow - Asked when the new row's natural key matches a stored
 *   row. `undefined` is a trusted operator, whose create is an in-process one
 * @throws {CreateConflictError} when the row exists and may not be replaced,
 *   or another unique constraint refuses the insert
 */
export async function createForRequest<T extends SmrtObject>(
  collection: SmrtCollection<T>,
  data: Record<string, unknown>,
  mayReplaceRow: MayReplaceRow | undefined,
): Promise<T> {
  type Input = Parameters<typeof collection.create>[0];
  if (!mayReplaceRow) return collection.create(data as Input);
  try {
    return await collection.create({
      ...data,
      _mayReplaceRow: mayReplaceRow,
    } as Input);
  } catch (error) {
    if (
      isUniqueViolationError(error) ||
      (error instanceof TenantIsolationError &&
        error.details?.reason === 'natural_key_owned_elsewhere')
    ) {
      throw new CreateConflictError();
    }
    throw error;
  }
}

/**
 * Whether a transport lets a caller update a matched row: `update` is open on
 * the surface and allowed to the caller, for the model the request named and
 * for the row's own model, as an update of that row through the same model
 * requires. A row whose own model is unknown is never replaced.
 *
 * @param route - Registry key of the model the request named
 * @param decide - The transport's decision on `update` of one model
 */
export async function mayUpdateMatchedRow(
  route: string,
  row: MatchedRow,
  surface: ExposureSurface,
  decide: (model: string) => boolean | Promise<boolean>,
): Promise<boolean> {
  if (!row.model) return false;
  const info = ObjectRegistry.getClass(route);
  const own = info?.qualifiedName || info?.name || route;
  for (const model of new Set([own, row.model])) {
    const open = surfaceOpensOperation(
      surface,
      ObjectRegistry.getConfig(model)[surface],
      'update',
    );
    if (!open || !(await decide(model))) return false;
  }
  return true;
}
