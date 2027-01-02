import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { errorCode } from './errors.js';

export const LEGACY_BUILDER_MIGRATION_ERROR =
  'This application contains builder data. Use its own export and import commands.';

/** Detect an older on-disk layout before a generic export can omit its data. */
export function hasLegacyBuilderDatabase(root: string | undefined): boolean {
  if (!root) return false;
  try {
    lstatSync(join(root, 'user-app', 'app.db'));
    return true;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false;
    throw error;
  }
}
