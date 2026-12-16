<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../../lib/i18n/cookbook.js';
import { Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { untrack } from 'svelte';
import NativeRecordPager from '../../../lib/native-operations/NativeRecordPager.svelte';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data, form }: PageProps = $props();

const initial = untrack(() => form?.draft ?? data.draft);
let units = $state<Record<string, string>>({ ...initial?.skuUnits });
let locationId = $state(untrack(() => {
  if (form?.omittedLocation ?? data.omittedLocation) return '';
  return initial?.locationId || (data.locations.length === 1 && !data.locationPage.more && data.locationPage.page === 1 && !data.locationPage.search ? data.locations[0].id : '');
}));
let selectedLocation = $state<{ id: string; label: string } | undefined>(untrack(() => form?.location ?? data.selectedLocation));
let expectedRevision = $state(untrack(() => form?.expectedRevision ?? data.revision));
let expectedApprovalId = $state(untrack(() => form?.expectedRevision !== undefined ? form.expectedApprovalId : data.approvalId));
let staleReview = $state(untrack(() => form?.staleReview === true));
const recovered = untrack(() => form?.reconcile === true);
const canRecover = $derived(recovered || !staleReview);
let setupName = $state(untrack(() => form?.setupName ?? 'Main stock'));
let omittedProducts = $state(untrack(() => form?.omittedProducts ?? 0));
let omittedLocation = $state(untrack(() => form?.omittedLocation ?? data.omittedLocation));
const setupOperationId = untrack(() => form?.setupOperationId ?? data.setupOperationId);
let ready = $state(false);
$effect(() => { ready = true; });
const tooManyUnits = $derived(Object.keys(units).length > 1000);
const stale = $derived(staleReview || expectedRevision !== data.revision || expectedApprovalId !== data.approvalId);
const changedUnits = $derived(Object.entries(data.draft?.skuUnits ?? {})
  .filter(([id, unit]) => Object.hasOwn(units, id) && units[id].trim() !== unit).length);
const removedUnits = $derived(data.omittedProducts + Object.keys(data.draft?.skuUnits ?? {})
  .filter((id) => !Object.hasOwn(units, id)).length);
const hasUnavailableProducts = $derived(omittedProducts > 0 || data.omittedProducts > 0);

function reconcileWithCurrent(useDraft: boolean) {
  if (!data.draft) return;
  if (!useDraft) {
    units = { ...data.draft.skuUnits };
    locationId = data.draft.locationId;
    selectedLocation = data.selectedLocation;
    omittedProducts = 0;
    omittedLocation = data.omittedLocation;
  }
  expectedRevision = data.revision;
  expectedApprovalId = data.approvalId;
  staleReview = false;
}

function updateUnit(id: string, value: string) {
  const next = { ...units };
  if (value.trim()) Object.defineProperty(next, id, { value, enumerable: true, configurable: true });
  else delete next[id];
  units = next;
}

function selectLocation(event: Event) {
  const option = (event.currentTarget as HTMLSelectElement).selectedOptions[0];
  if (option?.value) selectedLocation = { id: option.value, label: option.text };
  else selectedLocation = undefined;
}

</script>

<main class="review">
  <Button href="/operations">{t(M['cookbook.native.operations'])}</Button>
  <h1>{t(M['cookbook.native.review'])}</h1>
  <p>{t(M['cookbook.native.summary'])}</p>
  {#if data.approvalId}
    <p>{data.active ? t(M['cookbook.native.active']) : t(M['cookbook.native.needs_review'])}</p>
    <Form action="?/revoke" method="POST" preventDefault={false} stagedReview={false}>
      <Input name="approvalId" type="hidden" value={data.approvalId} interaction={false} />
      <Button type="submit">{t(M['cookbook.native.revoke'])}</Button>
    </Form>
  {/if}
  {#if form?.message}<p role="alert">{form.message}</p>{/if}
  {#if form?.review}
    <h2>{t(M['cookbook.native.review_summary'])}</h2>
    <p>{t(M['cookbook.native.stock_location'])}: {form.review.location}</p>
    <ul>
      {#each form.review.units as unit (unit.id)}<li>{unit.label}: {unit.unit}</li>{/each}
    </ul>
    <details>
      <summary>{t(M['cookbook.native.review_includes'])}</summary>
      <ul>
        {#each form.review.operations as recipe (recipe.recipeId)}
          <li>{recipe.recipeId}: {recipe.operations.join(', ')}</li>
        {/each}
      </ul>
    </details>
    <Form action="?/approve" method="POST" preventDefault={false} stagedReview={false}>
      <Input name="revision" type="hidden" value={form.review.revision} interaction={false} />
      <Input name="digest" type="hidden" value={form.review.digest} interaction={false} />
      <Input name="sharedSettings" type="hidden" value={form.review.sharedSettings} interaction={false} />
      <Input name="expectedApprovalId" type="hidden" value={form.review.expectedApprovalId ?? ''} interaction={false} />
      <Button type="submit">{t(M['cookbook.native.approve'])}</Button>
    </Form>
  {:else}
    {#if form?.locationReview}
      <h2>{t(M['cookbook.native.confirm_location'])}</h2>
      <p>{t(M['cookbook.native.confirm_location_body'], { name: form.locationReview.name })}</p>
      <Form action="?/approveLocation" method="POST" preventDefault={false} stagedReview={false}>
        <Input name="revision" type="hidden" value={form.locationReview.revision} interaction={false} />
        <Input name="digest" type="hidden" value={form.locationReview.digest} interaction={false} />
        <Input name="input" type="hidden" value={form.locationReview.input} interaction={false} />
        <Button type="submit">{t(M['cookbook.native.create_location'])}</Button>
      </Form>
    {:else if !data.locations.length && data.locationPage.page === 1 && !data.locationPage.search}
      <h2>{t(M['cookbook.native.first_location'])}</h2>
      <p>{t(M['cookbook.native.name_location'])}</p>
      <Form action="?/reviewLocation" method="POST" preventDefault={false} stagedReview={false}>
        <Input name="operationId" type="hidden" value={setupOperationId} interaction={false} />
        <FormGroup label={t(M['cookbook.native.location_name'])} required>
          <Input name="name" bind:value={setupName} maxlength={80} required />
        </FormGroup>
        <Button type="submit">{t(M['cookbook.native.review_location'])}</Button>
      </Form>
    {/if}
    {#if data.setupLinks.length || data.customers}
      <h2>{t(M['cookbook.native.setup_records'])}</h2>
      <div class="setup-links">
        {#each data.setupLinks as link (link.href)}<Button href={link.href}>{link.title}</Button>{/each}
        {#if data.customers}<Button href="/m/commerce/Customer">{t(M['cookbook.native.customers'])}</Button>{/if}
      </div>
    {/if}
    {#if !data.products.length && data.productPage.page === 1 && !data.productPage.search}
      <p>{t(M['cookbook.native.missing_products'])}</p>
    {/if}
    {#if hasUnavailableProducts || omittedLocation}
      <div role="status">
        {#if omittedProducts}<p>{t(M['cookbook.native.omitted_product_units'], { count: omittedProducts })}</p>{/if}
        {#if data.omittedProducts}<p>{t(M['cookbook.native.omitted_saved_product_units'], { count: data.omittedProducts })}</p>{/if}
        {#if omittedLocation}<p>{t(M['cookbook.native.omitted_stock_location'])}</p>{/if}
      </div>
    {/if}
    {#if !data.draft}
      <p role="alert">{t(M['cookbook.native.incompatible_stock_settings'])}</p>
    {:else if stale}
      {#if canRecover}
        <p role="alert">{hasUnavailableProducts || omittedLocation
          ? t(M['cookbook.native.reconcile_unavailable_stock_settings'], { changed: changedUnits, removed: removedUnits })
          : t(M['cookbook.native.reconcile_stock_settings'], { changed: changedUnits, removed: removedUnits })}</p>
        <Button type="button" onclick={() => reconcileWithCurrent(true)}>{t(M['cookbook.native.keep_stock_draft'])}</Button>
        <Button type="button" onclick={() => reconcileWithCurrent(false)}>{t(M['cookbook.native.use_current_stock_settings'])}</Button>
      {:else}
        <p role="alert">{t(M['cookbook.native.stale_stock_settings'])}</p>
        <Button href="/operations/review" data-sveltekit-reload>{t(M['cookbook.native.use_current_stock_settings'])}</Button>
      {/if}
    {:else}
      {#if ready}
        <NativeRecordPager scope="location" label={t(M['cookbook.native.default_location'])} state={data.locationPage} />
        <NativeRecordPager scope="products" label={t(M['cookbook.native.product_units'])} state={data.productPage} />
      {/if}
      <Form action="?/review" method="POST" preventDefault={false} stagedReview={false}>
        <Input name="expectedRevision" type="hidden" value={expectedRevision} interaction={false} />
        <Input name="expectedApprovalId" type="hidden" value={expectedApprovalId ?? ''} interaction={false} />
        <Input name="draft" type="hidden" value={JSON.stringify({
          locationId,
          skuUnits: Object.fromEntries(Object.entries(units).map(([id, unit]) => [id, unit.trim()])),
        })} interaction={false} />
        <FormGroup label={t(M['cookbook.native.default_location'])} required>
          <Select name="location" bind:value={locationId} onchange={selectLocation} required>
            <option value="">{t(M['cookbook.native.choose_location'])}</option>
            {#if locationId && !data.locations.some(({ id }) => id === locationId)}
              <option value={locationId}>{selectedLocation?.label ?? locationId}</option>
            {/if}
            {#each data.locations as location (location.id)}<option value={location.id}>{location.label}</option>{/each}
          </Select>
        </FormGroup>
        <h2>{t(M['cookbook.native.product_units'])}</h2>
        <p>{t(M['cookbook.native.unit_hint'])}</p>
        {#each data.products as item (item.id)}
          <FormGroup label={item.label}>
            <Input name={`unit:${item.id}`} value={Object.hasOwn(units, item.id) ? units[item.id] : ''} oninput={(event) => updateUnit(item.id, event.currentTarget.value)} placeholder={t(M['cookbook.native.unit_example'])} />
          </FormGroup>
        {/each}
        {#if tooManyUnits}<p role="alert">{t(M['cookbook.native.too_many_units'])}</p>{/if}
        <noscript>{t(M['cookbook.native.stock_requires_javascript'])}</noscript>
        <Button type="submit" disabled={!ready || tooManyUnits}>{t(M['cookbook.native.review_button'])}</Button>
      </Form>
    {/if}
  {/if}
</main>

<style>
  .review { display: grid; justify-items: start; gap: var(--smrt-spacing-4); margin: var(--smrt-spacing-4); }
  .setup-links { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-2); }
</style>
