/** Opt-in, trusted Node sidecar only. */
import { bindManagedInference } from '@happyvertical/smrt-desktop/local-llama';
import { registerPackagedDesktopManagedLocalModel as registerPackaged } from '@happyvertical/smrt-desktop/managed-local-model';

export {
  type AcquireIdleSleepInhibition,
  DEFAULT_LLAMA_MODEL_PACK,
  LLAMA_DARWIN_ARM64_RELEASE,
  LLAMA_MODEL_CATALOG,
  type LlamaAccelerator,
  type LlamaModelId,
  type ManagedLlamaOptions,
  type ManagedLlamaProvider,
  type ManagedLlamaSelection,
  type OnDemandLlamaProvider,
  QWEN4_MODEL_PACK,
  QWEN35_9B_MODEL_PACK,
  QWEN35_27B_MODEL_PACK,
  QWEN35_MODEL_PACK,
  withIdleSleepInhibition,
} from '@happyvertical/smrt-desktop/local-llama';
export {
  type ModelBank,
  type ModelBankCatalog,
  type ModelBankDownload,
  type ModelBankOptions,
  type ModelBankPrerequisite,
  ModelBankPrerequisiteError,
  type ModelBankPrerequisiteFailure,
  type ModelPackDisclosure,
  type ModelPackFile,
  type ModelPackManifest,
} from '@happyvertical/smrt-desktop/model-bank';

export const {
  checkManagedLlamaRuntime,
  createManagedLlamaProvider,
  createModelBank,
  createOnDemandLlamaProvider,
} = bindManagedInference('darwin');

export {
  type DesktopManagedLocalModel,
  desktopManagedLocalModel,
  type ManagedLocalModelPlan,
  mountManagedLocalModelRoutes,
  type PackBlockedReason,
  packBlockedFor,
  registerDesktopManagedLocalModelPlan,
} from '@happyvertical/smrt-desktop/managed-local-model';

/** The packaged downloader pins the Darwin arm64 release. */
export const registerPackagedDesktopManagedLocalModel: typeof registerPackaged =
  (options) =>
    process.platform === 'darwin' ? registerPackaged(options) : null;
