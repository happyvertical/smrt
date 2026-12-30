/**
 * npm registry access shared by the cookbook recipe index (#3748) and
 * `smrt kitchen` (#3750): which registry owns a package's scope (the way npm
 * and pnpm pick it, auth token included), and fetching and extracting a
 * package tarball without installing it.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { extract } from 'tar';

export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface RegistryOptions {
  /** Force one registry for every package (tests, mirrors). */
  registryUrl?: string;
  /** Directory whose `.npmrc` chain is consulted. */
  dir?: string;
  /** Exact version to try first (the framework line); falls back to latest. */
  versionHint?: string;
  /** Explicit version, dist-tag, or semver range; fails closed instead of falling back to an incompatible `latest`. */
  versionRange?: string;
  fetchImpl?: FetchLike;
}

interface NpmrcEntries {
  values: Map<string, string>;
}

function expandEnv(value: string): string {
  return value.replace(/\$\{([^}]+)\}/g, (_m, name) => process.env[name] ?? '');
}

/** Parse the `.npmrc` chain: project files up the tree first, then the user's. */
function readNpmrcChain(dir: string): NpmrcEntries {
  const files: string[] = [];
  let current = resolve(dir);
  while (true) {
    files.push(join(current, '.npmrc'));
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  files.push(join(homedir(), '.npmrc'));
  const values = new Map<string, string>();
  for (const file of files) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf-8').split(/\r?\n/)) {
      const match = /^\s*([^#;=\s][^=]*?)\s*=\s*(.*?)\s*$/.exec(line);
      if (match && !values.has(match[1])) {
        values.set(match[1], expandEnv(match[2]));
      }
    }
  }
  return { values };
}

const trimSlash = (url: string) => url.replace(/\/+$/, '');

/**
 * The registry for a package, the way npm and pnpm pick it: the scope's
 * `@scope:registry` (`.npmrc` chain, then `npm config`), then
 * `npm_config_registry`, then an unscoped `registry=`, then npmjs.
 * Also returns an auth token configured for that registry's host.
 */
export function registryForPackage(
  packageName: string,
  dir: string = process.cwd(),
): { url: string; token?: string } {
  const scope = packageName.startsWith('@') ? packageName.split('/')[0] : null;
  const rc = readNpmrcChain(dir);
  let url = scope ? rc.values.get(`${scope}:registry`) : undefined;
  if (scope && !url) {
    try {
      const out = execFileSync('npm', ['config', 'get', `${scope}:registry`], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 10_000,
      }).trim();
      if (/^https?:\/\//.test(out)) url = out;
    } catch {
      // npm unavailable: fall through
    }
  }
  url ||=
    process.env.npm_config_registry ||
    rc.values.get('registry') ||
    'https://registry.npmjs.org/';
  url = trimSlash(url);
  const hostPath = url.replace(/^https?:/, '');
  const token =
    rc.values.get(`${hostPath}/:_authToken`) ??
    rc.values.get(`${hostPath.replace(/\/[^/]*$/, '')}/:_authToken`);
  return { url, token: token || undefined };
}

/** A package this CLI may fetch from a registry without installing it. */
export const SMRT_PACKAGE_NAME =
  /^@happyvertical\/(?:smrt-[a-z0-9][a-z0-9-]*|smrter)$/;

/** A registry-supplied version is a path segment in the planner cache. */
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** The most a package tarball may weigh (the planner is about 70 MB). */
export const MAX_TARBALL_BYTES = 300 * 1024 * 1024;

export interface PackageLookup {
  /** The version the registry resolved. */
  version?: string;
  /** Registry the package came from. */
  registry: string;
  tarballUrl: string;
  /** Sent with the tarball request: empty unless it is on the registry's origin. */
  headers: Record<string, string>;
  /** The registry's `dist.integrity` (`sha512-<base64>`), checked on download. */
  integrity?: string;
}

export interface PackageTarball {
  version?: string;
  registry: string;
  data: ArrayBuffer;
}

const PLAIN_SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function parsePlainSemver(value: string): [number, number, number] | null {
  const m = PLAIN_SEMVER.exec(value.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function comparePlainSemver(
  a: [number, number, number],
  b: [number, number, number],
): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

/**
 * Strict semver range satisfaction for registry resolution (`^`, `~`, `>=`,
 * `<=`, `>`, `<`, `=`, `*`, `x`-wildcards, and `||` unions). Unlike dev-mode
 * core checks, `0.0.0` is NOT treated as a universal wildcard.
 */
export function satisfiesRegistrySemverRange(
  version: string,
  range: string,
): boolean {
  const actual = parsePlainSemver(version);
  if (!actual) return version.trim() === range.trim();
  const branches = range
    .split('||')
    .map((b) => b.trim())
    .filter(Boolean);
  if (branches.length === 0) return true;

  return branches.some((branch) => {
    const tokens = branch.split(/\s+/).filter(Boolean);
    for (const token of tokens) {
      if (token === '*' || token === 'x' || token === 'X') continue;
      const wildcard = /^(\d+)(?:\.(\d+|x|X|\*))?(?:\.(x|X|\*))?$/.exec(token);
      if (
        wildcard &&
        (!PLAIN_SEMVER.test(token) ||
          token.includes('x') ||
          token.includes('X') ||
          token.includes('*'))
      ) {
        const maj = Number(wildcard[1]);
        const minRaw = wildcard[2];
        if (actual[0] !== maj) return false;
        if (
          minRaw !== undefined &&
          minRaw !== 'x' &&
          minRaw !== 'X' &&
          minRaw !== '*' &&
          actual[1] !== Number(minRaw)
        ) {
          return false;
        }
        continue;
      }
      const caret = /^\^(\d+\.\d+\.\d+)$/.exec(token);
      if (caret) {
        const min = parsePlainSemver(caret[1] ?? '');
        if (!min) return false;
        const upper: [number, number, number] =
          min[0] > 0
            ? [min[0] + 1, 0, 0]
            : min[1] > 0
              ? [0, min[1] + 1, 0]
              : [0, 0, min[2] + 1];
        if (
          comparePlainSemver(actual, min) < 0 ||
          comparePlainSemver(actual, upper) >= 0
        ) {
          return false;
        }
        continue;
      }
      const tilde = /^~(\d+\.\d+\.\d+)$/.exec(token);
      if (tilde) {
        const min = parsePlainSemver(tilde[1] ?? '');
        if (!min) return false;
        const upper: [number, number, number] = [min[0], min[1] + 1, 0];
        if (
          comparePlainSemver(actual, min) < 0 ||
          comparePlainSemver(actual, upper) >= 0
        ) {
          return false;
        }
        continue;
      }
      const cmp = /^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/.exec(token);
      if (cmp) {
        const op = cmp[1] ?? '=';
        const target = parsePlainSemver(cmp[2] ?? '');
        if (!target) return false;
        const c = comparePlainSemver(actual, target);
        if (op === '>=' && c < 0) return false;
        if (op === '<=' && c > 0) return false;
        if (op === '>' && c <= 0) return false;
        if (op === '<' && c >= 0) return false;
        if (op === '=' && c !== 0) return false;
        continue;
      }
      return false;
    }
    return true;
  });
}

/**
 * Ask the registry that owns a package's scope which version to use, without
 * downloading anything. When `versionRange` is set, resolves an exact match,
 * dist-tag, or highest published version satisfying the range (never falling
 * back to an incompatible `latest`). Otherwise tries `versionHint`, then `latest`.
 * Returns null when the package or version is unavailable.
 */
export async function lookupPackage(
  packageName: string,
  options: RegistryOptions = {},
): Promise<PackageLookup | null> {
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  const resolved = options.registryUrl
    ? { url: trimSlash(options.registryUrl), token: undefined }
    : registryForPackage(packageName, options.dir);
  const base = resolved.url;
  const headers: Record<string, string> = resolved.token
    ? { authorization: `Bearer ${resolved.token}` }
    : {};
  const encoded = packageName.replace('/', '%2F');
  interface RegistryMeta {
    version?: string;
    dist?: { tarball?: string; integrity?: string };
  }
  const toLookup = (meta: RegistryMeta): PackageLookup | null => {
    const tarballUrl = meta.dist?.tarball;
    if (!tarballUrl) return null;
    if (meta.version !== undefined && !SEMVER.test(meta.version)) return null;
    // The registry names the tarball host. The scope's token goes only to the
    // registry's own origin (as npm does), and a plain-http tarball is
    // refused unless the registry itself is plain http.
    let tarball: URL;
    let registry: URL;
    try {
      tarball = new URL(tarballUrl);
      registry = new URL(base);
    } catch {
      return null;
    }
    const sameOrigin = tarball.origin === registry.origin;
    if (tarball.protocol !== 'https:' && !sameOrigin) return null;
    return {
      version: meta.version,
      registry: base,
      tarballUrl,
      headers: sameOrigin ? headers : {},
      integrity: meta.dist?.integrity,
    };
  };

  if (options.versionRange) {
    const requested = options.versionRange.trim();
    if (SEMVER.test(requested)) {
      try {
        const response = await fetchImpl(
          `${base}/${encoded}/${encodeURIComponent(requested)}`,
          { headers },
        );
        if (!response.ok) return null;
        return toLookup((await response.json()) as RegistryMeta);
      } catch {
        return null;
      }
    }
    try {
      const response = await fetchImpl(`${base}/${encoded}`, { headers });
      if (!response.ok) return null;
      const packument = (await response.json()) as {
        'dist-tags'?: Record<string, string>;
        versions?: Record<string, RegistryMeta>;
      };
      const versions = packument.versions ?? {};
      const distTagVer = packument['dist-tags']?.[requested];
      if (distTagVer && versions[distTagVer]) {
        return toLookup({ version: distTagVer, ...versions[distTagVer] });
      }
      const candidates = Object.keys(versions)
        .filter((ver) => satisfiesRegistrySemverRange(ver, requested))
        .sort((a, b) => {
          const pa = parsePlainSemver(a);
          const pb = parsePlainSemver(b);
          if (pa && pb) return comparePlainSemver(pb, pa);
          return b.localeCompare(a);
        });
      const best = candidates[0];
      if (!best || !versions[best]) return null;
      return toLookup({ version: best, ...versions[best] });
    } catch {
      return null;
    }
  }

  for (const version of [options.versionHint, 'latest']) {
    if (!version) continue;
    try {
      const response = await fetchImpl(`${base}/${encoded}/${version}`, {
        headers,
      });
      if (!response.ok) continue;
      return toLookup((await response.json()) as RegistryMeta);
    } catch {
      return null;
    }
  }
  return null;
}

/** Download the tarball a {@link lookupPackage} found. Null when unavailable. */
export async function downloadPackage(
  found: PackageLookup,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<PackageTarball | null> {
  try {
    const response = await fetchImpl(found.tarballUrl, {
      headers: found.headers,
    });
    if (!response.ok) return null;
    const data = await response.arrayBuffer();
    if (data.byteLength > MAX_TARBALL_BYTES) return null;
    if (found.integrity?.startsWith('sha512-')) {
      const actual = createHash('sha512')
        .update(Buffer.from(data))
        .digest('base64');
      if (`sha512-${actual}` !== found.integrity) return null;
    }
    return { version: found.version, registry: found.registry, data };
  } catch {
    return null;
  }
}

/** Look a package up and download its tarball. Null when unavailable. */
export async function fetchPackageTarball(
  packageName: string,
  options: RegistryOptions = {},
): Promise<PackageTarball | null> {
  const found = await lookupPackage(packageName, options);
  return found ? downloadPackage(found, options.fetchImpl) : null;
}

/**
 * Extract a tarball into `cwd` (entries keep their `package/` prefix). A
 * `filter` limits which entries are written.
 */
export async function extractTarball(
  data: ArrayBuffer,
  cwd: string,
  filter?: (path: string) => boolean,
): Promise<void> {
  await extract({
    input: new Uint8Array(data),
    cwd,
    ...(filter ? { filter } : {}),
  });
}
