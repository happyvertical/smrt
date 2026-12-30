import type { LanRequestHandler } from '@happyvertical/smrt-desktop/lan';
import type { PhoneAccessBinding } from './phone-access.js';

function phoneAccessSlot(appId: string): symbol {
  if (!/^[a-z0-9][a-z0-9.-]{0,127}$/.test(appId)) {
    throw new TypeError('Phone access needs a stable app identifier.');
  }
  return Symbol.for(`@happyvertical/smrt-cli/phone-access/${appId}`);
}

/**
 * Publish the binding from a built adapter-node app's server init. The
 * desktop entry and the SvelteKit bundle can hold separate module instances.
 */
export function publishPhoneAccessBinding(
  appId: string,
  binding: PhoneAccessBinding,
): void {
  const slot = phoneAccessSlot(appId);
  const host = globalThis as Record<symbol, unknown>;
  if (host[slot] !== undefined && host[slot] !== binding) {
    throw new Error('Phone access already has a binding for this app.');
  }
  host[slot] = binding;
}

/** Give the initialized server bundle adapter-node's handler in this process. */
export async function serveBoundPhoneAccess(
  appId: string,
  handler: LanRequestHandler,
): Promise<boolean> {
  const binding = (globalThis as Record<symbol, unknown>)[
    phoneAccessSlot(appId)
  ] as PhoneAccessBinding | undefined;
  if (!binding) return false;
  await binding.serve(handler);
  return true;
}
