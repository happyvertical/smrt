import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import {
  loadPinnedSdkCatalog,
  parseSdkCatalog,
  SDK_CATALOG_EXPORT,
} from '../packages/smrt-dev-mcp/src/knowledge/sdk-catalog.ts';

const producer = '@happyvertical/sdk-mcp';
const subpath = SDK_CATALOG_EXPORT.slice(producer.length);
const npmjs = new URL('https://registry.npmjs.org/');
const happyverticalRegistry = new URL('https://npm.happyvertical.com/');
const allowedRegistries = [npmjs, happyverticalRegistry];
const registryPackage = '@happyvertical%2fsdk-mcp';
const threshold = 72;
const maxCandidates = 4;
const hour = 60 * 60 * 1000;
const maxDownload = 8 * 1024 * 1024;
const maxEntry = 4 * 1024 * 1024;
const stableVersion =
  /^(?:0|[1-9]\d{0,14})\.(?:0|[1-9]\d{0,14})\.(?:0|[1-9]\d{0,14})$/;

export function isStableVersion(value) {
  return typeof value === 'string' && stableVersion.test(value);
}

export function compareVersions(left, right) {
  const baseline = right.split('.').map(Number);
  return (
    left
      .split('.')
      .map((part, index) => Number(part) - baseline[index])
      .find(Boolean) ?? 0
  );
}

function registryUrl(npmrc) {
  const configured = /^@happyvertical:registry[ \t]*=[ \t]*(.*)$/m
    .exec(npmrc)?.[1]
    ?.trim();
  const registry = configured === undefined ? npmjs : new URL(configured);
  if (!allowedRegistries.some((allowed) => allowed.href === registry.href)) {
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

function getArchiveUrl(release) {
  const archive = `${producer}/-/sdk-mcp-${release.version}.tgz`;
  const allowed = allowedRegistries
    .map((base) => new URL(archive, base))
    .find((url) => url.href === release.dist.tarball);
  if (!allowed) throw new Error('Unexpected release archive URL.');
  return allowed;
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
      env: {},
    });
  } catch {
    throw new Error('Expected release archive member is unavailable.');
  }
}

async function validateRelease(release, fetcher) {
  const archiveUrl = getArchiveUrl(release);
  const archive = await fetchBytes(archiveUrl, fetcher);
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
    return {
      diagnostic: 'The packed release lacks the supported JSON export.',
    };
  }

  let bytes;
  try {
    bytes = readArchiveEntry(archive, `package/${target.slice(2)}`);
  } catch {
    return {
      diagnostic:
        'The archive does not provide a readable file for the JSON export.',
    };
  }
  const result = parseSdkCatalog(bytes);
  if (result.status === 'unsupported-schema')
    return { diagnostic: 'Unsupported SDK catalog schema.' };
  if (result.status !== 'available')
    return { diagnostic: 'The packed catalog shape or digest is invalid.' };
  if (result.catalog.release.version !== release.version)
    return {
      diagnostic: 'The catalog release version differs from the archive.',
    };
  if (!/^[a-f0-9]{40}$/.test(result.catalog.release.revision))
    return {
      diagnostic: 'The catalog lacks a full producer release revision.',
    };
  return {
    bytes,
    pin: {
      schemaVersion: 1,
      requestedVersion: release.version,
      packageName: producer,
      releaseVersion: release.version,
      revision: result.catalog.release.revision,
      archiveUrl: archiveUrl.href,
      archiveIntegrity: digest,
      contentSha256: createHash('sha256').update(bytes).digest('hex'),
      catalogDigest: result.catalog.digest,
    },
  };
}

export async function fetchPinnedSdkCatalog({
  version,
  npmrc,
  fetcher = fetch,
}) {
  if (!isStableVersion(version))
    throw new Error(
      'The requested version must be an exact stable SDK release.',
    );
  const registry = registryUrl(npmrc);
  const metadataUrl = new URL(`${registryPackage}/${version}`, registry);
  const release = JSON.parse(await fetchBytes(metadataUrl, fetcher));
  if (
    release?.name !== producer ||
    release.version !== version ||
    typeof release.dist?.integrity !== 'string'
  ) {
    throw new Error(
      'The registry response lacks matching exact SDK release metadata.',
    );
  }
  const validated = await validateRelease(release, fetcher);
  if (validated.diagnostic) throw new Error(validated.diagnostic);
  return validated;
}

const actions = {
  'pin-unverified':
    'Check the Dev MCP data pin and run the explicit catalog refresh before comparing releases.',
  'registry-unverified':
    'Check the configured registry and refresh its metadata or archive before drawing a pin conclusion.',
  incompatible:
    'Check the SDK release export and consumer compatibility before updating the pin.',
  current: 'No pin update is indicated.',
  pending: 'Follow the scheduled Refresh SDK Catalog pull request.',
  investigate:
    'Check the Refresh SDK Catalog workflow and its pull request for a pending, missing or stalled SDK pin update.',
};

async function inspectCandidate(document, candidate, now, fetcher) {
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
    const { diagnostic } = await validateRelease(release, fetcher);
    if (diagnostic)
      return { candidate, age, status: 'incompatible', detail: diagnostic };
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
  if (pin.status !== 'available') {
    return { status: 'pin-unverified', detail: pin.diagnostic };
  }
  const result = {
    locked: pin.pin.releaseVersion,
    requested: pin.pin.requestedVersion,
  };

  let document;
  try {
    const registry = registryUrl(npmrc);
    document = JSON.parse(
      await fetchBytes(new URL(registryPackage, registry), fetcher),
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
    compareVersions(latest, result.locked) < 0 ||
    !document.versions?.[result.locked]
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
        compareVersions(version, result.locked) > 0 &&
        compareVersions(version, latest) < 0,
    )
    .sort((left, right) => compareVersions(right, left));
  const candidates = [latest, ...olderCandidates];
  const inspected = [];
  for (const version of candidates.slice(0, maxCandidates)) {
    const check = await inspectCandidate(document, version, now, fetcher);
    if (check.status === 'compatible') {
      const status =
        version === result.locked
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
    `- Requested version: ${isStableVersion(result.requested) ? result.requested : 'unverified'}`,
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
    const npmrc = readFileSync(new URL('../.npmrc', import.meta.url), 'utf8');
    result = await checkPin({ pin: loadPinnedSdkCatalog(), npmrc });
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
