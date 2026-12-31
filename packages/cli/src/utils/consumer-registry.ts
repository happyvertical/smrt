import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const CANONICAL_SCOPE_REGISTRY =
  '@happyvertical:registry=https://npm.happyvertical.com/';

/**
 * Add the public, credential-free SMRT package route to a generated app.
 * A pre-existing scope route is an explicit consumer decision and must not be
 * silently replaced.
 */
export function configureSmrtConsumerRegistry(appRoot: string) {
  const npmrcPath = join(resolve(appRoot), '.npmrc');
  let existing = '';
  try {
    const stat = lstatSync(npmrcPath);
    if (stat.isSymbolicLink() || !stat.isFile())
      throw new Error('Generated application .npmrc must be a regular file');
    existing = readFileSync(npmrcPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  const scopeLines = existing
    .split(/\r?\n/)
    .filter((line) => /^\s*@happyvertical:registry(?:\s|=|$)/.test(line));
  if (scopeLines.length > 0) {
    for (const line of scopeLines) {
      const match =
        /^\s*@happyvertical:registry\s*=\s*(\S+?)(?:\s+[;#].*)?\s*$/.exec(line);
      if (!match || match[1] !== 'https://npm.happyvertical.com/')
        throw new Error(
          'Generated application already declares a different or malformed @happyvertical registry; refusing to replace it',
        );
    }
    return;
  }

  writeFileSync(
    npmrcPath,
    `${existing}${existing && !existing.endsWith('\n') ? '\n' : ''}${CANONICAL_SCOPE_REGISTRY}\n`,
  );
}
