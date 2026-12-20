import { createHash } from 'node:crypto';
import type { EngineLibraryCookbook } from '@happyvertical/smrt-core/cookbook/engine';
import type { Cookbook } from '@happyvertical/smrt-types';
import library from './cookbook-library.generated.json' with { type: 'json' };

/** Static documents only. Availability is resolved against the host's installed
 * manifests by the cookbook service, never by installing a missing provider. */
export function hostCookbookLibrary(
  nativeProfile?: unknown,
  initialComposition?: Cookbook,
): readonly EngineLibraryCookbook[] {
  // JSON inference widens schema literals and makes the heterogeneous layout
  // keys optional across entries. The parity test validates each document.
  const templates = library as unknown as readonly EngineLibraryCookbook[];
  if (nativeProfile !== 'stock-market' || !initialComposition) return templates;
  return [
    {
      id: 'stock-market',
      name: initialComposition.name ?? 'Stock and orders',
      document: initialComposition,
    },
    ...templates,
  ];
}

/** Keep a review bound to the installed manifests and native profile. */
export function hostCompositionIdentity(
  manifests: readonly { packageName: string; packageVersion?: string }[],
  nativeProfile?: unknown,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        manifests: [...manifests].sort((a, b) =>
          a.packageName.localeCompare(b.packageName),
        ),
        nativeProfile,
      }),
    )
    .digest('hex');
}
