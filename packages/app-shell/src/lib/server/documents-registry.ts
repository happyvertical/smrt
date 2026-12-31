// What document intake (`documents.ts`, #6711) registers before the runtime
// starts: the models it stores documents in, and the one preference kind that
// holds the owner's choice of which documents an AI may read. `registry.ts`
// imports this, so a start, a migration and a test all see the same models.
import '@happyvertical/smrt-assets';
import '@happyvertical/smrt-ingestion/models';
import '@happyvertical/smrt-tags';
import { registerPreferenceKind } from '@happyvertical/smrt-preferences';
import { registerPermissionDefinitions } from '@happyvertical/smrt-users';

export const SHARED_KIND = 'documents-online-ai';
/**
 * What the preference store asks for to write that record. The owner role is
 * seeded with it like every registered permission. The shell has no generic
 * preference route or tool, so the one writer is `documents.ts`, after the
 * share route has checked for the owner's own browser session.
 */
export const SHARED_PERMISSION = 'documents.share';
/** More than one owner allows by hand; a bound, so the record stays small. */
export const MAX_SHARED_DOCUMENTS = 5_000;
export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

registerPreferenceKind(
  {
    kind: SHARED_KIND,
    formatVersion: 1,
    permissions: { tenant: SHARED_PERMISSION, user: SHARED_PERMISSION },
    validate(payload) {
      const value = payload as { ids?: unknown } | null;
      if (value === null || value === undefined)
        return { ok: true, canonical: null, issues: [] };
      const ids = value.ids;
      const ok =
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.keys(value).every((key) => key === 'ids') &&
        Array.isArray(ids) &&
        ids.length <= MAX_SHARED_DOCUMENTS &&
        ids.every((id) => typeof id === 'string' && UUID.test(id));
      return {
        ok,
        canonical: ok
          ? ids.length
            ? { ids: [...new Set(ids as string[])].sort() }
            : null
          : null,
        issues: ok
          ? []
          : [
              {
                path: 'ids',
                code: 'invalid_setting',
                message: 'That is not a list of documents.',
              },
            ],
      };
    },
  },
  { replace: true },
);
registerPermissionDefinitions([
  {
    slug: SHARED_PERMISSION,
    category: 'documents',
    name: 'Let AI read a document',
    description: 'Choose which of your documents an AI may read',
  },
]);
