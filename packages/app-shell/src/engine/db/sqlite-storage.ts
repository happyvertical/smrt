// Windows ARM64 has no LibSQL binding. The runtime supplies private NTFS
// directories and the SQL SDK's custody callback for the built-in driver.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { prepareWindowsStorageDirectory } from '@happyvertical/smrt-app-runtime/windows-storage';

export function useWindowsBuiltinSqlite(
  platform: string = process.platform,
  arch: string = process.arch,
): boolean {
  return platform === 'win32' && arch === 'arm64';
}

export function prepareSqliteDirectory(
  directory: string,
  { exclusive = false, windows = useWindowsBuiltinSqlite() } = {},
): void {
  if (windows) {
    prepareWindowsStorageDirectory(directory, exclusive);
  } else if (exclusive) {
    mkdirSync(dirname(directory), { recursive: true });
    mkdirSync(directory);
  } else {
    mkdirSync(directory, { recursive: true });
  }
}
