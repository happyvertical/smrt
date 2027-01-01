import { BundleError } from './errors.js';
import { verifyNativeFile } from './native/classify.js';
import {
  isGpgVerified,
  lookupPinProvenance,
  type NodePinProvenance,
} from './node-pins.js';
import type { TargetSpec } from './targets.js';

/** Standalone runtimes and release bundles share the same provenance gate. */
export function checkNodeRelease(
  version: string,
  requireVerified: boolean,
  lookup: (version: string) => NodePinProvenance = lookupPinProvenance,
): NodePinProvenance {
  try {
    const pin = lookup(version);
    if (requireVerified && !isGpgVerified(pin)) {
      throw new BundleError('node_pin_unverified', { stage: 'node' }, 'node');
    }
    return pin;
  } catch (error) {
    throw BundleError.from(error, 'node');
  }
}

export async function verifyNodeExecutable(
  binary: Buffer,
  spec: TargetSpec,
): Promise<void> {
  const verdict = await verifyNativeFile(binary, spec, {
    requireNative: true,
    expectKind: 'executable',
  });
  if (!verdict.ok) throw new BundleError('internal');
}
