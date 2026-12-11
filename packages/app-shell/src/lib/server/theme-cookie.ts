import { createHash } from 'node:crypto';
import type { HostEnv } from '../ui/theme.js';

/**
 * The desktop's host-only preference cookie. Loopback ports and launch secrets
 * rotate, but its persistent data directory identifies the same product.
 * Ordinary web hosts do not opt into this mirror. No raw path or secret leaves
 * the server; the provider and prepaint script receive only this cookie name.
 */
export function desktopThemeCookie(
  env: HostEnv = process.env,
): string | undefined {
  const directory = env.SMRT_DATA_DIR;
  if (!env.SMRT_DESKTOP_OWNER_LINK_SECRET || !directory) return undefined;
  return `smrt-theme-${createHash('sha256').update(directory).digest('hex').slice(0, 16)}`;
}
