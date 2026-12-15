import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const SDK_CATALOG_EXPORT =
  '@happyvertical/sdk-mcp/capability-catalog.json';
export const PACKAGED_SDK_CATALOG = 'sdk-capability-catalog.json';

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
export type SdkCatalogInput =
  | { status: 'available'; catalog: SdkCatalog }
  | { status: CatalogError; diagnostic: string };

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

/** Use the bundled pin in a release and the build dependency in a source checkout. */
export function loadSdkCatalog(
  path = process.env.SMRT_SDK_CATALOG_PATH,
): SdkCatalogInput {
  let source: string | URL;
  try {
    source =
      path ??
      (import.meta.url.endsWith('.ts')
        ? new URL(import.meta.resolve(SDK_CATALOG_EXPORT))
        : new URL(PACKAGED_SDK_CATALOG, import.meta.url));
  } catch {
    return {
      status: 'missing',
      diagnostic: 'The SDK catalog export is unavailable.',
    };
  }

  let value: unknown;
  try {
    value = JSON.parse(readFileSync(source, 'utf8'));
  } catch (error) {
    if (record(error).code === 'ENOENT') {
      return {
        status: 'missing',
        diagnostic: 'The SDK catalog file is unavailable.',
      };
    }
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
