import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';

export async function createSessionTestDatabase(): Promise<{
  db: DatabaseInterface;
  cleanup: () => Promise<void>;
}> {
  if (process.env.TEST_DB_ADAPTER !== 'postgres') {
    const db = await getTestDatabase(
      process.env.SMRT_TEST_PGLITE ? { type: 'pglite' } : {},
    );
    return {
      db,
      cleanup: async () => {
        await db.close?.();
      },
    };
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl)
    throw new Error('Explicit isolated DATABASE_URL is required');
  const admin = await getDatabase({
    type: 'postgres',
    url: databaseUrl,
    dbid: randomUUID(),
  });
  const schema = `session_membership_${randomUUID().replaceAll('-', '')}`;
  let db: DatabaseInterface | undefined;
  const cleanup = async () => {
    try {
      await db?.close?.();
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await admin.close?.();
    }
  };
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const url = new URL(databaseUrl);
    url.searchParams.set('options', `-c search_path=${schema},public`);
    db = await getDatabase({
      type: 'postgres',
      url: url.toString(),
      dbid: randomUUID(),
    });
    await getTestDatabase({ db });
    return { db, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
