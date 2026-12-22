import { mkdir, realpath, rename, rm, statfs } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type {
  LocalInferenceReadiness,
  LocalInferenceTarget,
  ManagedLocalInferenceAvailability,
} from '../local-inference/index.js';
import {
  type CuratedPack,
  curateCatalog,
  type ModelBankCatalog,
  type ModelPackFile,
  type ModelPackManifest,
} from './catalog.js';
import { directory, requireDirectory, verifyFile } from './storage.js';

export type {
  ModelBankCatalog,
  ModelPackFile,
  ModelPackManifest,
} from './catalog.js';

/** The narrow portion of the verified-download SDK used by the sidecar. */
export interface ModelBankDownload {
  url: string;
  storageRoot: string;
  destination: string;
  expectedBytes: number;
  digest: { algorithm: 'sha256'; encoding: 'hex'; value: string };
  signal: AbortSignal;
  onProgress(progress: { bytesWritten: number }): void;
}

/** Why a prerequisite step failed; the bank reports it as the install result. */
export type ModelBankPrerequisiteFailure =
  | 'integrity-failure'
  | 'transfer-failed'
  | 'runtime-unavailable';

/** Thrown by a prerequisite's `install` to name its failure. */
export class ModelBankPrerequisiteError extends Error {
  constructor(readonly reason: ModelBankPrerequisiteFailure) {
    super('Model prerequisite failed.');
  }
}

/**
 * A step the bank runs inside `install`, before the pack's files, when
 * `checkRuntime` reports `runtime-missing`: for example, fetching the pinned
 * inference runtime. It shares the install's progress, cancellation and
 * terminal state; the owner accepts its licence with the pack's.
 */
export interface ModelBankPrerequisite {
  label: string;
  license: { id: string; notice: string };
  /** Bytes the step downloads. */
  expectedBytes: number;
  /** Disk the step needs while it runs (download plus extraction). */
  requiredDiskBytes: number;
  /**
   * Fetch, verify and promote. Throw `ModelBankPrerequisiteError` to name a
   * failure; anything else is `runtime-unavailable`. Must honour `signal`.
   */
  install(input: {
    target: LocalInferenceTarget;
    signal: AbortSignal;
    onProgress(progress: { bytesWritten: number }): void;
  }): Promise<void>;
}

export interface ModelBankOptions {
  /** Trusted sidecar setting, normally SMRT_DATA_DIR from the desktop wrapper. */
  dataRoot: string;
  catalog: ModelBankCatalog;
  checkRuntime(input: {
    target: LocalInferenceTarget;
    backend: string;
  }): Promise<
    | 'ready'
    | 'unsupported-backend'
    | 'insufficient-memory'
    | 'runtime-unavailable'
    /** Missing but fetchable by `prerequisite`; otherwise `runtime-unavailable`. */
    | 'runtime-missing'
  >;
  /** Fetches a `runtime-missing` runtime inside `install`. */
  prerequisite?: ModelBankPrerequisite;
  downloadFile(input: ModelBankDownload): Promise<unknown>;
  /** Lets the host map its SDK's verified-download integrity error. */
  isDownloadIntegrityError?(error: unknown): boolean;
  /** Defaults to actual platform, architecture and machine memory. */
  hardware?: { platform: NodeJS.Platform; arch: string; memoryBytes: number };
  /** Defaults to filesystem free blocks available to this OS user. */
  availableBytes?(root: string): Promise<bigint>;
}

/**
 * Read-only suitability numbers for one pack. These move with the machine
 * and must never be part of an offer binding. `disk.freeBytes` is the free
 * space now; staged bytes from an earlier attempt are not scanned here.
 */
export interface ModelPackDisclosure {
  memory: { requiredBytes: number; totalBytes: number };
  disk: { requiredBytes: number; freeBytes: number };
  /** Page with the full text of the model's licence, when the pack names one. */
  licenseTextUrl?: string;
}

export interface ModelBank {
  list(): Promise<ManagedLocalInferenceAvailability[]>;
  status(targetId: string): Promise<ManagedLocalInferenceAvailability>;
  /** Hardware numbers for the pack, available before the license is accepted. */
  disclose(targetId: string): Promise<ModelPackDisclosure>;
  acknowledgeLicense(targetId: string, revision: string): Promise<void>;
  /** Joins an already-running install. A new call explicitly retries a failure. */
  install(targetId: string): Promise<ManagedLocalInferenceAvailability>;
  cancel(targetId: string): Promise<boolean>;
  remove(targetId: string): Promise<void>;
  /** Trusted runtime only. Paths stay in manifest order. */
  resolveInstalled(
    targetId: string,
    options?: {
      signal?: AbortSignal;
      expected?: ModelPackManifest;
    },
  ): Promise<readonly string[] | null>;
}

interface ActiveInstall {
  kind: 'install';
  binding: string;
  controller: AbortController;
  committing: boolean;
  progress: NonNullable<LocalInferenceReadiness['progress']>;
  done: Promise<ManagedLocalInferenceAvailability>;
}

interface ActiveRemove {
  kind: 'remove';
}

interface BankState {
  operations: Map<string, ActiveInstall | ActiveRemove>;
  terminal: Map<string, LocalInferenceReadiness>;
  verified: Map<string, string>;
}

// The wrapper enforces one sidecar per app data root. Handles within that
// process share operation guards, including when a host constructs two handles.
const roots = new Map<string, BankState>();

function stateFor(root: string): BankState {
  const existing = roots.get(root);
  if (existing) return existing;
  const state: BankState = {
    operations: new Map(),
    terminal: new Map(),
    verified: new Map(),
  };
  roots.set(root, state);
  return state;
}

async function freeBytes(root: string): Promise<bigint> {
  const disk = await statfs(root, { bigint: true });
  return disk.bavail * disk.bsize;
}

function availability(
  pack: CuratedPack,
  readiness: LocalInferenceReadiness,
  runtime?: ModelBankPrerequisite,
): ManagedLocalInferenceAvailability {
  return {
    target: { ...pack.target },
    model: {
      revision: pack.revision,
      license: { id: pack.license.id, notice: pack.license.notice },
      expectedBytes: pack.expectedBytes,
    },
    ...(runtime
      ? {
          runtime: {
            label: runtime.label,
            license: { ...runtime.license },
            expectedBytes: runtime.expectedBytes,
          },
        }
      : {}),
    readiness: {
      ...readiness,
      ...(readiness.progress && { progress: { ...readiness.progress } }),
    },
  };
}

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

class IntegrityFailure extends Error {}
class TransferFailure extends Error {}
class RuntimeFailure extends Error {}

export async function createModelBank(
  options: ModelBankOptions,
): Promise<ModelBank> {
  const { dataRoot, downloadFile, checkRuntime } = options;
  if (!isAbsolute(dataRoot)) throw new Error('Invalid model bank data root.');
  const packs = curateCatalog(options.catalog);
  let root: string;
  try {
    await mkdir(dataRoot, { mode: 0o700, recursive: true });
    root = await requireDirectory(await realpath(dataRoot), 'model-bank-v1');
  } catch {
    throw new Error('Model bank storage is unavailable.');
  }
  const { operations, terminal, verified } = stateFor(root);
  const hardware = options.hardware ?? {
    platform: process.platform,
    arch: process.arch,
    memoryBytes: totalmem(),
  };
  const availableBytes = options.availableBytes ?? freeBytes;

  function find(targetId: string): CuratedPack {
    const pack = packs.get(targetId);
    if (!pack) throw new Error('Unknown model target.');
    return pack;
  }

  /** `missing`: the runtime is absent and `prerequisite` will fetch it. */
  async function incompatible(
    pack: CuratedPack,
  ): Promise<LocalInferenceReadiness | 'missing' | null> {
    const { platforms, architectures, minimumMemoryBytes, backend } =
      pack.requirements;
    if (platforms && !platforms.includes(hardware.platform)) {
      return { state: 'incompatible', reason: 'unsupported-platform' };
    }
    if (architectures && !architectures.includes(hardware.arch)) {
      return { state: 'incompatible', reason: 'unsupported-hardware' };
    }
    if (hardware.memoryBytes < minimumMemoryBytes) {
      return { state: 'incompatible', reason: 'insufficient-memory' };
    }
    const runtime = await checkRuntime({
      target: { ...pack.target },
      backend,
    }).catch(() => 'runtime-unavailable');
    if (runtime === 'ready') return null;
    if (runtime === 'runtime-missing' && options.prerequisite) return 'missing';
    if (runtime === 'unsupported-backend' || runtime === 'insufficient-memory')
      return { state: 'incompatible', reason: runtime };
    return { state: 'unavailable', reason: 'runtime-unavailable' };
  }

  function packParts(
    pack: CuratedPack,
    area: 'installed' | 'staged' | 'licenses',
  ) {
    return area === 'licenses'
      ? [pack.target.id, area, pack.binding]
      : [pack.target.id, 'data', area, pack.binding];
  }

  async function installedPaths(
    pack: CuratedPack,
    signal?: AbortSignal,
  ): Promise<string[] | null> {
    const installed = await directory(
      root,
      packParts(pack, 'installed'),
      false,
    );
    if (!installed) return null;
    const paths: string[] = [];
    for (const file of pack.files) {
      signal?.throwIfAborted();
      const path = join(installed, file.name);
      if (!(await verifyFile(path, file, verified, signal)))
        throw new IntegrityFailure();
      paths.push(path);
    }
    return paths;
  }

  async function reusableFile(
    path: string,
    file: ModelPackFile,
    cleanup?: AbortSignal,
  ): Promise<boolean> {
    cleanup?.throwIfAborted();
    if (await verifyFile(path, file, verified, cleanup)) return true;
    if (cleanup) {
      cleanup.throwIfAborted();
      await rm(path, { force: true, recursive: true });
    }
    return false;
  }

  async function stagingCapacity(
    pack: CuratedPack,
    cleanup?: AbortSignal,
    /** Further bytes needed first, such as a runtime the install fetches. */
    extraBytes = 0,
  ): Promise<{ enough: boolean; interrupted: boolean }> {
    const stage = await directory(root, packParts(pack, 'staged'), false);
    const payload = stage && (await directory(stage, ['payload'], false));
    const downloads = stage && (await directory(stage, ['downloads'], false));
    let retained = 0n;
    let interrupted = false;
    for (const file of pack.files) {
      if (
        payload &&
        (await reusableFile(join(payload, file.name), file, cleanup))
      ) {
        retained += BigInt(file.bytes);
        continue;
      }
      const download =
        downloads && (await directory(downloads, [file.name], false));
      if (!download) continue;
      interrupted = true;
      if (await reusableFile(join(download, file.name), file, cleanup)) {
        retained += BigInt(file.bytes);
      }
    }
    // Only complete verified files save known capacity. Opaque transport
    // partials can resume, but a revalidation or server response may reset them.
    cleanup?.throwIfAborted();
    const free = await availableBytes(root);
    return {
      enough:
        free > 0n &&
        free + retained >= BigInt(pack.expectedBytes) + BigInt(extraBytes),
      interrupted: interrupted || retained > 0n,
    };
  }

  /**
   * Readiness, and whether the install will fetch a missing runtime first
   * (`missing`). An installed pack whose runtime is missing is
   * `not-installed` with reason `runtime-unavailable`: the install fetches
   * only the runtime.
   */
  async function assess(
    pack: CuratedPack,
    inspectOperations: boolean,
    signal?: AbortSignal,
  ): Promise<{ readiness: LocalInferenceReadiness; missing: boolean }> {
    const active = operations.get(pack.target.id);
    if (
      inspectOperations &&
      active?.kind === 'install' &&
      active.binding === pack.binding
    ) {
      return {
        readiness: { state: 'installing', progress: { ...active.progress } },
        missing: false,
      };
    }
    if (active?.kind === 'remove')
      return { readiness: { state: 'unavailable' }, missing: false };

    let missing = false;
    const result = (readiness: LocalInferenceReadiness) => ({
      readiness,
      missing,
    });
    try {
      const blocked = await incompatible(pack);
      if (blocked && blocked !== 'missing') return result(blocked);
      missing = blocked === 'missing';
      const acknowledged = await directory(
        root,
        packParts(pack, 'licenses'),
        false,
      );
      if (!acknowledged)
        return result({
          state: 'license-required',
          reason: 'license-required',
        });
      if (await installedPaths(pack, signal))
        return result(
          missing
            ? { state: 'not-installed', reason: 'runtime-unavailable' }
            : { state: 'ready' },
        );
      if (!inspectOperations) return result({ state: 'not-installed' });
      const last = terminal.get(`${pack.target.id}/${pack.binding}`);
      if (last) return result(last);
      const { enough, interrupted } = await stagingCapacity(
        pack,
        undefined,
        missing ? (options.prerequisite?.requiredDiskBytes ?? 0) : 0,
      );
      if (!enough)
        return result({
          state: 'insufficient-disk',
          reason: 'insufficient-disk',
        });
      return result(
        interrupted
          ? { state: 'not-installed', reason: 'interrupted' }
          : { state: 'not-installed' },
      );
    } catch (error) {
      signal?.throwIfAborted();
      return result({
        state: 'failed',
        reason:
          error instanceof IntegrityFailure
            ? 'integrity-failure'
            : 'storage-unavailable',
      });
    }
  }

  async function readiness(
    pack: CuratedPack,
    inspectOperations: boolean,
    signal?: AbortSignal,
  ): Promise<LocalInferenceReadiness> {
    return (await assess(pack, inspectOperations, signal)).readiness;
  }

  async function status(
    targetId: string,
  ): Promise<ManagedLocalInferenceAvailability> {
    const pack = find(targetId);
    const { readiness: current, missing } = await assess(pack, true);
    return availability(
      pack,
      current,
      missing ? options.prerequisite : undefined,
    );
  }

  async function disclose(targetId: string): Promise<ModelPackDisclosure> {
    const pack = find(targetId);
    let runtimeBytes = 0;
    try {
      if ((await incompatible(pack)) === 'missing')
        runtimeBytes = options.prerequisite?.requiredDiskBytes ?? 0;
    } catch {
      // The status names a failed runtime check; disclosure stays numeric.
    }
    let free = 0n;
    try {
      free = await availableBytes(root);
    } catch {
      // Unknown free space is disclosed as none rather than failing the list.
    }
    const clamp = (value: bigint) =>
      Number(value < 0n ? 0n : value > MAX_SAFE ? MAX_SAFE : value);
    return {
      memory: {
        requiredBytes: pack.requirements.minimumMemoryBytes,
        totalBytes: hardware.memoryBytes,
      },
      disk: {
        requiredBytes: pack.expectedBytes + runtimeBytes,
        freeBytes: clamp(free),
      },
      ...(pack.license.textUrl ? { licenseTextUrl: pack.license.textUrl } : {}),
    };
  }

  async function installPack(
    pack: CuratedPack,
    operation: ActiveInstall,
  ): Promise<LocalInferenceReadiness> {
    const { signal } = operation.controller;
    const assessed = await assess(pack, false, signal);
    const initial = assessed.readiness;
    signal.throwIfAborted();
    const repair = initial.reason === 'integrity-failure';
    if (initial.state !== 'not-installed' && !repair) return initial;
    const { progress } = operation;
    const prerequisite = assessed.missing ? options.prerequisite : undefined;
    const runtimeBytes = prerequisite?.expectedBytes ?? 0;
    progress.expectedBytes = pack.expectedBytes + runtimeBytes;
    if (prerequisite) {
      // An installed pack whose runtime is missing fetches only the runtime.
      const packInstalled =
        !repair &&
        initial.reason === 'runtime-unavailable' &&
        !!(await installedPaths(pack, signal).catch(() => null));
      const { enough } = packInstalled
        ? {
            enough:
              (await availableBytes(root)) >=
              BigInt(prerequisite.requiredDiskBytes),
          }
        : await stagingCapacity(pack, signal, prerequisite.requiredDiskBytes);
      signal.throwIfAborted();
      if (!enough) {
        return { state: 'insufficient-disk', reason: 'insufficient-disk' };
      }
      progress.phase = 'runtime';
      progress.bytesWritten = 0;
      try {
        await prerequisite.install({
          target: { ...pack.target },
          signal,
          onProgress({ bytesWritten }) {
            if (
              Number.isSafeInteger(bytesWritten) &&
              bytesWritten >= 0 &&
              bytesWritten <= runtimeBytes
            )
              progress.bytesWritten = bytesWritten;
          },
        });
      } catch (error) {
        signal.throwIfAborted();
        const reason =
          error instanceof ModelBankPrerequisiteError
            ? error.reason
            : 'runtime-unavailable';
        if (reason === 'integrity-failure') throw new IntegrityFailure();
        if (reason === 'transfer-failed') throw new TransferFailure();
        throw new RuntimeFailure();
      }
      signal.throwIfAborted();
      // Installed runtime files must now pass the host's own check.
      if ((await incompatible(pack)) !== null) throw new RuntimeFailure();
      progress.bytesWritten = runtimeBytes;
      if (packInstalled) return { state: 'ready' };
    }
    if (repair) {
      const damaged = await directory(
        root,
        packParts(pack, 'installed'),
        false,
      );
      if (damaged) await rm(damaged, { force: true, recursive: true });
    }
    const { enough } = await stagingCapacity(pack, signal);
    signal.throwIfAborted();
    if (!enough) {
      return { state: 'insufficient-disk', reason: 'insufficient-disk' };
    }
    const stage = await requireDirectory(root, ...packParts(pack, 'staged'));
    const payload = await requireDirectory(stage, 'payload');
    let verifiedBytes = runtimeBytes;
    for (const file of pack.files) {
      signal.throwIfAborted();
      const stagedPath = join(payload, file.name);
      progress.phase = 'verifying';
      if (!(await verifyFile(stagedPath, file, verified, signal))) {
        const storageRoot = await requireDirectory(
          stage,
          'downloads',
          file.name,
        );
        const downloaded = join(storageRoot, file.name);
        if (!(await verifyFile(downloaded, file, verified, signal))) {
          progress.phase = 'downloading';
          try {
            await downloadFile({
              url: file.url,
              storageRoot,
              destination: file.name,
              expectedBytes: file.bytes,
              digest: {
                algorithm: 'sha256',
                encoding: 'hex',
                value: file.sha256,
              },
              signal,
              onProgress({ bytesWritten }) {
                if (
                  Number.isSafeInteger(bytesWritten) &&
                  bytesWritten >= 0 &&
                  bytesWritten <= file.bytes
                ) {
                  operation.progress.bytesWritten =
                    verifiedBytes + bytesWritten;
                }
              },
            });
          } catch (error) {
            if (options.isDownloadIntegrityError?.(error))
              throw new IntegrityFailure();
            throw new TransferFailure();
          }
          signal.throwIfAborted();
          progress.phase = 'verifying';
          if (!(await verifyFile(downloaded, file, verified, signal))) {
            await rm(storageRoot, { force: true, recursive: true });
            throw new IntegrityFailure();
          }
        }
        await rm(stagedPath, { force: true, recursive: true });
        await rename(downloaded, stagedPath);
        await rm(storageRoot, { force: true, recursive: true });
        verified.delete(downloaded);
      }
      verifiedBytes += file.bytes;
      operation.progress.bytesWritten = verifiedBytes;
    }
    const installed = await requireDirectory(
      root,
      pack.target.id,
      'data',
      'installed',
    );
    const destination = join(installed, pack.binding);
    signal.throwIfAborted();
    // Promotion never exposes a directory with a subset of verified shards.
    operation.committing = true;
    await rename(payload, destination);
    return { state: 'ready' };
  }

  async function install(
    targetId: string,
  ): Promise<ManagedLocalInferenceAvailability> {
    const pack = find(targetId);
    const active = operations.get(targetId);
    if (active) {
      if (active.kind === 'install' && active.binding === pack.binding)
        return active.done;
      throw new Error('Model target is busy.');
    }
    const bindingKey = `${targetId}/${pack.binding}`;
    terminal.delete(bindingKey);
    const controller = new AbortController();
    const operation: ActiveInstall = {
      kind: 'install',
      binding: pack.binding,
      controller,
      committing: false,
      progress: {
        bytesWritten: 0,
        expectedBytes: pack.expectedBytes,
        phase: 'verifying',
      },
      // Start on the next microtask, after the guard is registered.
      done: Promise.resolve().then(async () => {
        try {
          const result = await installPack(pack, operation);
          // Cancellation is accepted until promotion begins or this result is published.
          controller.signal.throwIfAborted();
          return availability(pack, result);
        } catch (error) {
          const result: LocalInferenceReadiness = controller.signal.aborted
            ? { state: 'cancelled' }
            : {
                state: 'failed',
                reason:
                  error instanceof IntegrityFailure
                    ? 'integrity-failure'
                    : error instanceof TransferFailure
                      ? 'transfer-failed'
                      : error instanceof RuntimeFailure
                        ? 'runtime-unavailable'
                        : 'storage-unavailable',
              };
          terminal.set(bindingKey, result);
          return availability(pack, result);
        } finally {
          operations.delete(targetId);
        }
      }),
    };
    operations.set(targetId, operation);
    return operation.done;
  }

  return {
    list: () => Promise.all([...packs.keys()].map(status)),
    status,
    disclose,
    async acknowledgeLicense(targetId, revision) {
      const pack = find(targetId);
      if (revision !== pack.revision)
        throw new Error('Unknown model revision.');
      try {
        await requireDirectory(root, ...packParts(pack, 'licenses'));
      } catch {
        throw new Error('Model bank storage is unavailable.');
      }
    },
    install,
    async cancel(targetId) {
      const pack = find(targetId);
      const active = operations.get(targetId);
      if (
        active?.kind !== 'install' ||
        active.binding !== pack.binding ||
        active.committing
      )
        return false;
      active.controller.abort();
      return true;
    },
    async remove(targetId) {
      find(targetId);
      if (operations.has(targetId)) throw new Error('Model target is busy.');
      operations.set(targetId, { kind: 'remove' });
      try {
        const targetPath = await directory(root, [targetId], false);
        if (targetPath) {
          const retiring = join(targetPath, 'retiring');
          await rm(retiring, { force: true, recursive: true });
          const data = await directory(targetPath, ['data'], false);
          if (data) {
            // Rename out of the active bank before unlinking any shards.
            await rename(data, retiring);
            await rm(retiring, { force: true, recursive: true });
          }
        }
        for (const key of terminal.keys()) {
          if (key.startsWith(`${targetId}/`)) terminal.delete(key);
        }
      } catch {
        throw new Error('Model bank storage is unavailable.');
      } finally {
        operations.delete(targetId);
      }
    },
    async resolveInstalled(targetId, { signal, expected } = {}) {
      const pack = find(targetId);
      signal?.throwIfAborted();
      if (expected) {
        const pinned = curateCatalog({ version: 1, packs: [expected] }).get(
          targetId,
        );
        if (pinned?.binding !== pack.binding) return null;
      }
      if (operations.get(targetId)?.kind === 'remove') return null;
      try {
        if (await incompatible(pack)) return null;
        if (!(await directory(root, packParts(pack, 'licenses'), false)))
          return null;
        return await installedPaths(pack, signal);
      } catch {
        signal?.throwIfAborted();
        return null;
      }
    },
  };
}
