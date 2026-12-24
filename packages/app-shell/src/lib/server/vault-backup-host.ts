// The published `./vault-backup` entry. The interface and its process-wide
// registration are shared with the cookbook host.
export {
  installVaultBackupHost,
  type VaultAccountRecords,
  type VaultBackupHost,
  vaultBackupHost,
} from '@happyvertical/smrt-cli/local-services';
