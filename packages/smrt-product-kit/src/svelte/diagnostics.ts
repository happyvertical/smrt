/**
 * Diagnostics gathered in the browser for a report. Deliberately small and
 * non-identifying: no cookies, storage, query string or fragment. The person
 * sees them before sending and can switch them off.
 */
export interface GatherDiagnosticsOptions {
  /** Extra product-specific fields (build flags, feature state, route name). */
  extra?: Record<string, unknown>;
}

export function gatherDiagnostics(
  options: GatherDiagnosticsOptions = {},
): Record<string, unknown> {
  const nav = globalThis.navigator;
  const loc = globalThis.location;
  const win = globalThis as unknown as Partial<Window>;
  let timeZone: string | undefined;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timeZone = undefined;
  }
  const out: Record<string, unknown> = {
    capturedAt: new Date().toISOString(),
    ...(nav?.userAgent ? { userAgent: nav.userAgent } : {}),
    ...(nav?.language ? { language: nav.language } : {}),
    ...(typeof nav?.onLine === 'boolean' ? { online: nav.onLine } : {}),
    ...(timeZone ? { timeZone } : {}),
    ...(loc?.pathname ? { page: loc.pathname } : {}),
    ...(typeof win.innerWidth === 'number'
      ? { viewport: { width: win.innerWidth, height: win.innerHeight ?? 0 } }
      : {}),
    ...(typeof win.devicePixelRatio === 'number'
      ? { pixelRatio: win.devicePixelRatio }
      : {}),
  };
  if (options.extra) out.product = options.extra;
  return out;
}

/** Reads a File/Blob as base64 (no `data:` prefix). */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
