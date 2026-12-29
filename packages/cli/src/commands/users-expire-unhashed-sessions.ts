import type { DatabaseInterface } from '@happyvertical/sql';
import type { CLICommand } from '../cli-generator.js';
import {
  closeDatabaseConnection,
  formatDatabaseDisplayUrl,
  redactDatabaseUrlsInText,
} from './db-command-utils.js';

/**
 * `smrt users:expire-unhashed-sessions`.
 *
 * Marks the sessions that `@happyvertical/smrt-users` created before it stored
 * bearer tokens as hashes as expired. They are refused either way; this makes
 * the stored rows say so. Runs once per database.
 */
export const usersExpireUnhashedSessionsCommand: CLICommand = {
  name: 'users:expire-unhashed-sessions',
  description:
    'End sessions created before session tokens were hashed (smrt-users). Runs once; run after db:migrate, before serving.',
  args: [],
  options: {},
  handler: async () => {
    let db: DatabaseInterface | undefined;
    try {
      const { getPackageConfig } = await import('@happyvertical/smrt-config');
      const { DEFAULT_CLI_CONFIG } = await import('../config.js');
      const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);
      if (!config.database?.url || config.database.url === ':memory:') {
        throw new Error(
          'Database configuration required for users:expire-unhashed-sessions. Configure database.url in smrt.config.ts (or DATABASE_URL).',
        );
      }
      const dbType = config.database.type || 'sqlite';
      const { getDatabase } = await import('@happyvertical/sql');
      const { expireUnhashedSessions } = await import(
        '@happyvertical/smrt-users'
      );
      db = await getDatabase({ type: dbType, url: config.database.url });
      console.log(
        `\n✓ Connected to ${formatDatabaseDisplayUrl(dbType, config.database.url)}`,
      );
      const result = await expireUnhashedSessions(db);
      console.log(
        result.ran
          ? `✓ Ended ${result.sessions} session(s) and ${result.approvals} waiting terminal approval(s). Everyone signs in again.\n`
          : 'Already done for this database; nothing to do.\n',
      );
    } catch (error) {
      console.error(
        `\n❌ Ending old sessions failed: ${redactDatabaseUrlsInText(
          error instanceof Error ? error.message : String(error),
        )}\n`,
      );
      process.exitCode = 1;
    } finally {
      await closeDatabaseConnection(db);
    }
  },
};
