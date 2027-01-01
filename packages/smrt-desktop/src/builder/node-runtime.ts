import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { BundleError } from '../bundler/errors.js';
import {
  acquireNodeBinary,
  acquireNodeLicense,
  nodeDistLayout,
} from '../bundler/node-dist.js';
import { NodeDistError } from '../bundler/node-errors.js';
import { lookupPin, type NodePinProvenance } from '../bundler/node-pins.js';
import {
  checkNodeRelease,
  verifyNodeExecutable,
} from '../bundler/node-release.js';
import {
  isContained,
  withStagedPublish,
  writeNewFile,
} from '../bundler/paths.js';
import { defaultNodeCacheDir } from '../bundler/runtime.js';
import { parseTargetTriple, type TargetTriple } from '../bundler/targets.js';

export interface AcquireNodeRuntimeOptions {
  readonly target: string;
  /** Exact pinned Node version, without a leading v. */
  readonly version: string;
  /** Absolute path to a new or empty directory beneath a real, existing parent. */
  readonly outDir: string;
  /** Absolute path. Defaults to the desktop bundle cache. */
  readonly cacheDir?: string;
  /** Reject cache misses without making a network request. */
  readonly offline?: boolean;
}

export interface AcquiredNodeRuntime {
  readonly target: TargetTriple;
  readonly version: string;
  readonly executable: string;
  readonly license: string;
  /** Verified inputs at acquisition time, before any downstream signing. */
  readonly provenance: {
    readonly pin: NodePinProvenance;
    readonly distFile: string;
    readonly archiveSha256: string;
    readonly binarySha256: string;
    /** Windows takes LICENSE from a separate archive of the same release. */
    readonly licenseSource: {
      readonly distFile: string;
      readonly archiveSha256: string;
    };
  };
}

/** Called only after checking that the platform owns this target. */
export async function acquireRuntime(
  target: TargetTriple,
  {
    version,
    outDir,
    cacheDir = defaultNodeCacheDir(process.platform, process.env, homedir()),
    offline = false,
  }: AcquireNodeRuntimeOptions,
): Promise<AcquiredNodeRuntime> {
  try {
    const spec = parseTargetTriple(target);
    if (typeof version !== 'string')
      throw new NodeDistError('invalid_node_version');
    const layout = nodeDistLayout(version, spec);
    const pin = checkNodeRelease(version, true);
    // Check both files against the same release before touching disk or network.
    lookupPin(version, layout.distFile);
    const extraLicense =
      layout.kind === 'exe'
        ? nodeDistLayout(version, {
            nodePlatform: 'linux',
            nodeArch: spec.nodeArch,
          })
        : undefined;
    if (extraLicense) lookupPin(version, extraLicense.distFile);

    if (
      !isAbsolute(outDir) ||
      !isAbsolute(cacheDir) ||
      isContained(resolve(outDir), resolve(cacheDir), process.platform, true)
    ) {
      throw new NodeDistError('invalid_path');
    }
    const executable = `node${spec.exeSuffix}`;
    const options = { version, cacheDir, offline };
    const provenance = await withStagedPublish(outDir, async ({ path }) => {
      const licenseDestination = join(path, 'LICENSE');
      const acquired = await acquireNodeBinary({
        ...options,
        target: spec,
        destination: join(path, executable),
        licenseDestination,
        verifyBinary: (binary) => verifyNodeExecutable(binary, spec),
      });
      const license = extraLicense
        ? await acquireNodeLicense(options, extraLicense)
        : undefined;
      if (license) {
        await writeNewFile(licenseDestination, license.bytes, 0o644);
      } else if (!acquired.licensePath) {
        throw new NodeDistError('member_missing');
      }
      const { distFile, archiveSha256 } = license ?? acquired;
      return {
        pin,
        distFile: acquired.distFile,
        archiveSha256: acquired.archiveSha256,
        binarySha256: acquired.sha256,
        licenseSource: { distFile, archiveSha256 },
      };
    });
    return {
      target,
      version,
      executable: join(outDir, executable),
      license: join(outDir, 'LICENSE'),
      provenance,
    };
  } catch (error) {
    throw BundleError.from(error, 'node');
  }
}
