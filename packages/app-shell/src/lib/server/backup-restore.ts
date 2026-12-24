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

/** The shell's data: its own database and, if there is one, the user's app. */
export const shellCandidates: CandidateRules = {
  async verify(candidate, database) {
    if (isCookbookData(database)) throw new RestoreRefused('other_kind');
    const app = join(candidate, USER_APP_DIRNAME);
    if (!hasUserAppDatabase(app)) return;
    const found = await inspectUserApp({ dataDir: app }).catch(() => null);
    if (!found?.integrity || !found.recorded)
      throw new RestoreRefused('backup_damaged');
  },
  userAppEngine: () => import('../../engine/index.ts'),
};

/** The start of the shell: see the shared `settlePendingRestore`. */
export const settlePendingRestore = (
  place: BackupPlace,
  options: { service?: VaultService; warn?: (line: string) => void } = {},
): Promise<void> => settle(place, { ...options, rules: shellCandidates });
