import { createDesktopPlatform } from '@happyvertical/smrt-desktop/builder';
import { installers } from './installers.js';

export type {
  AcquiredNodeRuntime,
  AcquireNodeRuntimeOptions,
  BuildOptionsInput,
  BuildPlan,
  BuildResult,
  BuildSeams,
} from '@happyvertical/smrt-desktop/builder';
export {
  BuildError,
  createBuildSeams,
  TAURI_CLI_VERSION,
} from '@happyvertical/smrt-desktop/builder';
export type {
  BundleEnvironment,
  BundleOptionsInput,
  BundlePlan,
  BundleResult,
  BundleSeams,
  CreateBundleSeamsOptions,
  NodeArchiveTransfer,
  TargetTriple,
} from '@happyvertical/smrt-desktop/bundler';
export {
  BUNDLE_STAGES,
  BundleError,
  bundleFailureDocument,
  createBundleSeams,
  serializeBundleReport,
} from '@happyvertical/smrt-desktop/bundler';

export const {
  supportedTargets,
  acquireNodeRuntime,
  capabilities,
  createBundlePlan,
  runBundle,
  createBuildPlan,
  runBuild,
  resolveReleaseTools,
} = createDesktopPlatform(installers);
