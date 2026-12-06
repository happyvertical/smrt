<script lang="ts">
import { untrack } from 'svelte';
import { Provider } from '@happyvertical/smrt-svelte';
import { setI18nContext, type I18nStore } from '@happyvertical/smrt-ui/i18n';
import type { CatalogModel } from '../src/lib/catalog/types.ts';
import type { DataSource } from '../src/lib/data/source.ts';
import { provideDataSource } from '../src/lib/data/context.ts';
import { catalog } from '../src/lib/catalog/index.ts';
import { presentChildCaptions } from '../src/lib/i18n/models.ts';
import ModelWorkspace from '../src/lib/components/ModelWorkspace.svelte';
import { getRecipe, recipeNav } from '../src/lib/recipes/index.ts';
import { type FieldPolicyRow, resolveFields, viewFields } from '../src/lib/recipes/policy.ts';
import RecipeHelp from '../src/lib/components/RecipeHelp.svelte';
import ChildRecords from '../src/lib/components/ChildRecords.svelte';
import PackagePage from '../src/lib/components/PackagePage.svelte';
let {
  store, source, model, child, video = false, videoPolicy = [], numericParent,
}: {
  store: I18nStore; source: DataSource; model?: CatalogModel; child?: CatalogModel;
  video?: boolean; videoPolicy?: FieldPolicyRow[]; numericParent?: string;
} = $props();
setI18nContext(untrack(()=>store));
provideDataSource(untrack(()=>source));
const captions = $derived(
  model && child ? presentChildCaptions(catalog, child, model.id, store) : undefined,
);
const videoRecipe = $derived(video ? getRecipe('video.library', store.t) : undefined);
const videoEntries = $derived(
  videoRecipe ? recipeNav(videoRecipe, store.t, store.hasMessage) : [],
);
const listFields = $derived(
  child
    ? viewFields(resolveFields(child, undefined)).filter(
        ({ name }) => name === 'description' || name === 'quantity',
      )
    : [],
);
</script>
<Provider>
  {#if videoRecipe}
    <RecipeHelp recipe={videoRecipe} titled />
    {#each videoEntries as { model: videoModel, noun } (videoModel.id)}
      <div data-model={videoModel.name}>
        <ModelWorkspace
          model={videoModel}
          {noun}
          fields={viewFields(resolveFields(videoModel, videoRecipe.options?.[videoModel.id], videoPolicy))}
        />
      </div>
    {/each}
  {:else if child && numericParent}
    <ModelWorkspace model={child} fields={listFields} />
    <ChildRecords model={child} fields={listFields} fk="invoiceId" parentId={numericParent} title="Lines" noun="line" />
  {:else if model && child && captions}
    <ModelWorkspace {model} fields={[]} />
    <ChildRecords model={child} fields={[]} fk="invoiceId" parentId="caption-parent" title={captions.title} noun={captions.noun} />
    <PackagePage id="commerce" />
  {/if}
</Provider>
