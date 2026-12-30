import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve as resolveImport } from 'import-meta-resolve';

export const TYPESCRIPT_SOURCE_PATTERN = /(?<!\.d)\.(?:[cm]?ts|tsx)$/;

/**
 * Whether `specifier` resolves under ESM `import` conditions, starting from
 * `fromDir`, to a TypeScript source file (#3092, #6628).
 *
 * Workspace packages often publish `"import": "./src/index.ts"` for an app that
 * runs them through Vite. Plain Node cannot evaluate such a module directly as
 * a SMRT provider (no `./x.js` -> `./x.ts` rewriting, no type stripping inside
 * `node_modules`, and no `@smrt()` decorator lowering). An unresolvable
 * specifier answers `false`, leaving existing module resolution untouched.
 */
export function resolvesToTypeScriptSource(
  specifier: string,
  fromDir: string,
): boolean {
  try {
    const target = resolveImport(
      specifier,
      pathToFileURL(join(fromDir, 'package.json')).href,
    );
    return (
      target.startsWith('file:') &&
      TYPESCRIPT_SOURCE_PATTERN.test(fileURLToPath(target))
    );
  } catch {
    return false;
  }
}
