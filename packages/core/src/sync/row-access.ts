/**
 * Which stored rows a `sync/apply` item may reach, and what it may be told
 * about them. The runtime REST handler and the generated route share this
 * rule and supply their own decisions on one model.
 */

import { isFamilyRowServed } from '../create-target';
import { isApiActionEnabledForObject } from '../generators/preflight-route';
import { ObjectRegistry } from '../registry';
import { modelOfInstance } from '../request-input';
import {
  type SyncApplyOp,
  SyncApplyRejection,
  type SyncApplyRejectionReason,
  type SyncApplyRowLike,
} from './apply';

/** A host's decisions on one model, for the caller of a sync item. */
export interface SyncRowAccess {
  /** Registry key of the model the item's segment names. */
  model: string;
  /** The models the host serves; absent, every registered one. */
  served?: ReadonlySet<string>;
  /** Whether the caller may read rows of `model`. */
  mayRead(model: string): boolean | Promise<boolean>;
  /** The decision on a write to a row of `model`, a subtype of the segment's. */
  authorize(
    model: string,
    op: SyncApplyOp,
  ): 'ok' | SyncApplyRejectionReason | Promise<'ok' | SyncApplyRejectionReason>;
}

/**
 * The row's own model when it is another than the segment's. `null` when it
 * cannot be resolved: such a row is refused, never decided under the
 * segment's policy.
 */
function otherModelOf(
  row: SyncApplyRowLike,
  route: string,
): string | undefined | null {
  const model = modelOfInstance(row);
  if (!model) return null;
  const info = ObjectRegistry.getClass(route);
  const own = info ? info.qualifiedName || info.name : route;
  return model === own || model === route ? undefined : model;
}

/** Whether a row of `model` is served through the segment to this reader. */
async function mayReadThrough(
  model: string,
  access: SyncRowAccess,
): Promise<boolean> {
  return (
    isFamilyRowServed(access.model, model, 'api', 'get', access.served) &&
    (await access.mayRead(model))
  );
}

/**
 * `SyncApplyTarget.mayRead`: a caller reads a row with the read permission of
 * the segment's model and of the row's own.
 */
export async function maySyncReadRow(
  row: SyncApplyRowLike,
  access: SyncRowAccess,
): Promise<boolean> {
  if (!(await access.mayRead(access.model))) return false;
  const model = otherModelOf(row, access.model);
  if (model === null) return false;
  return model === undefined || mayReadThrough(model, access);
}

/**
 * `SyncApplyTarget.admitRow`: a row of another type is reached only when the
 * segment serves that type, the type opens the operation, and the caller is
 * allowed it on that type too.
 *
 * @throws {SyncApplyRejection} with the reason to answer
 */
export async function admitSyncRow(
  row: SyncApplyRowLike,
  op: SyncApplyOp,
  access: SyncRowAccess,
): Promise<void> {
  const model = otherModelOf(row, access.model);
  if (model === undefined) return;
  if (op === 'create') {
    // A create's id names an existing row: a replay or a conflict is answered
    // only to a caller who may read that row, else it is a hidden row.
    if (model && (await mayReadThrough(model, access))) return;
    throw new SyncApplyRejection('id_conflict');
  }
  if (model === null) throw new SyncApplyRejection('forbidden');
  // A row the segment does not read is not found; a row it reads but whose
  // own model refuses the operation is refused.
  if (!isFamilyRowServed(access.model, model, 'api', 'get', access.served)) {
    throw new SyncApplyRejection('not_found');
  }
  if (!isApiActionEnabledForObject(model, op)) {
    throw new SyncApplyRejection('op_not_allowed');
  }
  const decision = await access.authorize(model, op);
  if (decision !== 'ok') throw new SyncApplyRejection(decision);
}
