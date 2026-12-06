<script lang="ts">
import { E } from '../i18n.examples.js';
import { useI18n as useExampleI18n } from '../i18n-context.js';

const { t: exampleText } = useExampleI18n();

/** Generated-form showcase for ObjectForm, including a custom field snippet. */
import { Input } from '@happyvertical/smrt-ui/forms';
import type { ResolvedObjectFieldPolicy } from '../../types.js';
import {
  ObjectForm,
  ObjectFormSourceProvider,
  ObjectFormSourceRegistry,
} from '../index.js';
import type {
  ObjectFormFieldDefinition,
  ObjectFormFieldSnippetProps,
} from '../types.js';

const fields: Record<string, ObjectFormFieldDefinition> = {
  name: { type: 'text', required: true },
  sku: { type: 'text' },
  price: { type: 'decimal', ui: { group: 'Pricing', order: 3 } },
  active: { type: 'boolean', ui: { group: 'Publishing', order: 4 } },
  metadata: { type: 'json', ui: { group: 'Publishing', order: 5 } },
};

const policy: ResolvedObjectFieldPolicy = {
  objectRef: '@happyvertical/smrt-products:Product',
  fields: {
    name: {
      fieldName: 'name',
      hasDefault: false,
      defaultValue: undefined,
      visibility: 'basic',
      help: 'A customer-facing product name.',
      helpKey: E['fields.examples.product_generated_name_help'],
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
      help: 'Uses a custom snippet renderer.',
      helpKey: E['fields.examples.product_generated_sku_help'],
      label: 'SKU',
      labelKey: E['fields.examples.product_sku'],
      order: 2,
      group: null,
      locked: false,
      required: false,
    },
    price: {
      fieldName: 'price',
      hasDefault: false,
      defaultValue: undefined,
      visibility: 'advanced',
      help: null,
      label: 'Price',
      labelKey: E['fields.examples.product_price'],
      order: 3,
      group: 'Pricing',
      locked: false,
      required: false,
    },
    active: {
      fieldName: 'active',
      hasDefault: true,
      defaultValue: true,
      visibility: 'advanced',
      help: null,
      label: 'Active',
      labelKey: E['fields.examples.product_active'],
      order: 4,
      group: 'Publishing',
      locked: false,
      required: false,
    },
    metadata: {
      fieldName: 'metadata',
      hasDefault: false,
      defaultValue: undefined,
      visibility: 'advanced',
      help: 'Structured publishing metadata.',
      helpKey: E['fields.examples.product_metadata_help'],
      label: 'Metadata',
      labelKey: E['fields.examples.product_metadata'],
      order: 5,
      group: 'Publishing',
      locked: false,
      required: false,
    },
  },
};

const source = new ObjectFormSourceRegistry({
  resolveBatch: async () => ({ policies: { [policy.objectRef]: policy } }),
});
source.register({ objectRef: policy.objectRef, fields });

let record = $state<Record<string, unknown>>({});
const groupLabels = $derived({
  Pricing: exampleText(E['fields.examples.product_pricing_group']),
  Publishing: exampleText(E['fields.examples.product_publishing_group']),
});
</script>

{#snippet skuRenderer(props: ObjectFormFieldSnippetProps)}
  <Input
    id="sku"
    name="sku"
    value={String(props.value ?? '')}
    disabled={props.disabled}
    aria-label={exampleText(E["fields.examples.svelte_playground_objectformpreview_svelte_1"])}
    oninput={(event) => props.setValue((event.currentTarget as HTMLInputElement).value.toUpperCase())}
  />
{/snippet}

<section class="smrt-object-form-preview__root" data-smrt-component="ObjectFormPreview">
  <h2>{exampleText(E["fields.examples.svelte_playground_objectformpreview_svelte_2"])}</h2>
  <p>
    {exampleText(E["fields.examples.svelte_playground_objectformpreview_svelte_3"])}
  </p>
  <ObjectFormSourceProvider {source}>
    <ObjectForm
      objectRef={policy.objectRef}
      bind:value={record}
      {groupLabels}
      renderers={{ sku: skuRenderer }}
    />
  </ObjectFormSourceProvider>
  <output class="smrt-object-form-preview__output" data-smrt-part="status">{JSON.stringify(record)}</output>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-object-form-preview__root {
    display: grid;
    gap: var(--smrt-spacing-3, 0.75rem);
    max-width: 40rem;
  }
  h2, p {
    margin: 0;
  }
  .smrt-object-form-preview__output {
    overflow-wrap: anywhere;
  }
}

@layer smrt.theme {
  .smrt-object-form-preview__output {
    font: var(--smrt-typography-body-small-font, monospace);
    color: var(--smrt-color-on-surface-variant, currentColor);
  }
}

</style>
