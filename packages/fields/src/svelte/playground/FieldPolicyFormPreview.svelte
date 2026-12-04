<script lang="ts">
import { E } from '../i18n.examples.js';
import { useI18n as useExampleI18n } from '../i18n-context.js';

const { t: exampleText } = useExampleI18n();

/**
 * Playground preview (#2048 AC1): a hand-written widget form that adopts
 * PolicyField on a subset of its fields WITHOUT giving up its markup.
 *
 * The resolved policy is passed as a prop (the headless contract — the app
 * supplies the policy, no smrt-web import). Two fields adopt PolicyField
 * (name, sku) to gain help hints + required markers + prefill; the remaining
 * fields stay as raw hand-written markup, proving "unwrapped fields keep
 * working untouched" and "no layout change".
 *
 * The Basic/Advanced switch + disclosure + form help demonstrate the mode UX
 * and glossary affordances layered over the same hand-written form.
 */
import { Input, Textarea } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { ResolvedObjectFieldPolicy } from '../../types.js';
import {
  AdvancedFields,
  FieldPolicyProvider,
  FormHelp,
  ModeSwitch,
  PolicyField,
} from '../index.js';

/**
 * A resolved policy shaped exactly like `resolveFieldPolicy()` / the
 * `resolveBatch` endpoint response. In a real app this comes from the server
 * or the batch endpoint; here it is a static fixture for the mock playground.
 */
const resolvedPolicy: ResolvedObjectFieldPolicy = {
  objectRef: '@happyvertical/smrt-products:Product',
  fields: {
    name: {
      fieldName: 'name',
      hasDefault: false,
      defaultValue: undefined,
      visibility: 'basic',
      help: 'The customer-facing product name. Keep it short and unique.',
      helpKey: E['fields.examples.product_handwritten_name_help'],
      label: 'Product name',
      labelKey: E['fields.examples.product_name'],
      order: 1,
      group: null,
      locked: false,
      required: true,
    },
    sku: {
      fieldName: 'sku',
      hasDefault: true,
      defaultValue: 'SKU-0000',
      visibility: 'basic',
      help: 'Stock-keeping unit. Auto-prefilled from the code default.',
      helpKey: E['fields.examples.product_handwritten_sku_help'],
      label: 'SKU',
      labelKey: E['fields.examples.product_sku'],
      order: 2,
      group: null,
      locked: false,
      required: false,
    },
    wholesalePrice: {
      fieldName: 'wholesalePrice',
      hasDefault: true,
      defaultValue: 0,
      visibility: 'advanced',
      help: 'Per-unit price for wholesale channels. Hidden in basic mode.',
      helpKey: E['fields.examples.product_wholesale_price_help'],
      label: 'Wholesale price',
      labelKey: E['fields.examples.product_wholesale_price'],
      order: 3,
      group: 'pricing',
      locked: false,
      required: false,
    },
    reorderPoint: {
      fieldName: 'reorderPoint',
      hasDefault: false,
      defaultValue: undefined,
      visibility: 'advanced',
      help: 'Inventory level that triggers a reorder suggestion.',
      helpKey: E['fields.examples.product_reorder_point_help'],
      label: 'Reorder point',
      labelKey: E['fields.examples.product_reorder_point'],
      order: 4,
      group: 'inventory',
      locked: false,
      required: false,
    },
  },
};

let name = $state('');
let sku = $state('');
let wholesalePrice = $state('');
let reorderPoint = $state('');
// A raw, unwrapped field — deliberately NOT wrapped in PolicyField.
let rawNotes = $state('');

let submitted = $state<{ name: string; sku: string } | null>(null);

function handleSubmit() {
  submitted = { name, sku };
}
</script>

<section class="smrt-field-policy-form-preview__root" data-smrt-component="FieldPolicyFormPreview">
  <!--
    ONE provider, extended over the header too. FormHelp assembles its glossary
    from the provider context and must live inside it; the provider renders no
    markup of its own, so covering the header costs no layout. Do not add a
    second provider to reach it — a nested one shadows this mode store — #2272.
  -->
  <FieldPolicyProvider policy={resolvedPolicy} mode="basic">
    <header class="smrt-field-policy-form-preview__header" data-smrt-part="header">
      <h2>{exampleText(E["fields.examples.svelte_playground_fieldpolicyformpreview_svelte_1"])}</h2>
      <p class="smrt-field-policy-form-preview__description" data-smrt-part="description">
        {exampleText(E["fields.examples.svelte_playground_fieldpolicyformpreview_svelte_2"])}
      </p>
      <FormHelp
        objectDescription={exampleText(E['fields.examples.product_description'])}
      />
    </header>

    <div class="smrt-field-policy-form-preview__toolbar" data-smrt-part="actions">
      <ModeSwitch />
    </div>

    <form class="smrt-field-policy-form-preview__form" data-smrt-part="body" onsubmit={(e) => { e.preventDefault(); handleSubmit(); }}>
      <!-- Adopted field: gets label, help hint, required marker from the policy -->
      <PolicyField name="name">
        <Input id="name" name="name" bind:value={name} placeholder={exampleText(E["fields.examples.svelte_playground_fieldpolicyformpreview_svelte_3"])} />
      </PolicyField>

      <!-- Adopted field: prefilled with the resolved default on new records -->
      <PolicyField name="sku">
        <Input id="sku" name="sku" bind:value={sku} />
      </PolicyField>

      <!-- Unwrapped hand-written field — keeps working untouched -->
      <div class="smrt-field-policy-form-preview__field" data-smrt-part="field">
        <label for="rawNotes">{exampleText(E["fields.examples.svelte_playground_fieldpolicyformpreview_svelte_4"])}</label>
        <Textarea
          id="rawNotes"
          name="rawNotes"
          bind:value={rawNotes}
          placeholder={exampleText(E["fields.examples.svelte_playground_fieldpolicyformpreview_svelte_5"])}
        />
      </div>

      <!-- Advanced-tier fields live in the disclosure -->
      <AdvancedFields>
        <PolicyField name="wholesalePrice">
          <Input id="wholesalePrice" name="wholesalePrice" type="number" bind:value={wholesalePrice} />
        </PolicyField>
        <PolicyField name="reorderPoint">
          <Input id="reorderPoint" name="reorderPoint" type="number" bind:value={reorderPoint} />
        </PolicyField>
      </AdvancedFields>

      <div class="smrt-field-policy-form-preview__actions" data-smrt-part="actions">
        <Button type="submit">{exampleText(E["fields.examples.svelte_playground_fieldpolicyformpreview_svelte_6"])}</Button>
      </div>
    </form>

    {#if submitted}
      <p class="smrt-field-policy-form-preview__status" data-smrt-part="status" role="status">{exampleText(E["fields.examples.saved_product"], { name: submitted.name || exampleText(E["fields.examples.unnamed"]), sku: submitted.sku || exampleText(E["fields.examples.auto"]) })}</p>
    {/if}
  </FieldPolicyProvider>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-field-policy-form-preview__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-4, 1rem);
    max-width: 40rem;
  }
  .smrt-field-policy-form-preview__header h2 {
    margin: 0 0 var(--smrt-spacing-1, 0.25rem);
  }
  .smrt-field-policy-form-preview__description {
    margin: 0 0 var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-field-policy-form-preview__toolbar {
    display: flex;
    justify-content: flex-end;
    margin-bottom: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-field-policy-form-preview__form {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-field-policy-form-preview__field {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  .smrt-field-policy-form-preview__actions {
    display: flex;
    gap: var(--smrt-spacing-2, 0.5rem);
    padding-top: var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
  .smrt-field-policy-form-preview__header h2 {
    font: var(--smrt-typography-headline-small-font, inherit);
  }
  .smrt-field-policy-form-preview__description {
    font: var(--smrt-typography-body-medium-font, inherit);
    color: var(--smrt-color-on-surface-variant, currentColor);
  }
  .smrt-field-policy-form-preview__field label {
    font: var(--smrt-typography-label-large-font, inherit);
    color: var(--smrt-color-on-surface, currentColor);
  }
  .smrt-field-policy-form-preview__status {
    font: var(--smrt-typography-body-medium-font, inherit);
    color: var(--smrt-color-primary);
  }
}

</style>
