/**
 * Packages whose recipes and generic surfaces this host never offers.
 *
 * The host imports and wires each of them itself (a host-owned service with its
 * own owner-only routes), so installing one must not put its recipes into the
 * cookbook catalog, its models over REST or MCP, or its nav into a composition.
 * Every installed dependency's manifest is otherwise read into the catalog, so
 * this explicit list is the only thing keeping them out.
 *
 * - smrt-projects: only its narrow questions set, behind "Waiting on you".
 * - smrt-ingestion: document intake. Its `ingestion.inbox` and
 *   `ingestion.review` recipes mount an inbox this host does not expose, and
 *   its models are registered deliberately by the host (see `intake.ts`).
 */
export const HOST_OWNED_PACKAGES = [
  '@happyvertical/smrt-ingestion',
  '@happyvertical/smrt-projects',
] as const;

const owned: ReadonlySet<string> = new Set(HOST_OWNED_PACKAGES);

/** Installed manifests that may contribute recipes and models to the catalog. */
export function withoutHostOwned<T extends { packageName?: string }>(
  manifests: readonly T[],
): T[] {
  return manifests.filter(
    (manifest) => !manifest.packageName || !owned.has(manifest.packageName),
  );
}
