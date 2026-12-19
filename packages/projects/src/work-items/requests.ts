import {
  digestRunOnceContent,
  isDatabaseTransactionActive,
  isEmbeddedDatabase,
  SmrtCollection,
  usesPostgresDialect,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import {
  assertTenantReadAllowed,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  type DatabaseInterface,
  isTransactionHandle,
} from '@happyvertical/sql';
import { WorkItemRequest } from '../models/WorkItemRequest.js';

export interface WorkItemCaller {
  readonly tenantId: string;
  readonly callerId: string;
}

export class WorkItemRequestConflict extends Error {
  constructor() {
    super('The request key was already used for different input.');
    this.name = 'WorkItemRequestConflict';
  }
}

export class WorkItemAccessDenied extends Error {
  constructor() {
    super('The caller is not authorized for this work item operation.');
    this.name = 'WorkItemAccessDenied';
  }
}

class WorkItemRequestCollection extends SmrtCollection<WorkItemRequest> {
  static readonly _itemClass = WorkItemRequest;
}

export function boundedString(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.length <= max &&
    !!value.trim() &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

export function uuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(value)
  );
}

export function inWorkItemTenant<T>(
  caller: WorkItemCaller,
  work: () => Promise<T>,
): Promise<T> {
  if (!uuid(caller?.tenantId) || !boundedString(caller.callerId, 256)) {
    throw new WorkItemAccessDenied();
  }
  assertTenantReadAllowed(caller.tenantId, 'Work Item');
  return withTenant({ tenantId: caller.tenantId }, work);
}

export async function lockWorkItemIdentity(
  db: DatabaseInterface,
  namespace: 'request' | 'source',
  key: string,
) {
  // Embedded writers are serialized by withEmbeddedWriteTransaction below.
  if (db.engine === 'postgres' || usesPostgresDialect(db)) {
    await db.query(
      'SELECT pg_advisory_xact_lock(hashtext(?), hashtext(?))',
      `smrt-projects:work-item:${namespace}`,
      key,
    );
  }
}

export function applyWorkItemRequest<T>(
  db: DatabaseInterface,
  caller: WorkItemCaller,
  operation:
    | 'create'
    | 'sync-source'
    | 'claim'
    | 'update'
    | 'comment'
    | 'assign'
    | 'close'
    | 'reopen',
  requestKey: string,
  content: unknown,
  work: (tx: DatabaseInterface) => Promise<T>,
  replay: (tx: DatabaseInterface, result: T) => Promise<T>,
): Promise<T> {
  if (!boundedString(requestKey, 256))
    throw new TypeError('Invalid work item request key.');
  const requestScope = digestRunOnceContent([
    caller.tenantId,
    caller.callerId,
    operation,
    requestKey,
  ]);
  const digest = digestRunOnceContent(content);
  const apply = async (tx: DatabaseInterface): Promise<T> => {
    await lockWorkItemIdentity(tx, 'request', requestScope);
    const requests = await WorkItemRequestCollection.create({ db: tx });
    const where = { tenantId: caller.tenantId, requestScope };
    const receipt = await requests.get(where, { cache: false });
    if (receipt) {
      if (receipt.digest !== digest) throw new WorkItemRequestConflict();
      return replay(tx, JSON.parse(receipt.result) as T);
    }
    const result = await work(tx);
    await requests.create({
      ...where,
      digest,
      result: JSON.stringify(result),
      _insertOnly: true,
    });
    return result;
  };
  return inWorkItemTenant(caller, () =>
    isDatabaseTransactionActive(db) || isTransactionHandle(db)
      ? apply(db)
      : withEmbeddedWriteTransaction(db, isEmbeddedDatabase(db), apply),
  );
}
