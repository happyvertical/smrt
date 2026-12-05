<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { AssetDetailUpdates } from '../AssetDetail.svelte';
import AssetDetail from '../AssetDetail.svelte';
import { M } from '../i18n.js';
import { L } from '../strings.js';
import type { PersistedAsset } from '../types';

const i18n = useI18n();
const { t } = i18n;

let { asset }: { asset: PersistedAsset } = $props();

let isOpen = $state(false);
let previewAsset = $state<PersistedAsset | null>(null);
let statusMessage = $state<string | null>(null);
let lastAsset: PersistedAsset | null = null;

function clonePersistedAsset(
  source: PersistedAsset,
  updates: AssetDetailUpdates = {},
): PersistedAsset {
  return Object.assign(
    Object.create(Object.getPrototypeOf(source)) as PersistedAsset,
    source,
    updates,
  );
}

$effect(() => {
  if (asset !== lastAsset) {
    lastAsset = asset;
    previewAsset = clonePersistedAsset(asset);
    statusMessage = null;
    isOpen = false;
  }
});

function openPreview() {
  statusMessage = null;
  isOpen = true;
}

function closePreview() {
  isOpen = false;
}

function handleSave(_asset: PersistedAsset, updates: AssetDetailUpdates) {
  if (!previewAsset) {
    return;
  }

  previewAsset = clonePersistedAsset(previewAsset, updates);
  statusMessage = L['assets.ui.saved_changes_in_the_preview_harness'];
}

function handleDelete() {
  statusMessage = L['assets.ui.delete_requested_from_the_preview_harness'];
  isOpen = false;
}

function handleEdit() {
  statusMessage = L['assets.ui.edit_requested_from_the_preview_harness'];
}
</script>

<div class="smrt-asset-detail-preview__root" data-smrt-component="AssetDetailPreview">
  <div class="smrt-asset-detail-preview__card" data-smrt-part="panel">
    <p class="smrt-asset-detail-preview__eyebrow" data-smrt-part="label">{t(M['assets.asset_detail_preview.modal_preview'])}</p>
    <h4>{previewAsset?.name ?? asset.name}</h4>
    <p>{t(M['assets.asset_detail_preview.description'])}</p>
    <Button variant="primary" onclick={openPreview}>{t(M['assets.asset_detail_preview.open_asset_detail'])}</Button>
    {#if statusMessage}
      <p class="smrt-asset-detail-preview__status" data-smrt-part="status">{t(statusMessage)}</p>
    {/if}
  </div>

  <AssetDetail
    asset={previewAsset ?? asset}
    open={isOpen}
    onclose={closePreview}
    onsave={handleSave}
    ondelete={handleDelete}
    onedit={handleEdit}
  />
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-asset-detail-preview__root {
    display: grid;
    gap: 1rem;
  }
  .smrt-asset-detail-preview__card {
    display: grid;
    gap: 0.75rem;
    max-width: 32rem;
    padding: 1.25rem;
  }
  .smrt-asset-detail-preview__card h4,
  .smrt-asset-detail-preview__card p {
    margin: 0;
  }
  /* The open-preview button renders via <Button variant="primary"> (issue
  #1589). The primary variant owns the fill/color; this override keeps the
  pill shape and grid placement, reaching the child <button> via :global(). */
  .smrt-asset-detail-preview__card :global([data-smrt-component="Button"]) {
    justify-self: start;
    padding: 0.75rem 1rem;
  }
}

@layer smrt.theme {
  .smrt-asset-detail-preview__card {
    border-radius: 1rem;
    background: color-mix(in srgb, var(--smrt-color-surface) 92%, transparent);
    border: var(--smrt-hairline);
    box-shadow: var(--smrt-elevation-5, 0 18px 38px color-mix(in srgb, var(--smrt-color-shadow) 8%, transparent));
  }
  .smrt-asset-detail-preview__eyebrow {
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    letter-spacing: var(--smrt-typography-label-medium-tracking, 0.12em);
    text-transform: uppercase;
    color: var(--smrt-color-primary);
  }
  /* The open-preview button renders via <Button variant="primary"> (issue
  #1589). The primary variant owns the fill/color; this override keeps the
  pill shape and grid placement, reaching the child <button> via :global(). */
  .smrt-asset-detail-preview__card :global([data-smrt-component="Button"]) {
    border: 0;
    border-radius: var(--smrt-radius-full);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-asset-detail-preview__status {
    color: var(--smrt-color-primary);
    font-size: var(--smrt-typography-body-large-size, 0.95rem);
  }
}

</style>
