/** Opt-in, trusted Node sidecar only. */
import { bindManagedInference } from '@happyvertical/smrt-desktop/local-llama';

export {
  type AcquireIdleSleepInhibition,
  DEFAULT_LLAMA_MODEL_PACK,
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
} = bindManagedInference('win32');
