import {
  displayNameForScopedPackage,
  displayNameForSmrtPackage,
} from './utils.js';

export function createPackagePlaygroundTemplate(packageName: string): string {
  const displayName = displayNameForSmrtPackage(packageName);

  return `/**
 * ${displayName} playground definitions
 *
 * Export preview entries for the shared SMRT playground host here.
 */

export default {
  packageName: '${packageName}',
  displayName: '${displayName}',
  entries: [],
};
`;
}

export function createAppPlaygroundTemplate(packageName: string): string {
  const displayName = displayNameForScopedPackage(packageName);

  return `/**
 * Local app playground overrides
 *
 * Add app-specific previews here, or override installed package entries by
 * exporting an additional module with the same packageName + entry id.
 */

export default [
  {
    packageName: '${packageName}',
    displayName: '${displayName}',
    entries: [],
  },
];
`;
}

export function createAppPlaygroundRouteTemplate(): string {
  return `<script lang="ts">
import { PlaygroundHost } from '@happyvertical/smrt-playground/svelte';
import { onMount } from 'svelte';
import { playgroundModules } from 'virtual:smrt-playground/modules';

// The phone preview frames this same route with ?preview=1. The query is read
// after mount so the route can still be prerendered.
let query = $state(new URLSearchParams());
onMount(() => {
  query = new URLSearchParams(window.location.search);
});
const previewOnly = $derived(query.has('preview'));
</script>

<PlaygroundHost
  modules={playgroundModules}
  {previewOnly}
  previewMode={query.get('mode')}
  selectedEntryId={previewOnly ? query.get('entry') : null}
  previewFrameHref={({ qualifiedId, mode }) =>
    \`?\${new URLSearchParams({ preview: '1', entry: qualifiedId, mode })}\`}
/>
`;
}
