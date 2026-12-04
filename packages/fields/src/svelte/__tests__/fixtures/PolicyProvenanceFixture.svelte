<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { spanishMessages } from '../../../i18n/spanish.js';
import { resolveFieldPolicyLayers } from '../../../policy.js';
import FieldPolicyProvider from '../../components/FieldPolicyProvider.svelte';
import FormHelp from '../../components/FormHelp.svelte';
import PolicyField from '../../components/PolicyField.svelte';

const dictionaries = {
  es: {
    ...spanishMessages,
    'test.label': 'Etiqueta',
    'test.help': 'Ayuda de código',
  },
  en: { 'test.label': 'Title', 'test.help': 'Code help' },
};
const store = setI18nContext(
  createI18nContext({ locale: 'es', messages: dictionaries.es }),
);
let overridden = $state(false);
const policy = $derived(
  resolveFieldPolicyLayers(
    '@test:Record',
    new Map([
      [
        'title',
        {
          type: 'text',
          description: 'Code help',
          descriptionKey: 'test.help',
          labelKey: 'test.label',
        },
      ],
    ]),
    overridden
      ? [
          {
            layer: 'tenant',
            rows: new Map([
              [
                'title',
                { fieldName: 'title', help: 'Code help', label: 'Title' },
              ],
            ]),
          },
        ]
      : [],
  ),
);
</script>
<button onclick={() => store.snapshot={locale:store.locale==='es'?'en':'es',messages:store.locale==='es'?dictionaries.en:dictionaries.es}}>Switch locale</button>
<button onclick={() => overridden=true}>Apply literal override</button>
<FieldPolicyProvider {policy}>
  <PolicyField name="title"><input id="title" /></PolicyField>
  <FormHelp />
</FieldPolicyProvider>
