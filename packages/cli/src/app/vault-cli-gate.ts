/**
 * The vault write gate of generated CLI object commands and `smrt app import`
 * (#4810): a CLI process has no relay signer, so it honours the relay's last
 * answer as the running app recorded it, and marks its writes as unpublished.
 * Only a recorded refusal, or a location without a vault position, refuses a
 * write; an unreachable relay or a lapsed subscription does not.
 */

import {
  followsVaultAccount,
  installVaultWriteGate,
  resolveApplicationStateRoot,
  VAULT_WRITE_GATE_NAME,
  type VaultWriteRefusedError,
} from '@happyvertical/smrt-app-runtime';
import { GlobalInterceptors } from '@happyvertical/smrt-core';
import { resolveContextApplicationId } from './runtime.js';

/**
 * Gate this process when the application in `sourceRoot` follows a vault
 * account. Returns the uninstall function, or `undefined` when nothing was
 * registered: no application here, no vault state, or a gate already present.
 */
export function installCliVaultWriteGate(
  sourceRoot: string,
  onRefuse?: (error: VaultWriteRefusedError) => void,
): (() => void) | undefined {
  if (
    GlobalInterceptors.getAll().some(
      (entry) => entry.name === VAULT_WRITE_GATE_NAME,
    )
  ) {
    return undefined;
  }
  let stateRoot: string;
  try {
    stateRoot = resolveApplicationStateRoot({
      appId: resolveContextApplicationId(sourceRoot),
      dataDirectory: process.env.SMRT_DATA_DIR,
      sourceRoot,
    });
  } catch {
    // Not an application directory, so it has no vault state.
    return undefined;
  }
  if (!followsVaultAccount(stateRoot)) return undefined;
  return installVaultWriteGate({ stateRoot, onRefuse });
}
