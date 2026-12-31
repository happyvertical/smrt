// What the owner's AI may read of imported documents. The tools themselves are
// `@happyvertical/smrt-ingestion`'s local intake, shared with the App Shell;
// this file keeps this host's record of which documents the owner let online
// AI read.

import {
  createDocumentTools as createLocalDocumentTools,
  type IntakePrincipal,
  type LocalIntake,
  type SharedDocumentStore,
} from '@happyvertical/smrt-ingestion/local-intake';
import type { DatabaseInterface } from '@happyvertical/sql';

export * from '@happyvertical/smrt-ingestion/local-intake';

const TABLE = '_smrt_cookbook_shared_documents';

/** The owner's per-document choice, in this host's own table. */
export function createSharedDocumentStore(
  database: () => Promise<DatabaseInterface>,
): SharedDocumentStore {
  let prepared: Promise<unknown> | undefined;
  const table = async () => {
    const db = await database();
    prepared ??= db
      .query(
        `CREATE TABLE IF NOT EXISTS ${TABLE} (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, item_id TEXT NOT NULL, PRIMARY KEY (tenant_id, user_id, item_id))`,
      )
      .catch((error) => {
        prepared = undefined;
        throw error;
      });
    await prepared;
    return db;
  };
  return {
    async ids({ tenantId, userId }: IntakePrincipal) {
      return new Set(
        (
          await (
            await table()
          ).query(
            `SELECT item_id FROM ${TABLE} WHERE tenant_id = ? AND user_id = ?`,
            tenantId,
            userId,
          )
        ).rows.map((row) => String(row.item_id)),
      );
    },
    async set(principal, itemId, on) {
      const db = await table();
      const key = [principal.tenantId, principal.userId, itemId];
      if (on)
        await db.query(
          `INSERT INTO ${TABLE} (tenant_id, user_id, item_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
          ...key,
        );
      else
        await db.query(
          `DELETE FROM ${TABLE} WHERE tenant_id = ? AND user_id = ? AND item_id = ?`,
          ...key,
        );
    },
  };
}

/** This host's document tools: the shared ones over this host's table. */
export function createDocumentTools(options: {
  database: () => Promise<DatabaseInterface>;
  owner: LocalIntake['owner'];
  /** Refuses anyone but the live owner. */
  session: LocalIntake['session'];
}) {
  return createLocalDocumentTools({
    shared: createSharedDocumentStore(options.database),
    owner: options.owner,
    session: options.session,
  });
}
