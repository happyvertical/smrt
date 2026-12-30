import { isAbsolute, join } from 'node:path';
import type {
  LocalTextProvider,
  ManagedLocalInferenceAvailability,
} from '../local-inference/index.js';
import type { LocalModelFitView } from '../local-llama/fit.js';
import {
  checkManagedLlamaRuntime,
  createOnDemandLlamaProvider,
  LLAMA_MODEL_CATALOG,
  type OnDemandLlamaProvider,
} from '../local-llama/index.js';
import { LLAMA_DARWIN_ARM64_RELEASE } from '../local-llama/pins.js';
import {
  type AvailableMemoryShortfall,
  llamaAvailableMemoryShortfall,
  llamaPackFit,
} from '../local-llama/qualification.js';
import {
  installLlamaRuntime,
  LLAMA_RUNTIME_DIRECTORY,
} from '../local-llama/runtime-install.js';
import {
  createModelBank,
  type ModelBank,
  type ModelBankOptions,
  type ModelPackDisclosure,
  type ModelPackManifest,
} from '../model-bank/index.js';
import { keepAwake, untilComplete } from './unattended.js';

export interface ManagedLocalModelPlan {
  label: string;
  expectedBytes: number;
}

export type { LocalModelFitView } from '../local-llama/fit.js';

/** One pack's bank view plus the hardware numbers disclosed beside it. */
export interface ManagedLocalModelPackStatus {
  availability: ManagedLocalInferenceAvailability;
  disclosure: ModelPackDisclosure & { fit?: LocalModelFitView };
}

/** A second download was requested while another pack is transferring. */
export class ManagedModelBusyError extends Error {
  readonly code = 'download_in_progress';
  constructor() {
    super('Another managed model is already downloading.');
  }
}

export interface DesktopManagedLocalModel {
  readonly planned?: ManagedLocalModelPlan;
  /**
   * @deprecated Ignored. No allowlist gates the offer any more; the fit
   * estimate does, and `qualification-required` is never emitted.
   */
  qualificationBlocked?(targetId?: string): boolean;
  /** Without a target, the default (first) pack. */
  status(targetId?: string): Promise<ManagedLocalInferenceAvailability>;
  /** Every curated pack. Absent on single-pack controls. */
  list?(): Promise<ManagedLocalModelPackStatus[]>;
  /** The pack currently transferring, if any. At most one at a time. */
  activeDownload?(): string | undefined;
  /**
   * Synchronously claims the single download slot for a pack, before any
   * await, so two requests cannot both pass a busy check. Throws
   * `ManagedModelBusyError` when another pack holds it. Returns a release
   * that frees the claim; `install` converts it into the running transfer.
   */
  reserveDownload?(targetId: string): () => void;
  acknowledgeLicense(
    targetId: string,
    revision: string,
    licenseId: string,
  ): Promise<void>;
  install(
    targetId: string,
    revision: string,
    licenseId: string,
  ): Promise<ManagedLocalInferenceAvailability>;
  cancel(targetId: string, revision: string): Promise<boolean>;
  activate(
    targetId: string,
    revision: string,
  ): Promise<ManagedLocalInferenceAvailability>;
  selected(
    targetId: string,
    revision: string,
  ): Promise<LocalTextProvider | null>;
  /**
   * Free the running model's memory, once an answer in progress has ended.
   * The control keeps working and the next question starts the model again.
   * `keep` names a pack to leave running. Absent on older controls.
   */
  unload?(keep?: string): Promise<void>;
  /** Shut the control down for good, ending any answer in progress. */
  stop(): Promise<void>;
}

// States in which the owner is offered a download (or its retry).
const OFFER_STATES = new Set<string>([
  'license-required',
  'not-installed',
  'cancelled',
  'failed',
]);

export interface ManagedLocalModelPackBinding {
  pack: ModelPackManifest;
  provider: OnDemandLlamaProvider;
}

/** Internal composition seam for the packaged bank and disposable transport fixtures. */
export function managedLocalModelControl(options: {
  /** Single-pack form. Equivalent to `packs: [{ pack, provider }]`. */
  pack?: ModelPackManifest;
  provider?: OnDemandLlamaProvider;
  /** Every curated pack with its own runtime. The first is the default. */
  packs?: readonly ManagedLocalModelPackBinding[];
  bank(): Promise<ModelBank>;
  /** Called while a download runs; the result ends it. */
  keepAwake?(): () => void;
  planned?: ManagedLocalModelPlan;
  /** Read-only fit figures disclosed beside a pack; never part of an offer. */
  fit?(
    targetId: string,
    disk: ModelPackDisclosure['disk'],
  ): LocalModelFitView | undefined;
  /**
   * Why a machine that fits the pack cannot take it on right now
   * (`insufficient-memory` or `memory-unreadable`), else `undefined`.
   * Withholds a download offer; an installed or running pack is never
   * flipped by it (the runtime applies the floor again at start).
   */
  availableMemoryShortfall?(
    targetId: string,
  ): AvailableMemoryShortfall | undefined;
}): DesktopManagedLocalModel {
  const entries =
    options.packs ??
    (options.pack && options.provider
      ? [{ pack: options.pack, provider: options.provider }]
      : []);
  if (!entries.length) throw new Error('No managed model packs.');
  const bindings = new Map(
    entries.map((entry) => [entry.pack.target.id, entry]),
  );
  const defaultId = entries[0].pack.target.id;
  const checking = new Map<
    string,
    Promise<ManagedLocalInferenceAvailability>
  >();
  // At most one transfer at a time; keyed by the pack that owns it.
  const installs = new Map<string, Promise<unknown>>();
  // Packs that have claimed the slot but not yet started their transfer, with
  // how many requests hold each: one requester releasing must not free the
  // slot another requester for the same pack still relies on.
  const reserved = new Map<string, number>();
  const bound = new Map<string, LocalTextProvider>();
  let running: string | undefined;
  let stopping: Promise<void> | undefined;
  const entry = (targetId: string) => {
    const found = bindings.get(targetId);
    if (!found) throw new Error('Managed model selection changed.');
    return found;
  };
  const offerGate = (
    current: ManagedLocalInferenceAvailability,
  ): ManagedLocalInferenceAvailability => {
    if (!options.availableMemoryShortfall) return current;
    if (!OFFER_STATES.has(current.readiness.state)) return current;
    let reason: AvailableMemoryShortfall | undefined;
    try {
      reason = options.availableMemoryShortfall(current.target.id);
    } catch {
      reason = 'memory-unreadable';
    }
    return reason
      ? { ...current, readiness: { state: 'unavailable', reason } }
      : current;
  };
  const status = (targetId: string = defaultId) => {
    if (stopping)
      return Promise.reject(new Error('Managed model unavailable.'));
    entry(targetId);
    let pending = checking.get(targetId);
    if (!pending) {
      pending = options
        .bank()
        .then(async (bank) => offerGate(await bank.status(targetId)))
        .finally(() => {
          checking.delete(targetId);
        });
      checking.set(targetId, pending);
    }
    return pending;
  };
  const requirePack = (
    targetId: string,
    revision: string,
    licenseId?: string,
  ) => {
    const { pack } = entry(targetId);
    if (
      stopping ||
      revision !== pack.revision ||
      (licenseId !== undefined && licenseId !== pack.license.id)
    ) {
      throw new Error('Managed model selection changed.');
    }
    return pack;
  };
  // One model allocation per sidecar: leaving a pack stops its worker, but only
  // after the answers it is giving. Changes of pack happen one at a time.
  const answering = new Set<Promise<unknown>>();
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = turn.then(work);
    turn = next.catch(() => {});
    return next;
  };
  const leave = async () => {
    const prior = running;
    if (!prior) return;
    await Promise.allSettled(answering);
    running = undefined;
    await entry(prior).provider.stop();
  };
  const claim = (targetId: string) =>
    inTurn(async () => {
      if (running !== targetId) await leave();
      running = targetId;
    });
  /** Answer on this pack. Later changes of pack wait until it has ended. */
  const answer = <T>(targetId: string, run: () => Promise<T>): Promise<T> =>
    inTurn(async () => {
      if (running !== targetId) await leave();
      running = targetId;
      const reply = run();
      answering.add(reply);
      const ended = () => answering.delete(reply);
      reply.then(ended, ended);
      // Wrapped, so that the turn ends now and not with the answer.
      return { reply };
    }).then(({ reply }) => reply);
  const activate = async (targetId: string, revision: string) => {
    requirePack(targetId, revision);
    const current = await status(targetId);
    if (current.readiness.state !== 'ready') return current;
    const runtime = await entry(targetId).provider.status();
    requirePack(targetId, revision);
    return runtime.readiness.state === 'ready'
      ? current
      : { ...current, readiness: runtime.readiness };
  };
  const boundProvider = (targetId: string): LocalTextProvider => {
    let provider = bound.get(targetId);
    if (!provider) {
      const { pack, provider: runtime } = entry(targetId);
      provider = {
        target: runtime.target,
        get vision() {
          return runtime.vision === true;
        },
        status: () => runtime.status(),
        async complete(input) {
          requirePack(targetId, pack.revision);
          return answer(targetId, async () => {
            requirePack(targetId, pack.revision);
            input.signal?.throwIfAborted();
            return runtime.complete(input);
          });
        },
        contextTokens: () => runtime.contextTokens?.(),
        async chat(input) {
          requirePack(targetId, pack.revision);
          return answer(targetId, async () => {
            requirePack(targetId, pack.revision);
            input.signal?.throwIfAborted();
            return runtime.chat(input);
          });
        },
      };
      bound.set(targetId, provider);
    }
    return provider;
  };
  const fitFor = (targetId: string, disk: ModelPackDisclosure['disk']) => {
    try {
      return options.fit?.(targetId, disk);
    } catch {
      return undefined;
    }
  };
  return {
    planned: options.planned,
    status,
    async list() {
      const bank = await options.bank();
      return Promise.all(
        [...bindings.keys()].map(async (targetId) => {
          const disclosure = await bank.disclose(targetId);
          const fit = fitFor(targetId, disclosure.disk);
          return {
            availability: await status(targetId),
            disclosure: fit ? { ...disclosure, fit } : disclosure,
          };
        }),
      );
    },
    activeDownload: () =>
      installs.keys().next().value ?? reserved.keys().next().value,
    reserveDownload(targetId) {
      if (stopping) throw new Error('Managed model unavailable.');
      entry(targetId);
      if (installs.has(targetId)) return () => {};
      if (!reserved.has(targetId) && (installs.size || reserved.size))
        throw new ManagedModelBusyError();
      reserved.set(targetId, (reserved.get(targetId) ?? 0) + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const count = reserved.get(targetId);
        if (count === undefined) return;
        if (count > 1) reserved.set(targetId, count - 1);
        else reserved.delete(targetId);
      };
    },
    async acknowledgeLicense(targetId, revision, licenseId) {
      const bank = await options.bank();
      requirePack(targetId, revision, licenseId);
      await bank.acknowledgeLicense(targetId, revision);
    },
    async install(targetId, revision, licenseId) {
      const bank = await options.bank();
      requirePack(targetId, revision, licenseId);
      if (!installs.has(targetId)) {
        // The route already refuses a stale offer; this keeps the floor for
        // any other caller of install.
        const current = await status(targetId);
        if (
          current.readiness.state === 'unavailable' &&
          (current.readiness.reason === 'insufficient-memory' ||
            current.readiness.reason === 'memory-unreadable')
        )
          return current;
        requirePack(targetId, revision, licenseId);
      }
      if (!installs.has(targetId)) {
        if (installs.size || [...reserved.keys()].some((id) => id !== targetId))
          throw new ManagedModelBusyError();
        const rest = options.keepAwake?.();
        const started = bank.install(targetId).finally(() => {
          installs.delete(targetId);
          rest?.();
        });
        installs.set(targetId, started);
        // The bank owns transfer lifetime and reports failures through status.
        // A disconnected browser never aborts an explicitly authorized download.
        void started.catch(() => {});
      }
      return status(targetId);
    },
    async cancel(targetId, revision) {
      const bank = await options.bank();
      requirePack(targetId, revision);
      return bank.cancel(targetId);
    },
    activate,
    async selected(targetId, revision) {
      try {
        if ((await activate(targetId, revision)).readiness.state !== 'ready')
          return null;
        // While another pack is answering, the first question changes packs.
        if (!answering.size) await claim(targetId);
        return boundProvider(targetId);
      } catch {
        return null;
      }
    },
    unload: (keep) =>
      inTurn(async () => {
        if (!stopping && running !== keep) await leave();
      }),
    stop() {
      if (!stopping) {
        // Outstanding reservations die with the control: nothing may start a
        // transfer after stop, and a late release then has nothing to free.
        reserved.clear();
      }
      stopping ??= Promise.resolve().then(async () => {
        const errors: unknown[] = [];
        try {
          if (installs.size) {
            const bank = await options.bank();
            await Promise.allSettled(
              [...installs.keys()].map((targetId) => bank.cancel(targetId)),
            );
            await Promise.allSettled([...installs.values()]);
          }
        } catch (error) {
          errors.push(error);
        }
        const stops = await Promise.allSettled(
          entries.map((item) => item.provider.stop()),
        );
        for (const result of stops)
          if (result.status === 'rejected') errors.push(result.reason);
        if (errors.length) throw errors[0];
      });
      return stopping;
    },
  };
}

// The packaged entry and generated server can have separate module instances.
const slot = Symbol.for('@happyvertical/smrt-desktop/managed-local-model');
const planSlot = Symbol.for(
  '@happyvertical/smrt-desktop/managed-local-model-plan',
);
const registry = globalThis as Record<
  symbol,
  DesktopManagedLocalModel | undefined
>;
const plans = globalThis as Record<symbol, ManagedLocalModelPlan | undefined>;

export function desktopManagedLocalModel(): DesktopManagedLocalModel | null {
  return registry[slot] ?? null;
}

export function desktopManagedLocalModelPlan():
  | ManagedLocalModelPlan
  | undefined {
  return plans[planSlot];
}

/** Optional product information, including for a browser without a control. */
export function registerDesktopManagedLocalModelPlan(
  plan: ManagedLocalModelPlan,
): void {
  if (
    !plan.label.trim() ||
    plan.label.length > 120 ||
    !Number.isSafeInteger(plan.expectedBytes) ||
    plan.expectedBytes < 1
  ) {
    throw new Error('Invalid managed model plan.');
  }
  plans[planSlot] = Object.freeze({
    label: plan.label,
    expectedBytes: plan.expectedBytes,
  });
}

/** Called by the trusted product entry after desktop profile selection. */
export function registerPackagedDesktopManagedLocalModel(
  options: Pick<
    ModelBankOptions,
    'downloadFile' | 'isDownloadIntegrityError'
  > & {
    planned?: ManagedLocalModelPlan;
  },
): DesktopManagedLocalModel | null {
  if (options.planned) registerDesktopManagedLocalModelPlan(options.planned);
  const dataRoot = process.env.SMRT_DATA_DIR;
  // Reserved wrapper signals designate the privileged sidecar. They do not
  // attest code signing; the product entry and the same OS user are trusted.
  if (
    process.env.SMRT_DESKTOP_KEYCHAIN !== '1' ||
    !process.env.SMRT_DESKTOP_OWNER_LINK_SECRET ||
    !dataRoot ||
    !isAbsolute(dataRoot)
  )
    return null;
  if (registry[slot])
    throw new Error('Managed model control is already registered.');
  const binaryDirectory = join(dataRoot, LLAMA_RUNTIME_DIRECTORY);
  const release = LLAMA_DARWIN_ARM64_RELEASE;
  const downloadFile = untilComplete(options.downloadFile);
  let opening: Promise<ModelBank> | undefined;
  const bank = () => {
    opening ??= createModelBank({
      dataRoot,
      catalog: LLAMA_MODEL_CATALOG,
      // A missing runtime does not withhold the offer: the install fetches
      // the pinned archive first, through the same verified adapter.
      checkRuntime: ({ target }) =>
        checkManagedLlamaRuntime(
          binaryDirectory,
          { modelId: target.id },
          { acquirable: true },
        ),
      prerequisite: {
        label: release.label,
        license: release.license,
        expectedBytes: release.bytes,
        // The archive, then the pinned files staged beside the runtime.
        requiredDiskBytes: release.bytes + release.maxExtractedBytes,
        install: ({ signal, onProgress }) =>
          installLlamaRuntime({
            dataRoot,
            pin: release,
            downloadFile,
            isDownloadIntegrityError: options.isDownloadIntegrityError,
            signal,
            onProgress,
          }),
      },
      downloadFile,
      isDownloadIntegrityError: options.isDownloadIntegrityError,
    }).catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
    return opening;
  };
  const packs = LLAMA_MODEL_CATALOG.packs.map((pack) => ({
    pack,
    provider: createOnDemandLlamaProvider({
      binaryDirectory,
      modelId: pack.target.id,
      bank: {
        resolveInstalled: async (...args) =>
          (await bank()).resolveInstalled(...args),
      },
    }),
  }));
  const model = managedLocalModelControl({
    packs,
    bank,
    keepAwake,
    planned: options.planned,
    fit: (targetId, disk) => {
      const pack = packs.find((item) => item.pack.target.id === targetId)?.pack;
      return pack ? llamaPackFit(pack, disk) : undefined;
    },
    availableMemoryShortfall: (targetId) => {
      const pack = packs.find((item) => item.pack.target.id === targetId)?.pack;
      return pack ? llamaAvailableMemoryShortfall(pack) : 'memory-unreadable';
    },
  });
  const control: DesktopManagedLocalModel = {
    ...model,
    async stop() {
      try {
        await model.stop();
      } finally {
        if (registry[slot] === control) delete registry[slot];
      }
    },
  };
  registry[slot] = control;
  return control;
}
