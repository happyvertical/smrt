/**
 * A create that acts for a request.
 *
 * In process, saving a new object under a natural key a stored row already has
 * updates that row (`SmrtObject` adopts it). A request-facing create may do
 * that only for a caller who may also update that row, and otherwise answers
 * {@link CreateConflictError}. The decision is made on the row the write
 * matched, so a concurrent create cannot get past it.
 *
 * A create or an update that writes a linked record (`writeThrough`) asks the
 * same decision about that record: whether the caller may create it, or update
 * the stored one it matches or already links, as a request on its own model.
 */

import type { SmrtCollection } from './collection';
import { isUniqueViolationError } from './db-errors';
import { TenantIsolationError, ValidationError } from './errors';
import type { SmrtObject } from './object';
import { ObjectRegistry } from './registry';
import type { ExposureSurface } from './registry/collection-exposure';
import { surfaceOpensOperation } from './registry/subclass-exposure';
import {
  isRuntimeModelEnabled,
  type RuntimeExposureContext,
} from './runtime-exposure';

/**
 * A row a request writes besides the one it names: the stored row a create
 * matched by its natural key, or a linked record.
 */
export interface MatchedRow {
  /** `undefined` for a linked record the write would create. */
  id: string | undefined;
  /** Registry key of the row's own model; `undefined` when it is unknown. */
  model: string | undefined;
  /** For a linked record, registry key of the model the link names. */
  linked?: string;
}

/** Whether the caller of a write may replace, or create, this row. */
export type MayReplaceRow = (row: MatchedRow) => boolean | Promise<boolean>;

/**
 * The record a create names already exists and the caller may not replace it.
 * One answer whatever that row's owner, type or values are: it carries nothing
 * of the row and no id.
 */
export class CreateConflictError extends ValidationError {
  readonly status = 409;
  readonly publicMessage: string;

  constructor(message = 'A record with these values already exists.') {
    super(message, 'CREATE_CONFLICT');
    this.name = 'CreateConflictError';
    this.publicMessage = message;
  }
}

/**
 * A save matched a stored row its caller has not decided on yet. Internal to
 * `SmrtObject.save()`, which asks and writes again; it never leaves a save.
 * @internal
 */
export class UndecidedReplacement extends ValidationError {
  constructor(
    readonly row: MatchedRow,
    /** What the caller is answered when the row is not allowed. */
    readonly refusal: () => Error = () => new CreateConflictError(),
  ) {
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
 * Save a loaded object for a request. The linked records the save writes are
 * decided by `mayReplaceRow`, as they are for {@link createForRequest}.
 *
 * @param item - The loaded object `write` changes and saves
 * @param mayReplaceRow - Asked for each linked record. `undefined` is a
 *   trusted operator, whose write is an in-process one
 * @param write - Assigns the input and saves; repeated after a decision
 * @throws {CreateConflictError} when a stored linked record may not be updated
 * @throws {RequestPrincipalRefusal} 403 when a new one may not be created
 */
export function writeForRequest<T>(
  item: SmrtObject,
  mayReplaceRow: MayReplaceRow | undefined,
  write: () => Promise<T>,
): Promise<T> {
  return mayReplaceRow
    ? item.withReplaceDecision(mayReplaceRow, write)
    : write();
}

/**
 * Whether a transport lets a caller write a matched row: `update` is open on
 * the surface and allowed to the caller, for the model the request named and
 * for the row's own model, as an update of that row through the same model
 * requires. A linked record is decided for the linked model instead, and one
 * that would be new by `create`. A row whose own model is unknown is never
 * written.
 *
 * @param route - Registry key of the model the request named
 * @param decide - The transport's decision on the operation on one model
 * @param exposure - The caller's context for the runtime exposure gate, for a
 *   transport whose `decide` does not ask it
 */
export async function mayUpdateMatchedRow(
  route: string,
  row: MatchedRow,
  surface: ExposureSurface,
  decide: (
    model: string,
    operation: 'create' | 'update',
  ) => boolean | Promise<boolean>,
  exposure?: RuntimeExposureContext,
): Promise<boolean> {
  if (!row.model) return false;
  const operation = row.id === undefined ? 'create' : 'update';
  const through = row.linked ?? route;
  const info = ObjectRegistry.getClass(through);
  const own = info?.qualifiedName || info?.name || through;
  for (const model of new Set([own, row.model])) {
    const open = surfaceOpensOperation(
      surface,
      ObjectRegistry.getConfig(model)[surface],
      operation,
    );
    if (!open || !(await decide(model, operation))) return false;
    if (
      exposure &&
      !isRuntimeModelEnabled(
        ObjectRegistry.getExposureModel(model) ?? model,
        exposure,
      )
    ) {
      return false;
    }
  }
  return true;
}
