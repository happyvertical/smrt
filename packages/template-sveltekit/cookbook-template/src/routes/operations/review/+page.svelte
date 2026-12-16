<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../../lib/i18n/cookbook.js';
import { Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data, form }: PageProps = $props();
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
      {#each form.review.units as unit (unit.label)}<li>{unit.label}: {unit.unit}</li>{/each}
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
      <Input name="settings" type="hidden" value={form.review.settings} interaction={false} />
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
    {:else if !data.locations.length}
      <h2>{t(M['cookbook.native.first_location'])}</h2>
      <p>{t(M['cookbook.native.name_location'])}</p>
      <Form action="?/reviewLocation" method="POST" preventDefault={false} stagedReview={false}>
        <Input name="operationId" type="hidden" value={form?.setupOperationId ?? data.setupOperationId} interaction={false} />
        <FormGroup label={t(M['cookbook.native.location_name'])} required>
          <Input name="name" value="Main stock" maxlength={80} required />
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
    {#if !data.products.length}
      <p>{t(M['cookbook.native.missing_products'])}</p>
    {/if}
    {#if data.locations.length && data.products.length}
      <Form action="?/review" method="POST" preventDefault={false} stagedReview={false}>
        <FormGroup label={t(M['cookbook.native.default_location'])} required>
          <Select name="location" value={data.locations.length === 1 ? data.locations[0].id : ''} required>
            <option value="">{t(M['cookbook.native.choose_location'])}</option>
            {#each data.locations as location (location.id)}<option value={location.id}>{location.label}</option>{/each}
          </Select>
        </FormGroup>
        <h2>{t(M['cookbook.native.product_units'])}</h2>
        <p>{t(M['cookbook.native.unit_hint'])}</p>
        {#each data.products as item (item.id)}
          <FormGroup label={item.label}>
            <Input name={`unit:${item.id}`} placeholder={t(M['cookbook.native.unit_example'])} />
          </FormGroup>
        {/each}
        <Button type="submit">{t(M['cookbook.native.review_button'])}</Button>
      </Form>
    {/if}
  {/if}
</main>

<style>
  .review { display: grid; justify-items: start; gap: var(--smrt-spacing-4); margin: var(--smrt-spacing-4); }
  .setup-links { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-2); }
</style>
