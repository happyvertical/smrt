import type { DatabaseInterface } from '@happyvertical/sql';
import type { CLICommand } from '../cli-generator.js';
import { closeDatabaseConnection } from './db-command-utils.js';

const FAILURE =
  'Installation-owner grant failed. Check the database configuration and that db:migrate has run.';

/**
 * Deliberate operator command, never generated from a decorated model:
 * access to the configured database is its authority.
 */
export const usersGrantInstallationOwnerCommand: CLICommand = {
  name: 'users:grant-installation-owner',
  description:
    'Make an existing member of the main tenant an owner of this installation.',
  args: [],
  options: {
    'user-id': { type: 'string', description: 'Id of the User to grant.' },
    'main-tenant-id': {
      type: 'string',
      description:
        'Main tenant id. Default: packages.users.installation.mainTenantId.',
    },
  },
  handler: async (args, options) => {
    let db: DatabaseInterface | undefined;
    let expected: (error: unknown) => boolean = () => false;
    try {
      const allowed = usersGrantInstallationOwnerCommand.options ?? {};
      const unknown = Object.keys(options).filter((key) => !(key in allowed));
      if (args.length > 0 || unknown.length > 0) {
        console.error(
          'Usage: smrt users:grant-installation-owner --user-id <id> [--main-tenant-id <id>]',
        );
        process.exitCode = 1;
        return;
      }
      const { getPackageConfig } = await import('@happyvertical/smrt-config');
      const { DEFAULT_CLI_CONFIG } = await import('../config.js');
      const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);
      if (!config.database?.url) throw new Error(FAILURE);
      const { getDatabase } = await import('@happyvertical/sql');
      const { grantInstallationOwner, InstallationOwnerGrantError } =
        await import('@happyvertical/smrt-users/operator');
      expected = (error) => error instanceof InstallationOwnerGrantError;
      db = await getDatabase({
        type: config.database.type || 'sqlite',
        url: config.database.url,
      });
      const result = await grantInstallationOwner(db, {
        userId: String(options['user-id'] ?? ''),
        mainTenantId: options['main-tenant-id'] as string | undefined,
      });
      console.log(`Installation owner ${result.status}.`);
    } catch (error) {
      // Driver errors can carry connection secrets; only our own text prints.
      console.error(expected(error) ? (error as Error).message : FAILURE);
      process.exitCode = 1;
    } finally {
      await closeDatabaseConnection(db);
    }
  },
};
