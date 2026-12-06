<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { AssetGrid } from '@happyvertical/smrt-assets/svelte';
import { FilePicker } from '@happyvertical/smrt-ui/forms';
import type { ComponentProps } from 'svelte';
import type { ModelRecord } from '../data/source.ts';
import { plannerCount } from '../i18n/count.js';
import { GALLERY_RECIPE, type ProductImage } from '../products/media.ts';
import { recipeState } from '../recipes/state.svelte.ts';

type GridAsset = ComponentProps<typeof AssetGrid>['assets'][number];

interface ProductMediaProps {
  rows: readonly ModelRecord[];
  images: ReadonlyMap<string, readonly ProductImage[]>;
  onselect: (product: ModelRecord, file: File) => void;
}

let { rows, images, onselect }: ProductMediaProps = $props();
// The gallery is configured in the cookbook: it follows the Asset library recipe.
const gallery = $derived(recipeState.has(GALLERY_RECIPE));
let selectedIds = $state(new Set<string>());

/** ProductAsset-linked images in the shape the canonical asset grid renders. */
function gridAssets(list: readonly ProductImage[]): GridAsset[] {
  return list.map(
    (image) =>
      ({
        id: image.id,
        name: image.nameKey ? i18n.t(image.nameKey) : image.name,
        sourceUri: image.sourceUri,
        mimeType: image.mimeType,
        description: image.description,
      }) as unknown as GridAsset,
  );
}

function toggle(asset: GridAsset) {
  const next = new Set(selectedIds);
  if (!next.delete(asset.id)) next.add(asset.id);
  selectedIds = next;
}

const nameOf = (product: ModelRecord) =>
  String(product.name ?? i18n.t(M['planner.copy.untitled_product_6b2a3e']));
</script>

<section class="smrt-product-media__root" aria-label={i18n.t(M["planner.copy.product_images_b65675"])} data-smrt-component="ProductMedia">
  <div class="smrt-product-media__heading" data-smrt-part="header">
    <h3>{i18n.t(M["planner.copy.product_images_b65675"])}</h3>
    <p>{i18n.t(M["planner.copy.images_stay_in_this_browser_demo_and_are_linked_through_3800a9"])}</p>
    {#if !gallery}
      <p>{i18n.t(M["planner.copy.add_the_asset_library_recipe_to_show_the_product_galler_2aa395"])}</p>
    {/if}
  </div>

  <ul class="smrt-product-media__products" data-smrt-part="list">
    {#each rows as product (product.id)}
      {@const productImages = images.get(product.id) ?? []}
      <li>
        <strong>{nameOf(product)}</strong>
        {#if gallery}
          <AssetGrid
            assets={gridAssets(productImages)}
            {selectedIds}
            onSelectionChange={(ids) => (selectedIds = ids)}
            onAssetClick={toggle}
            mode="pick"
          />
        {:else}
          <span class="smrt-product-media__count" data-smrt-part="count">
            {plannerCount(productImages.length, 'images', i18n.locale, i18n.t)}
          </span>
        {/if}
        <FilePicker
          label={i18n.t(M["planner.copy.add_image_for_value1_e0c780"], { value1: nameOf(product) })}
          accept="image/*"
          onchangefiles={(files) => {
            if (files[0]) onselect(product, files[0]);
          }}
        />
      </li>
    {/each}
  </ul>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-product-media__root, .smrt-product-media__heading, li {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  h3, p {
    margin: 0;
  }
  .smrt-product-media__products {
    display: grid;
    gap: var(--smrt-spacing-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    padding: var(--smrt-spacing-2);
  }
}

@layer smrt.theme {
  p, .smrt-product-media__count {
    color: var(--smrt-color-on-surface-variant);
  }
  li {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
  }
}

</style>
