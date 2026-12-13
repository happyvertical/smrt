<!--
  One recipe surface, resolved from its export reference and mounted. While it
  loads nothing is drawn; a reference that cannot resolve draws `fallback`.
-->
<script lang="ts">
import type { Component, Snippet } from 'svelte';
import { parseRecipeExportRef } from '../overview/recipe-widgets.js';
import { tryGetCookbookContext } from './context.js';

export interface Props {
  /** `'<package specifier>#<ExportName>'`. */
  reference: string;
  props?: Record<string, unknown>;
  fallback?: Snippet;
}

const { reference, props = {}, fallback }: Props = $props();
const context = tryGetCookbookContext();
let loaded = $state.raw<Component<Record<string, unknown>> | null>(null);
let failed = $state(false);

$effect(() => {
  const ref = parseRecipeExportRef(reference);
  const resolve = context?.resolveExport;
  loaded = null;
  failed = false;
  if (!ref || !resolve) {
    failed = true;
    return;
  }
  let cancelled = false;
  void (async () => {
    try {
      const value = (await resolve(ref.specifier, ref.exportName)) as
        | { default?: unknown }
        | undefined;
      const component =
        value && typeof value === 'object' && 'default' in value
          ? value.default
          : value;
      if (cancelled) return;
      if (typeof component === 'function')
        loaded = component as Component<Record<string, unknown>>;
      else failed = true;
    } catch {
      if (!cancelled) failed = true;
    }
  })();
  return () => {
    cancelled = true;
  };
});
</script>

{#if loaded}
  {@const Surface = loaded}
  <Surface {...props} />
{:else if failed}
  {@render fallback?.()}
{/if}
