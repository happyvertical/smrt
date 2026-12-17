import { quote as q } from '../data-migrations.ts';
import { snake } from '../definition.ts';
import type { DocumentScope } from '../document-issuance.ts';
import { ISSUED_DOCUMENT_STATUS } from '../transaction-document.ts';
import type { DocumentDatabase } from './document-issuance.ts';

/**
 * Caller holds the app's issuance lock. Project only an actual reservation
 * for this tenant, model and generated table. Scope a live issue to its
 * record; on boot also reconcile Draft rows issued by the previous runtime.
 * Legacy number adoptions and any other pre-existing status stay untouched.
 */
export async function projectIssuedStatus(
  db: DocumentDatabase,
  scope: DocumentScope,
  { model, table, field }: { model: string; table: string; field: string },
  tenantId: string | null,
  recordId?: string,
) {
  const status = q(snake(field));
  await db.query(
    `UPDATE ${q(table)} AS document SET ${status} = ?
     WHERE LOWER(TRIM(document.${status})) = 'draft'
       ${tenantId === null ? '' : 'AND document.tenant_id = ?'}
       ${recordId === undefined ? '' : 'AND document.id = ?'}
       AND EXISTS (
         SELECT 1 FROM _app_document_reservations AS reservation
         WHERE reservation.tenant_id = ? AND reservation.app_id = ?
           AND reservation.model_name = ? AND reservation.model_stamp = ?
           AND reservation.record_id = CAST(document.id AS TEXT)
       )`,
    [
      ISSUED_DOCUMENT_STATUS,
      ...(tenantId === null ? [] : [tenantId]),
      ...(recordId === undefined ? [] : [recordId]),
      scope.tenantId,
      scope.appId,
      model,
      table,
    ],
  );
}
