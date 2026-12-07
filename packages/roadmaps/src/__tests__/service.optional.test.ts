import {
  createIsolatedTestDbFromManifest,
  type IsolatedTestDbResult,
  isPostgresAvailable,
} from '@happyvertical/smrt-vitest';
import { describe } from 'vitest';
import { serviceSuite } from './service-suite.js';

if (isPostgresAvailable()) {
  let isolated: IsolatedTestDbResult;
  serviceSuite(
    'roadmap service (postgres)',
    async () => {
      isolated = await createIsolatedTestDbFromManifest();
      if (isolated.config.type !== 'postgres')
        throw new Error('Expected PostgreSQL');
      return isolated.baseDb;
    },
    async () => {
      await isolated?.cleanup();
    },
  );
} else describe.skip('roadmap service (postgres; needs database)', () => {});
