import { isAbsolute, join } from 'node:path';
import type {
  LocalTextProvider,
  ManagedLocalInferenceAvailability,
} from '../local-inference/index.js';
import {
  checkManagedLlamaRuntime,
  createOnDemandLlamaProvider,
  type OnDemandLlamaProvider,
  QWEN4_MODEL_PACK,
} from '../local-llama/index.js';
import { qualifiedLlamaSettings } from '../local-llama/qualification.js';
import {
  createModelBank,
  type ModelBank,
  type ModelBankOptions,
  type ModelPackManifest,
} from '../model-bank/index.js';

export interface ManagedLocalModelPlan {
  label: string;
  expectedBytes: number;
}

export interface DesktopManagedLocalModel {
  readonly planned?: ManagedLocalModelPlan;
  qualificationBlocked?(): boolean;
  status(): Promise<ManagedLocalInferenceAvailability>;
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
  stop(): Promise<void>;
}

/** Internal composition seam for the packaged bank and disposable transport fixtures. */
export function managedLocalModelControl(options: {
  pack: ModelPackManifest;
  bank(): Promise<ModelBank>;
  provider: OnDemandLlamaProvider;
  planned?: ManagedLocalModelPlan;
  qualificationBlocked?(): boolean;
}): DesktopManagedLocalModel {
  const { pack, provider } = options;
  let checking: Promise<ManagedLocalInferenceAvailability> | undefined;
  let installing: Promise<ManagedLocalInferenceAvailability> | undefined;
  let stopping: Promise<void> | undefined;
  const status = () => {
    if (stopping)
      return Promise.reject(new Error('Managed model unavailable.'));
    checking ??= options
      .bank()
      .then((bank) => bank.status(pack.target.id))
      .finally(() => {
        checking = undefined;
      });
    return checking;
  };
  const requirePack = (
    targetId: string,
    revision: string,
    licenseId?: string,
  ) => {
    if (
      stopping ||
      targetId !== pack.target.id ||
      revision !== pack.revision ||
      (licenseId !== undefined && licenseId !== pack.license.id)
    ) {
      throw new Error('Managed model selection changed.');
    }
  };
  const activate = async (targetId: string, revision: string) => {
    requirePack(targetId, revision);
    const current = await status();
    if (current.readiness.state !== 'ready') return current;
    const runtime = await provider.status();
    requirePack(targetId, revision);
    return runtime.readiness.state === 'ready'
      ? current
      : { ...current, readiness: runtime.readiness };
  };
  const boundProvider: LocalTextProvider = {
    target: provider.target,
    status: () => provider.status(),
    async complete(input) {
      requirePack(pack.target.id, pack.revision);
      return provider.complete(input);
    },
  };
  return {
    planned: options.planned,
    qualificationBlocked: options.qualificationBlocked,
    status,
    async acknowledgeLicense(targetId, revision, licenseId) {
      const bank = await options.bank();
      requirePack(targetId, revision, licenseId);
      await bank.acknowledgeLicense(targetId, revision);
    },
    async install(targetId, revision, licenseId) {
      const bank = await options.bank();
      requirePack(targetId, revision, licenseId);
      installing ??= bank.install(targetId).finally(() => {
        installing = undefined;
      });
      // The bank owns transfer lifetime and reports failures through status.
      // A disconnected browser never aborts an explicitly authorized download.
      void installing.catch(() => {});
      return status();
    },
    async cancel(targetId, revision) {
      const bank = await options.bank();
      requirePack(targetId, revision);
      return bank.cancel(targetId);
    },
    activate,
    async selected(targetId, revision) {
      try {
        return (await activate(targetId, revision)).readiness.state === 'ready'
          ? boundProvider
          : null;
      } catch {
        return null;
      }
    },
    stop() {
      stopping ??= Promise.resolve().then(async () => {
        try {
          if (installing) {
            const bank = await options.bank();
            await bank.cancel(pack.target.id);
            await installing;
          }
        } finally {
          await provider.stop();
        }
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
  const binaryDirectory = join(dataRoot, 'llama-runtime');
  let opening: Promise<ModelBank> | undefined;
  const bank = () => {
    opening ??= createModelBank({
      dataRoot,
      catalog: { version: 1, packs: [QWEN4_MODEL_PACK] },
      checkRuntime: () => checkManagedLlamaRuntime(binaryDirectory),
      downloadFile: options.downloadFile,
      isDownloadIntegrityError: options.isDownloadIntegrityError,
    }).catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
    return opening;
  };
  const provider = createOnDemandLlamaProvider({
    binaryDirectory,
    bank: {
      resolveInstalled: async (...args) =>
        (await bank()).resolveInstalled(...args),
    },
  });
  const model = managedLocalModelControl({
    pack: QWEN4_MODEL_PACK,
    bank,
    provider,
    planned: options.planned,
    qualificationBlocked: () =>
      qualifiedLlamaSettings() === 'runtime-unavailable',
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
