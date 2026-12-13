<script lang="ts">
import InvoiceEditor from '../../src/svelte/components/InvoiceEditor.svelte';
import { Form } from '@happyvertical/smrt-ui/forms';
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { InvoiceEditorProps } from '../../src/svelte/invoices/types.js';
setI18nContext(createI18nContext({ locale: 'en-CA' }));
let { initial, colorScheme = 'light' }: { initial: InvoiceEditorProps; colorScheme?: 'light' | 'dark' } = $props();
</script>
<div data-theme="material" data-color-scheme={colorScheme}>
  <InvoiceEditor
    hiddenFields={[{ name: 'requestId', value: 'keep-request' }, { name: 'tenantId', value: 'keep-tenant' }]}
    {...initial} />
  <Form data-testid="unrelated-form" preventDefault={false} stagedReview={false}>
    <span>Unrelated native form</span>
  </Form>
</div>
