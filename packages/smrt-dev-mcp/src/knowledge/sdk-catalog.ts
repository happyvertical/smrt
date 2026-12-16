import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const SDK_CATALOG_PRODUCER = '@happyvertical/sdk-mcp';
export const SDK_CATALOG_EXPORT = `${SDK_CATALOG_PRODUCER}/capability-catalog.json`;
export const PACKAGED_SDK_CATALOG = 'sdk-capability-catalog.json';
const PINNED_CATALOG_DIRECTORY = './sdk-catalog-data/';
const STABLE_VERSION =
  /^(?:0|[1-9]\d{0,14})\.(?:0|[1-9]\d{0,14})\.(?:0|[1-9]\d{0,14})$/;
const ARCHIVE_REGISTRIES = [
  'https://npm.happyvertical.com/',
  'https://registry.npmjs.org/',
];

export interface SdkCatalogPin {
  schemaVersion: 1;
  requestedVersion: string;
  packageName: typeof SDK_CATALOG_PRODUCER;
  releaseVersion: string;
  revision: string;
  archiveUrl: string;
  archiveIntegrity: string;
  contentSha256: string;
  catalogDigest: string;
}

export interface SdkBinding {
  packageName: string;
  importPath: string;
  symbol: string;
  member?: string;
  memberAccess?: 'awaited-factory-result' | 'class-instance';
}

export interface SdkCapability {
  id: string;
  title: string;
  aliases: string[];
  effects: string[];
  binding: SdkBinding;
  example: { id: string; url: string };
}

export interface SdkCatalog {
  schemaVersion: 1;
  release: { packageName: string; version: string; revision: string };
  digest: string;
  coverage: {
    inventory: 'complete' | 'partial';
    intents: 'complete' | 'partial';
  };
  packages: {
    name: string;
    version: string;
    description: string;
    exportPaths: string[];
    docsUrl: string;
  }[];
  capabilities: SdkCapability[];
  verifiedAbsences: {
    id: string;
    packageName: string;
    aliases: string[];
    reason: string;
    evidenceUrl: string;
  }[];
}

type CatalogError = 'missing' | 'unsupported-schema' | 'corrupt';
type CatalogFailure = { status: CatalogError; diagnostic: string };
type CatalogAvailable = { status: 'available'; catalog: SdkCatalog };
export type SdkCatalogInput = CatalogAvailable | CatalogFailure;
type PinnedSdkCatalogInput =
  | (CatalogAvailable & { bytes: Buffer; pin: SdkCatalogPin })
  | CatalogFailure;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isText);
const isHttps = (value: unknown) =>
  typeof value === 'string' &&
  URL.canParse(value) &&
  new URL(value).protocol === 'https:';
const isCoverage = (value: unknown) =>
  value === 'complete' || value === 'partial';
const isSdkName = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^@happyvertical\/(?!smrt(?:-|$))[a-z0-9][a-z0-9-]*$/.test(value);

function isBinding(value: unknown): value is SdkBinding {
  const binding = record(value);
  return (
    isSdkName(binding.packageName) &&
    isText(binding.importPath) &&
    (binding.importPath === binding.packageName ||
      (binding.importPath.startsWith(binding.packageName + '/') &&
        binding.importPath
          .slice(binding.packageName.length + 1)
          .split('/')
          .every(
            (segment) =>
              /^[\w.-]+$/.test(segment) && segment !== '.' && segment !== '..',
          ))) &&
    isText(binding.symbol) &&
    (binding.member === undefined
      ? binding.memberAccess === undefined
      : isText(binding.member) &&
        (binding.memberAccess === 'awaited-factory-result' ||
          binding.memberAccess === 'class-instance'))
  );
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, entry]) => JSON.stringify(key) + ':' + canonicalJson(entry))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

export function sdkCatalogDigest(payload: Omit<SdkCatalog, 'digest'>): string {
  return (
    'sha256:' +
    createHash('sha256').update(canonicalJson(payload)).digest('hex')
  );
}

function isSdkCatalog(value: unknown): value is SdkCatalog {
  const input = record(value);
  const release = record(input.release);
  const coverage = record(input.coverage);
  if (
    input.schemaVersion !== 1 ||
    release.packageName !== '@happyvertical/sdk-mcp' ||
    !isText(release.version) ||
    !isText(release.revision) ||
    !isCoverage(coverage.inventory) ||
    !isCoverage(coverage.intents) ||
    !Array.isArray(input.packages) ||
    !Array.isArray(input.capabilities) ||
    !Array.isArray(input.verifiedAbsences)
  )
    return false;

  const packages = new Map<string, string[]>();
  for (const value of input.packages) {
    const pkg = record(value);
    if (
      !isSdkName(pkg.name) ||
      !isText(pkg.version) ||
      typeof pkg.description !== 'string' ||
      !isTextList(pkg.exportPaths) ||
      !isHttps(pkg.docsUrl) ||
      packages.has(pkg.name)
    )
      return false;
    packages.set(pkg.name, pkg.exportPaths);
  }
  const ids = new Set<string>();
  for (const value of input.capabilities) {
    const capability = record(value);
    const binding = capability.binding;
    const example = record(capability.example);
    if (
      !isText(capability.id) ||
      ids.has(capability.id) ||
      !isText(capability.title) ||
      !isTextList(capability.aliases) ||
      !isTextList(capability.effects) ||
      !isBinding(binding) ||
      !packages.get(binding.packageName)?.includes(binding.importPath) ||
      !isText(example.id) ||
      !isHttps(example.url)
    )
      return false;
    ids.add(capability.id);
  }
  return input.verifiedAbsences.every((value: unknown) => {
    const absence = record(value);
    return (
      isSdkName(absence.packageName) &&
      packages.has(absence.packageName) &&
      isTextList(absence.aliases) &&
      isText(absence.reason) &&
      isText(absence.id) &&
      isHttps(absence.evidenceUrl)
    );
  });
}

export function parseSdkCatalog(bytes: Buffer): SdkCatalogInput {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    return {
      status: 'corrupt',
      diagnostic: 'The SDK catalog file is unreadable or invalid JSON.',
    };
  }
  const { digest, ...payload } = record(value);
  if (
    typeof payload.schemaVersion === 'number' &&
    payload.schemaVersion !== 1
  ) {
    return {
      status: 'unsupported-schema',
      diagnostic: `Unsupported SDK catalog schema ${payload.schemaVersion}.`,
    };
  }
  if (
    !isSdkCatalog(value) ||
    digest !==
      sdkCatalogDigest(payload as unknown as Omit<SdkCatalog, 'digest'>)
  ) {
    return {
      status: 'corrupt',
      diagnostic: 'The SDK catalog shape or content digest is invalid.',
    };
  }
  return { status: 'available', catalog: value };
}

function isCatalogPin(value: unknown): value is SdkCatalogPin {
  const pin = record(value);
  if (
    pin.schemaVersion !== 1 ||
    pin.packageName !== SDK_CATALOG_PRODUCER ||
    typeof pin.requestedVersion !== 'string' ||
    !STABLE_VERSION.test(pin.requestedVersion) ||
    typeof pin.releaseVersion !== 'string' ||
    !STABLE_VERSION.test(pin.releaseVersion) ||
    typeof pin.revision !== 'string' ||
    !/^[a-f0-9]{40}$/.test(pin.revision) ||
    typeof pin.archiveIntegrity !== 'string' ||
    !/^sha512-[A-Za-z0-9+/]{86}==$/.test(pin.archiveIntegrity) ||
    typeof pin.contentSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(pin.contentSha256) ||
    typeof pin.catalogDigest !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/.test(pin.catalogDigest)
  ) {
    return false;
  }
  const archive = `${SDK_CATALOG_PRODUCER}/-/sdk-mcp-${pin.releaseVersion}.tgz`;
  return ARCHIVE_REGISTRIES.some(
    (registry) => pin.archiveUrl === new URL(archive, registry).href,
  );
}

export function loadPinnedSdkCatalog(
  directory = new URL(PINNED_CATALOG_DIRECTORY, import.meta.url),
): PinnedSdkCatalogInput {
  let pin: unknown;
  let bytes: Buffer;
  try {
    pin = JSON.parse(readFileSync(new URL('pin.json', directory), 'utf8'));
    bytes = readFileSync(new URL('capability-catalog.json', directory));
  } catch (error) {
    return {
      status: record(error).code === 'ENOENT' ? 'missing' : 'corrupt',
      diagnostic: 'The SDK catalog release input is missing or unreadable.',
    };
  }
  if (!isCatalogPin(pin)) {
    return { status: 'corrupt', diagnostic: 'The SDK catalog pin is invalid.' };
  }
  if (pin.requestedVersion !== pin.releaseVersion) {
    return {
      status: 'corrupt',
      diagnostic:
        'The requested SDK catalog version differs from the pinned artifact. Run node scripts/refresh-sdk-catalog.mjs.',
    };
  }
  const input = parseSdkCatalog(bytes);
  if (input.status !== 'available') return input;
  const { catalog } = input;
  if (
    createHash('sha256').update(bytes).digest('hex') !== pin.contentSha256 ||
    catalog.digest !== pin.catalogDigest ||
    catalog.release.packageName !== pin.packageName ||
    catalog.release.version !== pin.releaseVersion ||
    catalog.release.revision !== pin.revision
  ) {
    return {
      status: 'corrupt',
      diagnostic:
        'The SDK catalog content or producer provenance differs from its pin.',
    };
  }
  return { ...input, pin, bytes };
}

/** Use the bundled catalog in a release and the verified data pin in a checkout. */
export function loadSdkCatalog(
  path = process.env.SMRT_SDK_CATALOG_PATH,
): SdkCatalogInput {
  if (path === undefined && import.meta.url.endsWith('.ts')) {
    const input = loadPinnedSdkCatalog();
    return input.status === 'available'
      ? { status: 'available', catalog: input.catalog }
      : input;
  }

  try {
    return parseSdkCatalog(
      readFileSync(path ?? new URL(PACKAGED_SDK_CATALOG, import.meta.url)),
    );
  } catch (error) {
    if (record(error).code === 'ENOENT') {
      return {
        status: 'missing',
        diagnostic: 'The SDK catalog file is unavailable.',
      };
    }
    return {
      status: 'corrupt',
      diagnostic: 'The SDK catalog file is unreadable.',
    };
  }
}

export function summarizeSdkCatalog() {
  const input = loadSdkCatalog();
  if (input.status !== 'available') return input;
  const { catalog } = input;
  return {
    status: input.status,
    release: catalog.release,
    digest: catalog.digest,
    coverage: catalog.coverage,
    packageCount: catalog.packages.length,
    capabilityCount: catalog.capabilities.length,
  };
}
