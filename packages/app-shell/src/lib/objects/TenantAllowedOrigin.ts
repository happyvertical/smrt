import { createHash } from 'node:crypto';
import {
  field,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { EngineError } from '../../engine/index.ts';
import { getShellDb } from '../server/host.ts';
import { assertOwner } from '../server/owner.ts';
import { wrapTransactionDb } from '../server/shell-tenancy.ts';

export const MAX_ALLOWED_ORIGINS = 50;
const MAX_ORIGIN_LENGTH = 256;
/** Exact `scheme://host[:port]` with no slash, path, query, hash, or `@`. */
const BARE_ORIGIN = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#@\s]+$/;

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]';
}

/**
 * Validate and normalize one exact cross-site origin (`scheme://host[:port]`).
 * Allows `https://` origins and loopback `http://localhost` (`127.0.0.1`, `[::1]`)
 * for local development; rejects `*`, wildcards, `null`, credentials, paths,
 * queries, fragments, and non-loopback `http://`.
 */
export function normalizeAllowedOrigin(raw: unknown): string {
  if (typeof raw !== 'string')
    throw new EngineError('each allowed origin must be a string', 'invalid');
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_ORIGIN_LENGTH ||
    trimmed === '*' ||
    trimmed.toLowerCase() === 'null' ||
    trimmed.includes('*') ||
    !BARE_ORIGIN.test(trimmed)
  )
    throw new EngineError(
      `invalid origin '${trimmed.slice(0, 80)}': use an exact origin such as https://example.com (no wildcards, paths, or trailing slash)`,
      'invalid',
    );
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new EngineError(
      `invalid origin '${trimmed.slice(0, 80)}'`,
      'invalid',
    );
  }
  if (
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname !== '/' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    parsed.origin === 'null' ||
    !parsed.hostname ||
    parsed.hostname.includes('*')
  )
    throw new EngineError(
      `invalid origin '${trimmed.slice(0, 80)}'`,
      'invalid',
    );
  if (
    parsed.protocol !== 'https:' &&
    !(parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname))
  )
    throw new EngineError(
      `origin '${parsed.origin}' must use https:// (http:// is allowed only for localhost)`,
      'invalid',
    );
  return parsed.origin;
}

/** Deterministic UUID v5-layout id for one (tenant, origin) row. */
export function allowedOriginId(tenantId: string, origin: string): string {
  const h = createHash('sha256')
    .update(`smrt-allowed-origin\0${tenantId}\0${origin}`)
    .digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/**
 * Exact cross-site origins a tenant owner allows for session-less guest calls
 * on record routes (#5197 G3). Empty by default (same-origin only). Never
 * consulted when a session cookie is present or on builder / owner routes.
 */
@smrt({
  tableName: 'tenant_allowed_origins',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['id'],
  tenantScoped: { mode: 'optional' },
})
export class TenantAllowedOrigin extends SmrtObject {
  declare tenantId?: string | null;

  @field({ type: 'text', required: true, requiredFor: 'identity' })
  origin: string = '';

  @field({ type: 'text' })
  addedBy: string = '';

  /** Owner only: normalized allow-listed origins for the owner's tenant. */
  static async list(): Promise<string[]> {
    const owner = await assertOwner();
    const rows = await (
      await TenantAllowedOriginCollection.create({ db: await getShellDb() })
    ).list({ limit: 1000 });
    return rows
      .filter((r) => r.tenantId === owner.tenantId)
      .map((r) => r.origin)
      .sort();
  }

  /** Owner only: atomically replace the tenant's allow-listed origins. */
  static async replaceAll(rawOrigins: unknown): Promise<string[]> {
    const owner = await assertOwner();
    if (!Array.isArray(rawOrigins))
      throw new EngineError('allowedOrigins must be an array', 'invalid');
    if (rawOrigins.length > MAX_ALLOWED_ORIGINS)
      throw new EngineError(
        `at most ${MAX_ALLOWED_ORIGINS} allowed origins may be configured`,
        'invalid',
      );
    const normalized = [
      ...new Set(rawOrigins.map((entry) => normalizeAllowedOrigin(entry))),
    ].sort();
    const db = await getShellDb();
    const apply = async (txDb: DatabaseInterface) => {
      const col = await TenantAllowedOriginCollection.create({ db: txDb });
      const existing = (await col.list({ limit: 1000 })).filter(
        (r) => r.tenantId === owner.tenantId,
      );
      const keep = new Set(normalized);
      for (const row of existing) if (!keep.has(row.origin)) await row.delete();
      const have = new Set(existing.map((r) => r.origin));
      for (const origin of normalized) {
        if (have.has(origin)) continue;
        const created = await col.create({
          id: allowedOriginId(owner.tenantId, origin),
          tenantId: owner.tenantId,
          origin,
          addedBy: owner.id,
        });
        await created.save();
      }
    };
    if (typeof db.transaction === 'function')
      await db.transaction((tx) =>
        apply(wrapTransactionDb(db, tx as unknown as DatabaseInterface)),
      );
    else await apply(db);
    return normalized;
  }
}

export class TenantAllowedOriginCollection extends SmrtCollection<TenantAllowedOrigin> {
  static readonly _itemClass = TenantAllowedOrigin;
}
