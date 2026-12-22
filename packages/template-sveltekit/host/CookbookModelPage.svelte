<script lang="ts" generics="Definitions extends object">
import { M as ShellM } from '@happyvertical/smrt-template-sveltekit/host/i18n';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import type { ScreenCollectionDefinition } from '@happyvertical/smrt-svelte/screens';
import {
  createRecipeScreenReferences,
  createRecipeScreenEntry as entryRecords,
  RecipeScreens,
} from '@happyvertical/smrt-svelte/screens';
import type { loadCookbookModelPage } from '@happyvertical/smrt-template-sveltekit/host/server';
import { findCookbookCollection } from '../dist/host/collection-definitions.js';

interface Props {
  data: Awaited<ReturnType<typeof loadCookbookModelPage>> & {
    dynamicDefinitions: Array<ScreenCollectionDefinition & { name: string }>;
    enabledModels: string[];
  };
  collectionDefinitions: Definitions & {
    [Key in keyof Definitions]: ScreenCollectionDefinition;
  };
  /** Open the empty form instead of the list. */
  creating?: boolean;
}
let { data, collectionDefinitions, creating = false }: Props = $props();

// The generated web definition of the entry's model and a source over its
// `/api/<collection>` routes. `@smrt/web` covers the cookbook's package models,
// which the `smrt()` preset hosts; a model the API does not expose has no
// definition and gets the notice below.
const mergedDefinitions = $derived.by(() => {
  const merged: Record<string, ScreenCollectionDefinition> = Object.fromEntries(
    Object.entries(collectionDefinitions) as Array<
      [string, ScreenCollectionDefinition]
    >,
  );
  for (const definition of data.dynamicDefinitions)
    merged[definition.name] = definition;
  return merged;
});
const definitions = $derived(
  Object.fromEntries(
    Object.entries(mergedDefinitions).filter(([, definition]) =>
      data.enabledModels.includes(definition.objectRef),
    ),
  ),
);
const entryLabel = $derived(
  data.entry.labelKey
    ? shellT(data.entry.labelKey) === data.entry.labelKey
      ? data.entry.label
      : shellT(data.entry.labelKey)
    : data.entry.label,
);
const records = $derived.by(() => {
  if (!data.enabledModels.includes(data.entry.model)) return null;
  const selected = findCookbookCollection(
    Object.values(mergedDefinitions),
    data.entry.model,
    data.entry.collection,
  );
  return selected
    ? entryRecords(
        { selected: { ...selected, objectRef: data.entry.model } },
        data.entry,
      )
    : null;
});
const references = $derived(
  createRecipeScreenReferences(definitions, {
    hrefFor: (definition, id) =>
      data.referenceHrefs[definition.objectRef]
        ? `${data.referenceHrefs[definition.objectRef]}?record=${encodeURIComponent(id)}`
        : undefined,
  }),
);
</script>

<svelte:head><title>{entryLabel}</title></svelte:head>

<main data-smrt-component="CookbookModelPage">
  {#if records}
    {#key data.entry.id}
      <RecipeScreens definition={records.definition} source={records.source} entryId={data.entry.id} title={entryLabel} {definitions} {references} view={data.recordId ? 'view' : creating ? 'create' : 'list'} recordId={data.recordId} />
    {/key}
  {:else}
    <h1>{entryLabel}</h1>
    <p>
      {shellT(ShellM["template_sveltekit.cookbook_model_page.model_not_exposed"], { className: data.entry.className })}
    </p>
  {/if}
</main>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  main {
    padding: var(--smrt-spacing-6);
  }
}

@layer smrt.theme {
}

</style>
