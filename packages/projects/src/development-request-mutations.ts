import {
  assertTenantReadAllowed,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  type DatabaseInterface,
  isTransactionHandle,
} from '@happyvertical/sql';
import type { DevelopmentRequest } from './models/DevelopmentRequest.js';

export const DEVELOPMENT_REQUEST_WORK_LINK_TYPE =
  '@happyvertical/smrt-projects:DevelopmentRequest';

export function isDevelopmentRequestId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
  );
}

export class ParticipantDevelopmentRequestStateError extends Error {
  constructor(message = 'This development request is no longer editable.') {
    super(message);
    this.name = 'ParticipantDevelopmentRequestStateError';
  }
}

/** Reuse a caller-owned transaction, including engines without savepoints. */
export function withDevelopmentRequestTransaction<T>(
  db: DatabaseInterface,
  tenantId: string,
  operation: (tx: DatabaseInterface) => Promise<T>,
): Promise<T> {
  assertTenantReadAllowed(tenantId, 'Development Request');
  return withTenant({ tenantId }, () => {
    if (isTransactionHandle(db)) return operation(db);
    if (!db.transaction)
      throw new Error('Development request mutations require transactions.');
    return db.transaction(operation);
  });
}

/** SQLite uses an exclusive writer transaction. PostgreSQL locks by row. */
export async function lockDevelopmentRequests(
  tx: DatabaseInterface,
  tenantId: string,
  ids: string[],
): Promise<void> {
  if (tx.engine !== 'postgres' && tx.engine !== 'pglite') return;
  await tx.query(
    `SELECT id FROM development_requests
     WHERE tenant_id = ? AND id IN (${ids.map(() => '?').join(', ')})
     ORDER BY id FOR UPDATE`,
    tenantId,
    ...ids,
  );
}

export async function listParticipantSplitOrigins(
  tx: DatabaseInterface,
  parent: Pick<
    DevelopmentRequest,
    'id' | 'tenantId' | 'projectId' | 'requesterId' | 'participantId'
  >,
): Promise<
  Array<{
    id: string;
    origin: string;
    type: string;
    description: string | null;
  }>
> {
  if (!parent.id) return [];
  const { rows } = await tx.query(
    `SELECT id, origin, type, description FROM development_requests
     WHERE tenant_id = ? AND project_id = ? AND requester_id = ? AND participant_id = ?
       AND integration_id IS NULL AND substr(origin, 1, 6) = 'split:' AND lower(origin) = ?
     ORDER BY created_at, id`,
    parent.tenantId,
    parent.projectId,
    parent.requesterId,
    parent.participantId,
    `split:${parent.id.toLowerCase()}`,
  );
  return rows.map(({ id, origin, type, description }) => ({
    id,
    origin,
    type,
    description,
  }));
}
