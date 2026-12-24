// Backup and restore of the app shell (#6445). The service, its schedule, the
// routes' answers and the MCP tools are shared with the cookbook host:
// `@happyvertical/smrt-cli/local-services`. This is what only the shell knows.
import {
  type BackupHost,
  bindBackups,
  registerBackupPermissions,
} from '@happyvertical/smrt-cli/local-services';
import { copyRunningApp } from './backup-copy.ts';
import { shellCandidates } from './backup-restore.ts';
import { isDesktopWrapper } from './desktop.ts';
import { getStorePin, requireLocalProfile } from './host.ts';

export {
  allowsBackupMcp,
  BACKUP_PERMISSION,
  type BackupChanges,
  BackupRefusal,
  type BackupRefusalCode,
  type BackupRuntime,
  type BackupService,
  type BackupServiceOptions,
  type BackupState,
  backupMcpTools,
  CANCEL_RESTORE_TOOL,
  createBackupService,
  FIND_BACKUPS_TOOL,
  type FoundBackups,
  GET_BACKUP_TOOL,
  isBackupTool,
  localPlace,
  nextRun,
  parseBackupChanges,
  parseConnect,
  parseRestoreChoice,
  RESTORE_BACKUP_TOOL,
  type RestoreChoice,
  RUN_BACKUP_TOOL,
  SET_BACKUP_TOOL,
  vaultGrantedTo,
} from '@happyvertical/smrt-cli/local-services';

registerBackupPermissions();

const host: BackupHost = {
  /** Local profile only: a 404 in the hosted app. */
  admit: () => requireLocalProfile('backup'),
  copy: copyRunningApp,
  rules: shellCandidates,
  tenantId: getStorePin,
  // The desktop wrapper starts the app again whenever it ends. The listener of
  // the build's entry answers the signal: it drains and exits.
  restart: () =>
    isDesktopWrapper() && process.listenerCount('SIGTERM') > 0
      ? () => void process.emit('SIGTERM', 'SIGTERM')
      : undefined,
};

export const {
  open: backups,
  start: startBackups,
  stop: stopBackups,
  set: setBackups,
  respond: backupResponse,
  runTool: runBackupTool,
} = bindBackups(host);
