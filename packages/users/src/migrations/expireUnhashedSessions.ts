import { usesPostgresDialect } from '@happyvertical/smrt-core';
import { runBackfillOnceInTransaction } from '@happyvertical/smrt-core/migrations';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { SessionStatus } from '../types/index.js';

export const EXPIRE_UNHASHED_SESSIONS_NAME =
  '@happyvertical/smrt-users:expire-unhashed-sessions:v1';

export interface ExpireUnhashedSessionsResult {
  /** False when an earlier run already did the work. */
  ran: boolean;
  /** Sessions ended by this run. */
  sessions: number;
  /** Terminal approvals withdrawn because their device had not signed in yet. */
  approvals: number;
}

/**
 * Row-level security would hide sessions from the update, which would then
 * report success and never run again.
 */
async function assertSeesEveryRow(db: DatabaseInterface): Promise<void> {
  if (!usesPostgresDialect(db)) return;
  for (const table of ['sessions', 'users_cli_auth_requests']) {
    const { rows } = await db.query(
      'SELECT row_security_active(?::text) AS active',
      table,
    );
    if (rows[0]?.active) {
      throw new Error(
        `${table}: row-level security applies to this database role and could hide old sessions. Run this once with a role that has BYPASSRLS, or as the table owner without FORCE ROW LEVEL SECURITY.`,
      );
    }
  }
}

/**
 * End every session created before the bearer was stored as a hash, once.
 *
 * Those rows have no `token_hash`, so they are refused whether or not this has
 * run. It makes the stored state say so: session lists, audits and the
 * retention sweep see them as expired, non-expiring sessions included.
 *
 * Run after schema migration, before serving. The marker makes it run once,
 * because later a row without a hash is a terminal approval waiting for its
 * device; an approval still waiting when this runs must be repeated. The local
 * application runtime and the app shell call it themselves; other deployments
 * run `smrt users:expire-unhashed-sessions`.
 */
export async function expireUnhashedSessions(
  db: DatabaseInterface,
): Promise<ExpireUnhashedSessionsResult> {
  return withSystemContext(async () => {
    const outcome = await runBackfillOnceInTransaction(
      db,
      EXPIRE_UNHASHED_SESSIONS_NAME,
      async (tx) => {
        await assertSeesEveryRow(tx);
        const now = new Date().toISOString();
        const sessions = await tx.query(
          `UPDATE sessions
              SET status = ?, expires_at = ?, updated_at = ?
            WHERE token_hash IS NULL AND status = ?
            RETURNING id`,
          SessionStatus.EXPIRED,
          now,
          now,
          SessionStatus.ACTIVE,
        );
        const approvals = await tx.query(
          `UPDATE users_cli_auth_requests
              SET status = 'expired', session_id = NULL, updated_at = ?
            WHERE status = 'approved' AND session_id IS NOT NULL
            RETURNING id`,
          now,
        );
        return {
          sessions: sessions.rows?.length ?? 0,
          approvals: approvals.rows?.length ?? 0,
        };
      },
      {
        description: 'End sessions created before bearer tokens were hashed',
        packageName: '@happyvertical/smrt-users',
      },
    );
    return {
      ran: outcome.ran,
      sessions: outcome.result?.sessions ?? 0,
      approvals: outcome.result?.approvals ?? 0,
    };
  });
}
