import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadSdkCatalog,
  SDK_CATALOG_EXPORT,
} from '../packages/smrt-dev-mcp/src/knowledge/sdk-catalog.ts';

const consumer = 'packages/smrt-dev-mcp';
const producer = '@happyvertical/sdk-mcp';
const subpath = SDK_CATALOG_EXPORT.slice(producer.length);
const npmjs = new URL('https://registry.npmjs.org/');
const threshold = 72;
const maxCandidates = 4;
const hour = 60 * 60 * 1000;
const maxDownload = 8 * 1024 * 1024;
const maxEntry = 4 * 1024 * 1024;
const stableVersion =
  /^(?:0|[1-9]\d{0,14})\.(?:0|[1-9]\d{0,14})\.(?:0|[1-9]\d{0,14})$/;

function isStableVersion(value) {
  return typeof value === 'string' && stableVersion.test(value);
}

function compareVersions(left, right) {
  const baseline = right.split('.').map(Number);
  return (
    left
      .split('.')
      .map((part, index) => Number(part) - baseline[index])
      .find(Boolean) ?? 0
  );
}

// Read the indentation and scalar conventions emitted by pnpm for this one
// importer. A different format is an unknown pin, never a guessed resolution.
function yamlMappingValue(document, key) {
  const lines = document.split(/\r?\n/);
  const matches = lines.flatMap((line, index) => {
    const match = /^(?:'([^']+)'|"([^"]+)"|([^: ]+)):\s*(.*?)\s*$/.exec(line);
    return match && (match[1] ?? match[2] ?? match[3]) === key
      ? [{ index, scalar: match[4].replace(/\s+#.*$/, '') }]
      : [];
  });
  if (matches.length !== 1) return '';
  const [{ index, scalar }] = matches;
  if (scalar) return scalar.replace(/^(['"])(.*)\1$/, '$2');
  const children = [];
  for (const line of lines.slice(index + 1)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (!line.startsWith('  ')) break;
    children.push(line.slice(2));
  }
  return children.join('\n');
}

export function readLockedPin(manifest, workspace, lockfile) {
  if (yamlMappingValue(lockfile, 'lockfileVersion') !== '9.0') return {};
  const section = Object.hasOwn(manifest.devDependencies ?? {}, producer)
    ? 'devDependencies'
    : 'dependencies';
  const specifier = manifest[section]?.[producer];
  const declared =
    specifier === 'catalog:'
      ? yamlMappingValue(yamlMappingValue(workspace, 'catalog'), producer)
      : specifier;
  const importer = yamlMappingValue(
    yamlMappingValue(lockfile, 'importers'),
    consumer,
  );
  const entry = yamlMappingValue(yamlMappingValue(importer, section), producer);
  const version = /^(\d+\.\d+\.\d+)(?:\([^\n]+\))?$/.exec(
    yamlMappingValue(entry, 'version'),
  )?.[1];
  const lockSpecifier = yamlMappingValue(entry, 'specifier');
  if (!isStableVersion(declared) || declared !== version)
    return { declared, version };
  if (specifier !== 'catalog:')
    return { declared, version, exact: lockSpecifier === declared };

  // pnpm records the override as the importer specifier when an override
  // resolves the catalog dependency before the catalog is consulted.
  const override = yamlMappingValue(
    yamlMappingValue(lockfile, 'overrides'),
    producer,
  );
  const catalog = ['catalogs', 'default', producer].reduce(
    yamlMappingValue,
    lockfile,
  );
  const exact = override
    ? override === declared && lockSpecifier === declared
    : lockSpecifier === specifier &&
      yamlMappingValue(catalog, 'specifier') === declared &&
      yamlMappingValue(catalog, 'version') === version;
  return { declared, version, exact };
}

function registryUrl(npmrc) {
  const configured = /^@happyvertical:registry[ \t]*=[ \t]*(.*)$/m
    .exec(npmrc)?.[1]
    ?.trim();
  const registry = configured === undefined ? npmjs : new URL(configured);
  if (
    registry.protocol !== 'https:' ||
    registry.username ||
    registry.password ||
    registry.search ||
    registry.hash ||
    !registry.pathname.endsWith('/')
  ) {
    throw new Error('Invalid scope registry configuration.');
  }
  return registry;
}

async function fetchBytes(url, fetcher) {
  const response = await fetcher(url, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || !response.body)
    throw new Error('Registry response unavailable.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxDownload)
      throw new Error('Registry response exceeded the size limit.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function getArchiveUrl(registry, release) {
  const url = new URL(release.dist.tarball);
  const archive = `${producer}/-/sdk-mcp-${release.version}.tgz`;
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    ![registry, npmjs].some((base) => url.href === new URL(archive, base).href)
  ) {
    throw new Error('Unexpected release archive URL.');
  }
  return url;
}

function readArchiveEntry(archive, entry) {
  try {
    // Read the named member to stdout. No paths from the archive are written
    // to disk, and no dependencies or package lifecycle scripts are executed.
    return execFileSync('tar', ['-xzOf', '-', entry], {
      input: archive,
      maxBuffer: maxEntry,
      timeout: 5_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch {
    throw new Error('Expected release archive member is unavailable.');
  }
}

async function validateRelease(registry, release, fetcher) {
  const archive = await fetchBytes(getArchiveUrl(registry, release), fetcher);
  const digest = `sha512-${createHash('sha512').update(archive).digest('base64')}`;
  if (release.dist.integrity !== digest)
    throw new Error('Release integrity mismatch.');

  const manifest = JSON.parse(
    readArchiveEntry(archive, 'package/package.json'),
  );
  if (manifest.name !== producer || manifest.version !== release.version) {
    throw new Error('Release archive identity mismatch.');
  }
  const target = manifest.exports?.[`.${subpath}`];
  if (
    typeof target !== 'string' ||
    !/^\.\/(?:[\w.-]+\/)*[\w.-]+\.json$/.test(target) ||
    target
      .slice(2)
      .split('/')
      .some((part) => ['.', '..', 'node_modules'].includes(part))
  ) {
    return 'The packed release lacks the supported JSON export.';
  }

  let bytes;
  try {
    bytes = readArchiveEntry(archive, `package/${target.slice(2)}`);
  } catch {
    return 'The archive does not provide a readable file for the JSON export.';
  }
  // The runtime loader accepts a trusted file path. Give it only this member
  // at a fixed name in a runner temp directory, then remove it.
  const temp = mkdtempSync(join(tmpdir(), 'smrt-sdk-pin-'));
  try {
    const path = join(temp, 'catalog.json');
    writeFileSync(path, bytes);
    const result = loadSdkCatalog(path);
    if (result.status === 'unsupported-schema')
      return 'Unsupported SDK catalog schema.';
    if (result.status !== 'available')
      return 'The packed catalog shape or digest is invalid.';
    if (result.catalog.release.version !== release.version)
      return 'The catalog release version differs from the archive.';
    return undefined;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const actions = {
  'pin-unverified':
    'Check the Dev MCP dependency, workspace catalog and lockfile before comparing releases.',
  'registry-unverified':
    'Check the configured registry and refresh its metadata or archive before drawing a pin conclusion.',
  incompatible:
    'Check the SDK release export and consumer compatibility before updating the pin.',
  current: 'No pin update is indicated.',
  pending: 'Follow the next Renovate weekly dependency update.',
  investigate:
    'Check the Renovate weekly dependency update PR and Dependency Dashboard for a pending, missing or stalled SDK pin update.',
};

async function inspectCandidate(registry, document, candidate, now, fetcher) {
  const publication = document.time?.[candidate];
  const timestamp =
    typeof publication === 'string' ? Date.parse(publication) : NaN;
  const release = document.versions?.[candidate];
  if (
    release?.name !== producer ||
    release.version !== candidate ||
    !Number.isFinite(timestamp) ||
    timestamp > now ||
    typeof release.dist?.integrity !== 'string'
  ) {
    return {
      candidate,
      status: 'registry-unverified',
      detail:
        'The registry lacks verifiable versioned metadata or publication time.',
    };
  }
  const age = (now - timestamp) / hour;
  try {
    const detail = await validateRelease(registry, release, fetcher);
    if (detail) return { candidate, age, status: 'incompatible', detail };
    return { candidate, age, status: 'compatible' };
  } catch {
    return {
      candidate,
      age,
      status: 'registry-unverified',
      detail: 'The versioned archive could not be verified.',
    };
  }
}

export async function checkPin({
  pin,
  npmrc,
  now = Date.now(),
  fetcher = fetch,
}) {
  const result = { locked: pin.version, declared: pin.declared };
  if (!pin.exact) return { ...result, status: 'pin-unverified' };

  let registry;
  let document;
  try {
    registry = registryUrl(npmrc);
    document = JSON.parse(
      await fetchBytes(new URL('@happyvertical%2fsdk-mcp', registry), fetcher),
    );
  } catch {
    return {
      ...result,
      status: 'registry-unverified',
      detail:
        'The configured registry or its package metadata could not be read.',
    };
  }

  const latest = document?.['dist-tags']?.latest;
  if (!isStableVersion(latest)) {
    return {
      ...result,
      status: 'registry-unverified',
      detail: 'The registry lacks a stable latest tag.',
    };
  }
  if (
    compareVersions(latest, pin.version) < 0 ||
    !document.versions?.[pin.version]
  ) {
    return {
      ...result,
      candidate: latest,
      status: 'registry-unverified',
      detail: 'The registry metadata is behind or omits the locked release.',
    };
  }

  // The latest tag bounds the stable channel. A newer incompatible release may
  // still have a compatible predecessor that is ahead of the consumer pin.
  const olderCandidates = Object.keys(document.versions)
    .filter(
      (version) =>
        isStableVersion(version) &&
        compareVersions(version, pin.version) > 0 &&
        compareVersions(version, latest) < 0,
    )
    .sort((left, right) => compareVersions(right, left));
  const candidates = [latest, ...olderCandidates];
  const inspected = [];
  for (const version of candidates.slice(0, maxCandidates)) {
    const check = await inspectCandidate(
      registry,
      document,
      version,
      now,
      fetcher,
    );
    if (check.status === 'compatible') {
      const status =
        version === pin.version
          ? 'current'
          : check.age >= threshold
            ? 'investigate'
            : 'pending';
      return {
        ...result,
        ...check,
        status,
        ...(inspected.length ? { detail: describeCandidates(inspected) } : {}),
      };
    }
    inspected.push(check);
  }

  const truncated = candidates.length > maxCandidates;
  return {
    ...result,
    ...inspected[0],
    status:
      truncated ||
      inspected.some((check) => check.status === 'registry-unverified')
        ? 'registry-unverified'
        : 'incompatible',
    detail: describeCandidates(inspected, truncated),
  };
}

function describeCandidates(inspected, truncated = false) {
  const details = inspected.map(
    ({ candidate, detail }) => `${candidate}: ${detail}`,
  );
  if (truncated)
    details.push(
      `The advisory only checked the ${maxCandidates} newest candidates.`,
    );
  return details.join(' ');
}

export function formatSummary(result) {
  return [
    '## SDK catalog pin advisory',
    '',
    `- Producer and scope: \`${producer}\` capability catalog for SMRT Dev MCP`,
    `- Registry candidate: ${result.candidate ?? 'unknown'}`,
    `- Locked version: ${result.locked ?? 'unknown'}`,
    `- Declared version: ${isStableVersion(result.declared) ? result.declared : 'unverified'}`,
    `- Registry publication age: ${result.age === undefined ? 'unknown' : `${Math.floor(result.age)} hours`}`,
    `- Investigation threshold: ${threshold} hours after a compatible release is available`,
    '- Owner: SMRT Dev MCP maintainers',
    `- Advisory: ${result.status}`,
    ...(result.detail ? [`- Evidence: ${result.detail}`] : []),
    `- Next action: ${actions[result.status]}`,
    '',
  ].join('\n');
}

if (import.meta.main) {
  let result;
  try {
    const read = (path) =>
      readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    const pin = readLockedPin(
      JSON.parse(read(`${consumer}/package.json`)),
      read('pnpm-workspace.yaml'),
      read('pnpm-lock.yaml'),
    );
    result = await checkPin({ pin, npmrc: read('.npmrc') });
  } catch {
    result = {
      status: 'pin-unverified',
      detail: 'The checked-in comparison inputs could not be read.',
    };
  }
  const summary = formatSummary(result);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  else process.stdout.write(summary);
}
