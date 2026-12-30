/**
 * Static web-app copier for bundled Capacitor shells (#6569, slice U1).
 *
 * Replaces `targetDir` with a clean copy of a built static web app (`sourceDir`)
 * after verifying `index.html` exists and rejecting symlinks that escape
 * `sourceDir`. When `basePath` is set (e.g. `/app`), the bundle lands under
 * `<targetDir>/app` and `<targetDir>/index.html` redirects stray root paths
 * into that base path to match Capacitor's `WebViewLocalServer` html5mode behavior.
 */

import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

async function resolveCanonicalTargetPath(targetPath: string): Promise<string> {
  const abs = resolve(targetPath);
  const missing: string[] = [];
  let cursor = abs;
  for (;;) {
    try {
      const real = await realpath(cursor);
      return missing.length === 0 ? real : join(real, ...missing.reverse());
    } catch {
      const parent = resolve(cursor, '..');
      if (parent === cursor) return abs;
      const tail = relative(parent, cursor);
      if (tail) missing.push(tail);
      cursor = parent;
    }
  }
}

/** Options for {@link bundleWebApp}. */
export interface BundleWebAppOptions {
  /** Directory containing the built static web app (must contain `index.html`). */
  sourceDir: string;
  /** Destination Capacitor `webDir` (replaced cleanly on every run). */
  targetDir: string;
  /** Optional sub-path prefix under `targetDir` (e.g. `'/app'` or `'/app/'`). */
  basePath?: string;
}

/** Summary returned by {@link bundleWebApp}. */
export interface BundleWebAppResult {
  sourceDir: string;
  targetDir: string;
  appDir: string;
  basePath?: string;
  fileCount: number;
}

function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === 47) start += 1;
  while (end > start && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(start, end);
}

function normalizeBasePath(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = trimSlashes(raw.trim());
  if (!trimmed) return undefined;
  if (trimmed.split('/').some((seg) => seg === '.' || seg === '..' || !seg)) {
    throw new TypeError(`Invalid bundle basePath: ${JSON.stringify(raw)}`);
  }
  return `/${trimmed}`;
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return (
    rel === '' ||
    (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
  );
}

async function inspectTree(rootReal: string, dir: string): Promise<number> {
  let count = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    const info = await lstat(full);
    if (info.isSymbolicLink()) {
      const target = await readlink(full);
      const resolvedTarget = resolve(dir, target);
      const realTarget = await realpath(resolvedTarget);
      if (!isInside(rootReal, realTarget)) {
        throw new Error(
          `Refusing symlink escaping sourceDir: ${full} -> ${realTarget}`,
        );
      }
      const targetStat = await stat(realTarget);
      count += targetStat.isDirectory()
        ? await inspectTree(rootReal, realTarget)
        : 1;
    } else if (info.isDirectory()) {
      count += await inspectTree(rootReal, full);
    } else {
      count += 1;
    }
  }
  return count;
}

/** Copy a built static web app into a Capacitor shell's `webDir` cleanly. */
export async function bundleWebApp(
  options: BundleWebAppOptions,
): Promise<BundleWebAppResult> {
  const sourceDir = resolve(options.sourceDir);
  const targetDir = resolve(options.targetDir);
  const basePath = normalizeBasePath(options.basePath);

  const indexPath = join(sourceDir, 'index.html');
  try {
    const indexStat = await stat(indexPath);
    if (!indexStat.isFile()) {
      throw new Error('not a file');
    }
  } catch {
    throw new Error(
      `No built static web app found at ${sourceDir} (missing index.html).`,
    );
  }

  const sourceReal = await realpath(sourceDir);
  const targetReal = await resolveCanonicalTargetPath(targetDir);
  if (
    sourceReal === targetReal ||
    isInside(sourceReal, targetReal) ||
    isInside(targetReal, sourceReal)
  ) {
    throw new Error(
      'targetDir must not equal, lie inside, or enclose sourceDir.',
    );
  }
  const fileCount = await inspectTree(sourceReal, sourceReal);

  const appDir = basePath
    ? join(targetDir, ...basePath.slice(1).split('/'))
    : targetDir;
  await rm(targetDir, { recursive: true, force: true });
  await mkdir(appDir, { recursive: true });
  await cp(sourceReal, appDir, { recursive: true, dereference: true });

  if (basePath) {
    const indexHtml = await readFile(indexPath, 'utf8');
    if (!indexHtml.includes('<head>')) {
      throw new Error(
        `Unexpected index.html at ${indexPath}: missing <head> tag.`,
      );
    }
    const redirectPath = `${basePath}/`;
    const guard = `<script>if (!location.pathname.startsWith(${JSON.stringify(basePath)})) location.replace(${JSON.stringify(redirectPath)});</script>`;
    await writeFile(
      join(targetDir, 'index.html'),
      indexHtml.replace('<head>', `<head>\n    ${guard}`),
      'utf8',
    );
  }

  return {
    sourceDir: sourceReal,
    targetDir,
    appDir,
    ...(basePath ? { basePath } : {}),
    fileCount,
  };
}
