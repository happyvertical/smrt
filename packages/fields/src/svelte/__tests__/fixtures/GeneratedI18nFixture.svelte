<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { spanishMessages } from '../../../i18n/spanish.js';
import type { ResolvedObjectFieldPolicy } from '../../../types.js';
import FormHelp from '../../components/FormHelp.svelte';
import ObjectForm from '../../components/ObjectForm.svelte';

const i18n = setI18nContext(
  createI18nContext({ locale: 'es', messages: spanishMessages }),
);
const policy: ResolvedObjectFieldPolicy = {
  objectRef: '@test:Localized',
  fields: Object.fromEntries(
    ['metadata', 'notes'].map((name, index) => [
      name,
      {
        fieldName: name,
        hasDefault: false,
        defaultValue: undefined,
        visibility: index ? ('advanced' as const) : ('basic' as const),
        help: null,
        label: index ? 'Notas' : 'Metadatos',
        order: index,
        group: null,
        locked: false,
        required: false,
      },
    ]),
  ),
};
</script>

<button onclick={() => i18n.snapshot = { locale: 'en', messages: {} }}>Switch locale</button>
<ObjectForm objectRef={policy.objectRef} {policy} fields={{ metadata: { type: 'json' }, notes: { type: 'text' } }}>
  {#snippet actions()}<FormHelp />{/snippet}
</ObjectForm>
