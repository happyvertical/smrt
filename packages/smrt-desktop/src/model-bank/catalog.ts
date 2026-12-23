import { createHash } from 'node:crypto';
import type { LocalInferenceTarget } from '../local-inference/index.js';

export interface ModelPackFile {
  /** Portable basename. Multi-file runtimes can discover adjacent shards. */
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}

export interface ModelPackManifest {
  target: LocalInferenceTarget & { kind: 'managed' };
  origin: string;
  revision: string;
  license: {
    id: string;
    notice: string;
    /**
     * Page with the licence's full text, for the owner to read. Display only:
     * unlike `notice` it is not part of the installed pack's identity, so
     * correcting it never asks for a new download.
     */
    textUrl?: string;
  };
  requirements: {
    backend: string;
    minimumMemoryBytes: number;
    /** Measured memory per token of context; absent, a generous estimate. */
    contextBytesPerToken?: number;
    platforms?: readonly NodeJS.Platform[];
    architectures?: readonly string[];
  };
  files: readonly ModelPackFile[];
}

export interface ModelBankCatalog {
  version: 1;
  packs: readonly ModelPackManifest[];
}

export interface CuratedPack extends ModelPackManifest {
  binding: string;
  expectedBytes: number;
}

const identifier = /^[a-z0-9][a-z0-9._-]{0,95}$/;
const basename = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/;
const reservedName = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const sha256 = /^[a-f0-9]{64}$/;

function portableName(value: string, pattern: RegExp): boolean {
  return (
    pattern.test(value) && !value.endsWith('.') && !reservedName.test(value)
  );
}

/** The rule for a curated pack's target ID. Every reader of one uses this. */
export function isModelTargetId(value: string): boolean {
  return portableName(value, identifier);
}

function pinnedUrl(value: string): URL {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('Invalid model URL.');
  }
  return url;
}

function isPositiveBytes(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function publicText(value: string, limit: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new Error('Invalid model notice.');
  }
  return value;
}

function curatePack(manifest: ModelPackManifest): CuratedPack {
  const { target, origin, revision, license, requirements, files } = manifest;
  if (
    !isModelTargetId(target.id) ||
    target.kind !== 'managed' ||
    !portableName(revision, identifier) ||
    !identifier.test(requirements.backend) ||
    !isPositiveBytes(requirements.minimumMemoryBytes) ||
    (requirements.contextBytesPerToken !== undefined &&
      !isPositiveBytes(requirements.contextBytesPerToken)) ||
    pinnedUrl(origin).origin !== origin ||
    !files.length
  ) {
    throw new Error('Invalid pack.');
  }

  const names = new Set<string>();
  let expectedBytes = 0;
  const pinnedFiles = files.map(({ name, url, bytes, sha256: digest }) => {
    const canonicalName = name.toLowerCase();
    if (
      !portableName(name, basename) ||
      names.has(canonicalName) ||
      pinnedUrl(url).origin !== origin ||
      !isPositiveBytes(bytes) ||
      !sha256.test(digest)
    ) {
      throw new Error('Invalid pack file.');
    }
    names.add(canonicalName);
    expectedBytes += bytes;
    return { name, url, bytes, sha256: digest };
  });
  if (!isPositiveBytes(expectedBytes)) {
    throw new Error('Invalid pack size.');
  }

  const publicLicense = {
    id: publicText(license.id, 120),
    notice: publicText(license.notice, 64_000),
  };
  // Correcting any file pin or license text changes the acknowledgment identity,
  // even when the publisher revision text remains unchanged.
  // `textUrl` stays out of it: it is a link to the same licence.
  const binding = createHash('sha256')
    .update(JSON.stringify([revision, publicLicense, pinnedFiles]))
    .digest('hex');
  return {
    target: {
      id: target.id,
      label: publicText(target.label, 120),
      kind: 'managed',
    },
    origin,
    revision,
    license: {
      ...publicLicense,
      ...(license.textUrl ? { textUrl: pinnedUrl(license.textUrl).href } : {}),
    },
    requirements: {
      backend: requirements.backend,
      minimumMemoryBytes: requirements.minimumMemoryBytes,
      ...(requirements.contextBytesPerToken
        ? { contextBytesPerToken: requirements.contextBytesPerToken }
        : {}),
      platforms: requirements.platforms && [...requirements.platforms],
      architectures: requirements.architectures && [
        ...requirements.architectures,
      ],
    },
    files: pinnedFiles,
    binding,
    expectedBytes,
  };
}

export function curateCatalog(
  catalog: ModelBankCatalog,
): Map<string, CuratedPack> {
  try {
    if (catalog.version !== 1 || !Array.isArray(catalog.packs)) {
      throw new Error('Invalid catalog.');
    }
    const result = new Map<string, CuratedPack>();
    for (const manifest of catalog.packs) {
      const pack = curatePack(manifest);
      if (result.has(pack.target.id)) throw new Error('Duplicate target.');
      result.set(pack.target.id, pack);
    }
    return result;
  } catch {
    throw new Error('Invalid model bank catalog.');
  }
}
