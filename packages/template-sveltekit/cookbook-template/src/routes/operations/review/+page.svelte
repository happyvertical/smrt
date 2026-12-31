<script lang="ts">
import type { RecordPageState } from '@happyvertical/smrt-svelte/operations/forms';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { tick, untrack } from 'svelte';
import { M } from '../../../lib/i18n/cookbook.js';
import { MAX_STOCK_PRODUCTS } from '../../../lib/imported-units.js';
import NativeRecordPager from '../../../lib/native-operations/NativeRecordPager.svelte';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data, form }: PageProps = $props();

// "Change these choices" on the confirm step starts from what was reviewed.
const reviewed = untrack(() =>
  form?.review
    ? (JSON.parse(form.review.sharedSettings).value as NonNullable<
        PageProps['data']['draft']
      >)
    : undefined,
);
const initial = untrack(() => form?.draft ?? reviewed ?? data.draft);
let units = $state<Record<string, string>>({ ...initial?.skuUnits });
let locationId = $state(
  untrack(() => {
    if (form?.omittedLocation ?? data.omittedLocation) return '';
    return (
      initial?.locationId ||
      (data.locations.length === 1 &&
      !data.locationPage.more &&
      data.locationPage.page === 1 &&
      !data.locationPage.search
        ? data.locations[0].id
        : '')
    );
  }),
);
let selectedLocation = $state<{ id: string; label: string } | undefined>(
  untrack(
    () =>
      form?.location ??
      (reviewed && form?.review
        ? { id: reviewed.locationId, label: form.review.location }
        : data.selectedLocation),
  ),
);
let expectedRevision = $state(
  untrack(
    () => form?.expectedRevision ?? form?.review?.revision ?? data.revision,
  ),
);
let expectedApprovalId = $state(
  untrack(() =>
    form?.expectedRevision !== undefined
      ? form.expectedApprovalId
      : form?.review
        ? form.review.expectedApprovalId
        : data.approvalId,
  ),
);
let staleReview = $state(untrack(() => form?.staleReview === true));
const recovered = untrack(() => form?.reconcile === true);
const canRecover = $derived(recovered || !staleReview);
let setupName = $state(
  untrack(() => form?.setupName ?? form?.locationReview?.name ?? 'Main stock'),
);
let omittedProducts = $state(untrack(() => form?.omittedProducts ?? 0));
let omittedLocation = $state(
  untrack(() => form?.omittedLocation ?? data.omittedLocation),
);
const setupOperationId = untrack(
  () => form?.setupOperationId ?? data.setupOperationId,
);
let ready = $state(false);
$effect(() => {
  ready = true;
});
const tooManyUnits = $derived(Object.keys(units).length > MAX_STOCK_PRODUCTS);
const stale = $derived(
  staleReview ||
    expectedRevision !== data.revision ||
    expectedApprovalId !== data.approvalId,
);
const changedUnits = $derived(
  Object.entries(data.draft?.skuUnits ?? {}).filter(
    ([id, unit]) => Object.hasOwn(units, id) && units[id].trim() !== unit,
  ).length,
);
const removedUnits = $derived(
  data.omittedProducts +
    Object.keys(data.draft?.skuUnits ?? {}).filter(
      (id) => !Object.hasOwn(units, id),
    ).length,
);
const title = $derived(
  t(
    data.approvalId
      ? M['cookbook.native.recording_settings']
      : M['cookbook.native.review'],
  ),
);
const hasUnavailableProducts = $derived(
  omittedProducts > 0 || data.omittedProducts > 0,
);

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
  if (value.trim())
    Object.defineProperty(next, id, {
      value,
      enumerable: true,
      configurable: true,
    });
  else delete next[id];
  units = next;
}

function selectLocation(event: Event) {
  const option = (event.currentTarget as HTMLSelectElement).selectedOptions[0];
  if (option?.value)
    selectedLocation = { id: option.value, label: option.text };
  else selectedLocation = undefined;
}

const formId = 'recording-form';
let editing = $state(false);
let busy = $state('');
let attempted = $state(false);
let locationField = $state<Select>();
let unitsNotice = $state<HTMLElement>();
let notice = $state<HTMLElement>();
let staleNotice = $state<HTMLElement>();

const review = $derived(editing ? undefined : form?.review);
const locationReview = $derived(editing ? undefined : form?.locationReview);
const noLocations = $derived(
  !data.locations.length &&
    data.locationPage.page === 1 &&
    !data.locationPage.search,
);
const noProducts = $derived(
  !data.products.length &&
    data.productPage.page === 1 &&
    !data.productPage.search &&
    !data.productPage.more,
);
const canChoose = $derived(
  !noProducts && !(noLocations && !data.locationPage.more) && !locationReview,
);
const missingLocation = $derived(attempted && !locationId);
const missingUnits = $derived(
  attempted && !Object.values(units).some((unit) => unit.trim()),
);

// A form post reloads the page, so its answer has to be brought to the reader.
$effect(() => {
  (notice ?? staleNotice)?.focus();
});

/** Runs before the browser's own check, which can refuse a submit silently. */
function checkChoices(event: MouseEvent) {
  attempted = true;
  if (locationId && Object.values(units).some((unit) => unit.trim())) return;
  event.preventDefault();
  void tick().then(() => (locationId ? unitsNotice : locationField)?.focus());
}

/** The first submit wins; the page is replaced by its answer. */
function submitting(event: SubmitEvent, name: string) {
  if (busy) event.preventDefault();
  else busy = name;
}

/** Everything on one page needs no search or paging. */
const paged = (state: RecordPageState) =>
  state.more || state.page > 1 || !!state.search;
</script>

<svelte:head><title>{title}</title></svelte:head>
<svelte:window onpageshow={(event) => { if (event.persisted) busy = ''; }} />

{#snippet records()}
  {#if data.setupLinks.length || data.customers}
    <Card>
      <div class="stack">
        <h2>{t(M['cookbook.native.setup_records'])}</h2>
        {#if noProducts}<p>{t(M['cookbook.native.missing_products'])}</p>{/if}
        <div class="actions">
          {#each data.setupLinks as link, index (link.href)}
            <Button href={link.href} variant={noProducts && !noLocations && index === 0 ? 'primary' : 'secondary'}>{link.title}</Button>
          {/each}
          {#if data.customers}<Button href="/m/commerce/Customer" variant="secondary">{t(M['cookbook.native.customers'])}</Button>{/if}
        </div>
      </div>
    </Card>
  {/if}
{/snippet}

<main class="review">
  <PageHeader
    {title}
    subtitle={t(M['cookbook.native.recording_intro'])}
    backHref="/operations"
    backLabel={t(M['cookbook.native.back_to_operations'])}
  />

  {#if form?.message}
    <div bind:this={notice} tabindex="-1">
      <Alert variant="error" title={t(M['cookbook.native.recording_error_title'])}>{form.message}</Alert>
    </div>
  {/if}

  {#if review}
    <Card>
      <div class="stack">
        <h2>{t(M['cookbook.native.review_summary'])}</h2>
        <p>{t(M['cookbook.native.summary'])}</p>
        <dl>
          <div><dt>{t(M['cookbook.native.stock_location'])}</dt><dd>{review.location}</dd></div>
          {#each review.units as unit (unit.id)}<div><dt>{unit.label}</dt><dd>{unit.unit}</dd></div>{/each}
        </dl>
        <details>
          <summary>{t(M['cookbook.native.review_includes'])}</summary>
          <ul>
            {#each review.operations as recipe (recipe.recipeId)}
              <li>{recipe.recipeId}: {recipe.operations.join(', ')}</li>
            {/each}
          </ul>
        </details>
        <Form action="?/approve" method="POST" preventDefault={false} stagedReview={false} onsubmit={(event) => submitting(event, 'approve')}>
          <Input name="revision" type="hidden" value={review.revision} interaction={false} />
          <Input name="digest" type="hidden" value={review.digest} interaction={false} />
          <Input name="sharedSettings" type="hidden" value={review.sharedSettings} interaction={false} />
          <Input name="expectedApprovalId" type="hidden" value={review.expectedApprovalId ?? ''} interaction={false} />
          <div class="actions">
            <Button type="submit" loading={busy === 'approve'} disabled={busy !== ''}>{t(M['cookbook.native.approve'])}</Button>
            <Button variant="ghost" disabled={busy !== ''} onclick={() => { editing = true; }}>{t(M['cookbook.native.recording_change'])}</Button>
          </div>
        </Form>
      </div>
    </Card>
  {:else}
    {#if data.approvalId}
      {@const approvalId = data.approvalId}
      <Alert variant={data.active ? 'success' : 'warning'}>
        {data.active ? t(M['cookbook.native.active']) : t(M['cookbook.native.needs_review'])}
        {#snippet action()}
          <Form action="?/revoke" method="POST" preventDefault={false} stagedReview={false} onsubmit={(event) => submitting(event, 'revoke')}>
            <Input name="approvalId" type="hidden" value={approvalId} interaction={false} />
            <Button type="submit" variant="secondary" size="sm" loading={busy === 'revoke'} disabled={busy !== ''}>{t(M['cookbook.native.revoke'])}</Button>
          </Form>
        {/snippet}
      </Alert>
    {/if}

    {#if locationReview}
      <Card>
        <div class="stack">
          <h2>{t(M['cookbook.native.confirm_location'])}</h2>
          <p>{t(M['cookbook.native.confirm_location_body'], { name: locationReview.name })}</p>
          <Form action="?/approveLocation" method="POST" preventDefault={false} stagedReview={false} onsubmit={(event) => submitting(event, 'approveLocation')}>
            <Input name="revision" type="hidden" value={locationReview.revision} interaction={false} />
            <Input name="digest" type="hidden" value={locationReview.digest} interaction={false} />
            <Input name="input" type="hidden" value={locationReview.input} interaction={false} />
            <div class="actions">
              <Button type="submit" loading={busy === 'approveLocation'} disabled={busy !== ''}>{t(M['cookbook.native.create_location'])}</Button>
              <Button variant="ghost" disabled={busy !== ''} onclick={() => { editing = true; }}>{t(M['cookbook.native.setup_change'])}</Button>
            </div>
          </Form>
        </div>
      </Card>
    {:else if noLocations}
      <Card>
        <div class="stack">
          <h2>{t(M['cookbook.native.first_location'])}</h2>
          <p>{t(M['cookbook.native.name_location'])}</p>
          <Form action="?/reviewLocation" method="POST" preventDefault={false} stagedReview={false} onsubmit={(event) => submitting(event, 'reviewLocation')}>
            <div class="stack field">
              <Input name="operationId" type="hidden" value={setupOperationId} interaction={false} />
              <FormGroup label={t(M['cookbook.native.location_name'])} required>
                <Input name="name" bind:value={setupName} maxlength={80} required />
              </FormGroup>
              <div class="actions">
                <Button type="submit" loading={busy === 'reviewLocation'} disabled={busy !== ''}>{t(M['cookbook.native.review_location'])}</Button>
              </div>
            </div>
          </Form>
        </div>
      </Card>
    {/if}

    {#if !canChoose}{@render records()}{/if}

    {#if hasUnavailableProducts || omittedLocation}
      <Alert variant="info">
        {#if omittedProducts}<p>{t(M['cookbook.native.omitted_product_units'], { count: omittedProducts })}</p>{/if}
        {#if data.omittedProducts}<p>{t(M['cookbook.native.omitted_saved_product_units'], { count: data.omittedProducts })}</p>{/if}
        {#if omittedLocation}<p>{t(M['cookbook.native.omitted_stock_location'])}</p>{/if}
      </Alert>
    {/if}

    {#if !data.draft}
      <Alert variant="error">{t(M['cookbook.native.incompatible_stock_settings'])}</Alert>
    {:else if stale}
      <div bind:this={staleNotice} tabindex="-1" class="stack">
        {#if canRecover}
          <Alert variant="warning">{hasUnavailableProducts || omittedLocation
            ? t(M['cookbook.native.reconcile_unavailable_stock_settings'], { changed: changedUnits, removed: removedUnits })
            : t(M['cookbook.native.reconcile_stock_settings'], { changed: changedUnits, removed: removedUnits })}</Alert>
          <div class="actions">
            <Button type="button" onclick={() => reconcileWithCurrent(true)}>{t(M['cookbook.native.keep_stock_draft'])}</Button>
            <Button type="button" variant="secondary" onclick={() => reconcileWithCurrent(false)}>{t(M['cookbook.native.use_current_stock_settings'])}</Button>
          </div>
        {:else}
          <Alert variant="warning">{t(M['cookbook.native.stale_stock_settings'])}</Alert>
          <div class="actions">
            <Button href="/operations/review" data-sveltekit-reload>{t(M['cookbook.native.use_current_stock_settings'])}</Button>
          </div>
        {/if}
      </div>
    {:else if canChoose}
      <!-- The search forms cannot sit inside the review form, so the fields sit
           beside them and join it by id. What is sent is the hidden draft. -->
      <Card>
        <div class="stack">
          <h2>{t(M['cookbook.native.default_location'])}</h2>
          {#if ready && paged(data.locationPage)}
            <div class="find">
              <span>{t(M['cookbook.native.find_location'])}</span>
              <NativeRecordPager scope="location" label={t(M['cookbook.native.find_location'])} state={data.locationPage} />
            </div>
          {/if}
          <div class="field">
            <FormGroup label={t(M['cookbook.native.stock_location'])} hint={t(M['cookbook.native.stock_location_hint'])} required error={missingLocation ? t(M['cookbook.native.recording_missing_location']) : undefined}>
              <Select bind:this={locationField} form={formId} name="location" bind:value={locationId} onchange={selectLocation} required>
                <option value="">{t(M['cookbook.native.choose_location'])}</option>
                {#if locationId && !data.locations.some(({ id }) => id === locationId)}
                  <option value={locationId}>{selectedLocation?.label ?? locationId}</option>
                {/if}
                {#each data.locations as location (location.id)}<option value={location.id}>{location.label}</option>{/each}
              </Select>
            </FormGroup>
          </div>
        </div>
      </Card>
      <Card>
        <div class="stack">
          <h2>{t(M['cookbook.native.product_units'])}</h2>
          <p>{t(M['cookbook.native.unit_hint'])}</p>
          {#if missingUnits}
            <div bind:this={unitsNotice} tabindex="-1">
              <Alert variant="error" title={t(M['cookbook.native.recording_missing_title'])}>{t(M['cookbook.native.recording_missing_units'])}</Alert>
            </div>
          {/if}
          {#if ready && paged(data.productPage)}
            <div class="find">
              <span>{t(M['cookbook.native.find_product'])}</span>
              <NativeRecordPager scope="products" label={t(M['cookbook.native.find_product'])} state={data.productPage} />
            </div>
          {/if}
          <div class="units">
            {#each data.products as item (item.id)}
              <FormGroup label={item.label}>
                <Input form={formId} name={`unit:${item.id}`} value={Object.hasOwn(units, item.id) ? units[item.id] : ''} oninput={(event) => updateUnit(item.id, event.currentTarget.value)} placeholder={t(M['cookbook.native.unit_example'])} />
              </FormGroup>
            {:else}
              <p>{t(M['cookbook.native.recording_no_match'])}</p>
            {/each}
          </div>
          {#if tooManyUnits}<Alert variant="error">{t(M['cookbook.native.too_many_units'])}</Alert>{/if}
        </div>
      </Card>
      <Form id={formId} action="?/review" method="POST" preventDefault={false} stagedReview={false} onsubmit={(event) => submitting(event, 'review')}>
        <Input name="expectedRevision" type="hidden" value={expectedRevision} interaction={false} />
        <Input name="expectedApprovalId" type="hidden" value={expectedApprovalId ?? ''} interaction={false} />
        <Input name="draft" type="hidden" value={JSON.stringify({
          locationId,
          skuUnits: Object.fromEntries(Object.entries(units).map(([id, unit]) => [id, unit.trim()])),
        })} interaction={false} />
        <noscript>{t(M['cookbook.native.stock_requires_javascript'])}</noscript>
        <Button type="submit" loading={busy === 'review'} disabled={!ready || tooManyUnits || busy !== ''} onclick={checkChoices}>{t(M['cookbook.native.review_button'])}</Button>
      </Form>
    {/if}
    {#if canChoose}{@render records()}{/if}
  {/if}
</main>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .review { display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); gap: var(--smrt-spacing-4); max-inline-size: 48rem; padding: var(--smrt-spacing-6); }
  .review > :global([data-smrt-component='PageHeader']) { margin-block-end: 0; }
  .stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--smrt-spacing-3); }
  .field { max-inline-size: 28rem; }
  .actions { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-2); }
  .find { display: grid; gap: var(--smrt-spacing-1); }
  .units { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr)); gap: var(--smrt-spacing-3); }
  h2, p, dl, dd { margin: 0; }
  dl { display: grid; gap: var(--smrt-spacing-2); }
  dl > div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--smrt-spacing-3); }
  dt, dd { overflow-wrap: anywhere; }
  @media (max-width: 30rem) {
    .review { padding: var(--smrt-spacing-4); }
  }
}

@layer smrt.theme {
  h2 { font: var(--smrt-typography-title-medium-font); }
  p, dt, details { color: var(--smrt-color-on-surface-variant); }
  .find > span { font: var(--smrt-typography-label-large-font); }
  [tabindex='-1']:focus { outline: none; }
}
</style>
