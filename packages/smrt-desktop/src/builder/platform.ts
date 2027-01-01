import { join } from 'node:path';
import {
  type BundleEnvironment,
  BundleError,
  type BundleOptionsInput,
  type BundlePlan,
  type BundleSeams,
  createBundlePlan,
  hostTriple,
  isSupportedTarget,
  runBundle,
  SUPPORTED_TARGET_TRIPLES,
} from '../bundler/index.js';
import { deepFreeze } from '../internal/freeze.js';
import { BuildError } from './errors.js';
import type { TargetInstallers } from './installer-target.js';
import {
  type AcquireNodeRuntimeOptions,
  acquireRuntime,
} from './node-runtime.js';
import {
  type BuildOptionsInput,
  type BuildPlan,
  type BuildSeams,
  createBuildPlan,
  runBuild,
} from './run.js';
import { findPackageRoot } from './runtime.js';

// A package can call an authenticated cloud service from its own UI. The
// optional cloud window is a separate build, never a privileged local page.
const packagedShell = Object.freeze({
  packagedUI: true,
  hostedUI: false,
  local: true,
  cloud: true,
  paired: false,
  offline: false,
});
const cloudWindowShell = Object.freeze({
  ...packagedShell,
  packagedUI: false,
  hostedUI: true,
  local: false,
});

export function createDesktopPlatform(installers: TargetInstallers) {
  const targets = deepFreeze({ ...installers });
  const supportedTargets = Object.freeze(
    SUPPORTED_TARGET_TRIPLES.filter((target) => targets[target] !== undefined),
  );

  return Object.freeze({
    supportedTargets,
    capabilities(target: string) {
      const installer = isSupportedTarget(target) ? targets[target] : undefined;
      if (installer === undefined) {
        throw new BuildError('unsupported_target', { field: 'target' });
      }
      return {
        installer: installer.bundles,
        shell: packagedShell,
        cloudWindowShell:
          installer.cloudCompanionMinVersion === undefined
            ? null
            : cloudWindowShell,
        folderPicker: 'available',
        camera: 'unsupported',
        cloudCompanion:
          installer.cloudCompanionMinVersion !== undefined
            ? 'available'
            : 'unsupported',
        privateDocuments: installer.privateDocuments ?? false,
        appleFoundationModels: installer.appleFoundationModels !== undefined,
      } as const;
    },
    async acquireNodeRuntime(input: AcquireNodeRuntimeOptions) {
      const { target } = input;
      if (!isSupportedTarget(target) || targets[target] === undefined) {
        throw new BundleError(
          'unsupported_target',
          { field: 'target', stage: 'node' },
          'tree',
        );
      }
      return acquireRuntime(target, input);
    },
    async createBundlePlan(
      input: BundleOptionsInput,
      environment: BundleEnvironment = {},
    ) {
      const target =
        input.target ??
        hostTriple(
          environment.platform ?? process.platform,
          environment.arch ?? process.arch,
        );
      if (!isSupportedTarget(target) || targets[target] === undefined) {
        throw new BundleError(
          'unsupported_target',
          { field: 'target' },
          'tree',
        );
      }
      return createBundlePlan({ ...input, target }, environment);
    },
    async runBundle(plan: BundlePlan, seams: BundleSeams) {
      const { triple } = plan.target;
      if (!isSupportedTarget(triple) || targets[triple] === undefined) {
        throw new BundleError(
          'unsupported_target',
          { field: 'target' },
          'tree',
        );
      }
      return runBundle(plan, seams);
    },
    createBuildPlan(
      input: BuildOptionsInput,
      host = {
        platform: process.platform,
        arch: process.arch,
        cwd: process.cwd(),
      },
    ) {
      return createBuildPlan(input, host, targets);
    },
    runBuild(plan: BuildPlan, seams: BuildSeams) {
      return runBuild(plan, seams, targets);
    },
    async resolveReleaseTools() {
      const root = await findPackageRoot();
      return {
        wrapper: join(root, 'wrapper'),
        nodePins: join(root, 'src', 'bundler', 'node-pins.ts'),
      };
    },
  });
}
