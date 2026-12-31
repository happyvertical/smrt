// Which snapshots the app shell can open (#6445). The restore itself is shared:
// `@happyvertical/smrt-cli/local-services`.
import { join } from 'node:path';
import {
  type BackupPlace,
  type CandidateRules,
  isCookbookData,
  RestoreRefused,
  settlePendingRestore as settle,
  type VaultService,
} from '@happyvertical/smrt-cli/local-services';
import { hasUserAppDatabase, inspectUserApp } from '../../engine/index.ts';
import { USER_APP_DIRNAME } from './backup-copy.ts';
import { offeredPackages } from './offered-packages.ts';

/**
 * The engine as the shared restore and move code calls it, told which
 * packages this shell offers: an app with a package's recipe on cannot be
 * read, copied or checked by a call that does not know the package.
 */
async function offeredUserAppEngine() {
  const engine = await import('../../engine/index.ts');
  const offer = offeredPackages();
  if (!offer.packages) return engine;
  return {
    ...engine,
    exportUserApp: (options: Parameters<typeof engine.exportUserApp>[0]) =>
      engine.exportUserApp({ ...options, ...offer }),
    importUserApp: (options: Parameters<typeof engine.importUserApp>[0]) =>
      engine.importUserApp({ ...options, ...offer }),
    inspectUserApp: (options: Parameters<typeof engine.inspectUserApp>[0]) =>
      engine.inspectUserApp({ ...options, ...offer }),
  };
}

/** The shell's data: its own database and, if there is one, the user's app. */
export const shellCandidates: CandidateRules = {
  async verify(candidate, database) {
    if (isCookbookData(database)) throw new RestoreRefused('other_kind');
    const app = join(candidate, USER_APP_DIRNAME);
    if (!hasUserAppDatabase(app)) return;
    const found = await inspectUserApp({
      dataDir: app,
      ...offeredPackages(),
    }).catch(() => null);
    if (!found?.integrity || !found.recorded)
      throw new RestoreRefused('backup_damaged');
  },
  userAppEngine: offeredUserAppEngine,
};

/** The start of the shell: see the shared `settlePendingRestore`. */
export const settlePendingRestore = (
  place: BackupPlace,
  options: { service?: VaultService; warn?: (line: string) => void } = {},
): Promise<void> => settle(place, { ...options, rules: shellCandidates });
