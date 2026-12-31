// The SMRT packages whose recipes an app of this shell may turn on. The
// product that ships the shell says which: the shell names no package itself.
// A product sets `SMRT_APP_SHELL_PACKAGES` (package names, comma separated)
// and, where the packages are installed beside the product and not beside the
// shell, `SMRT_APP_SHELL_PACKAGES_FROM` (a file or directory of the product:
// the packages are found from there, like any import). An embedder or a test
// passes the same through `ShellContext.packages` / `packagesFrom`.
//
// Every engine call that opens, copies or checks an app takes this set: an
// app with a package's recipe on is unknown to a call that was not told.
import { statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface OfferedPackages {
  packages?: readonly string[];
  packagesFrom?: URL | string;
}

export type PackagesEnv = Readonly<Record<string, string | undefined>>;

/** An npm package name: scoped or not, nothing that could be a path. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

/**
 * What the environment offers. A name that is not a package name, or a
 * `…_FROM` that is not an absolute path or a `file:` URL, is a mistake of the
 * product's packaging: it throws, so the server does not start half
 * configured.
 */
export function packagesFromEnv(
  env: PackagesEnv = process.env,
): OfferedPackages {
  const names = [
    ...new Set(
      (env.SMRT_APP_SHELL_PACKAGES ?? '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ];
  if (!names.length) return {};
  for (const name of names)
    if (!PACKAGE_NAME.test(name))
      throw new Error(
        `SMRT_APP_SHELL_PACKAGES: '${name}' is not a package name`,
      );
  const from = env.SMRT_APP_SHELL_PACKAGES_FROM?.trim();
  if (!from) return { packages: names };
  return { packages: names, packagesFrom: resolveFrom(from) };
}

/** A place Node can resolve imports from: a file, or a file inside a directory. */
function resolveFrom(given: URL | string): string {
  const text = String(given);
  // A `file:` URL names the same file or folder as its path does.
  const from = text.startsWith('file:') ? fileURLToPath(text) : text;
  if (!isAbsolute(from))
    throw new Error(
      'SMRT_APP_SHELL_PACKAGES_FROM must be an absolute path or a file: URL',
    );
  let directory = false;
  try {
    directory = statSync(from).isDirectory();
  } catch {
    // A file that does not exist still names its folder.
  }
  // Resolution starts from the folder of the file named; the file itself is
  // never read.
  return directory ? join(from, 'package.json') : from;
}

let offered: OfferedPackages | undefined;

/** Set by `configureShell`; `undefined` puts the environment back in charge. */
export function setOfferedPackages(next: OfferedPackages | undefined): void {
  offered =
    next?.packages?.length === undefined
      ? undefined
      : {
          packages: [...next.packages],
          ...(next.packagesFrom
            ? { packagesFrom: resolveFrom(next.packagesFrom) }
            : {}),
        };
}

/**
 * The packages this shell offers, in the shape every engine call takes them
 * (spread it into the call's options). Empty when the product offers none.
 */
export function offeredPackages(): OfferedPackages {
  offered ??= packagesFromEnv();
  return offered.packages?.length ? offered : {};
}
