<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { spanishMessages } from '../../../i18n/spanish.js';
import type { FieldPolicyEditorState } from '../../../types.js';
import FieldPolicyEditor from '../../components/FieldPolicyEditor.svelte';
import FieldPolicyGearButton from '../../components/FieldPolicyGearButton.svelte';
import FieldPolicySuggestionQueue from '../../components/FieldPolicySuggestionQueue.svelte';
import { setFieldPolicyGearContext } from '../../gear-context.svelte.js';

let {
  fail = false,
  direction = 'ltr',
}: { fail?: boolean; direction?: 'ltr' | 'rtl' } = $props();
const i18n = setI18nContext(
  createI18nContext({ locale: 'es', messages: spanishMessages }),
);
let count = $state(2);
setFieldPolicyGearContext({
  state: null,
  error: null,
  open: false,
  canEdit: true,
  get pendingSuggestionCount() {
    return count;
  },
  show() {},
  hide() {},
  async reload() {},
});
const policyState: FieldPolicyEditorState = {
  capabilities: { manage: true, personalize: true },
  personalLowerDefaultUsable: { title: false },
  policy: {
    objectRef: '@test:Record',
    fields: {
      title: {
        fieldName: 'title',
        hasDefault: false,
        defaultValue: undefined,
        visibility: 'basic',
        help: 'User-authored help',
        label: 'Host title',
        order: 1,
        group: null,
        locked: false,
        required: true,
      },
    },
    layers: { title: [] },
  },
  rows: { app: [], tenant: [], user: [] },
};
const adapter = {
  async load() {
    return policyState;
  },
  async create() {},
  async update() {},
  async delete() {},
};
const suggestions = {
  async pendingSuggestions() {
    return fail ? {} : { suggestions: [], total: 0 };
  },
  async acceptSuggestion() {},
  async dismissSuggestion() {},
};
</script>
<div dir={direction} lang={i18n.locale}>
<button onclick={() => i18n.snapshot={locale:i18n.locale==='es'?'en':'es',messages:i18n.locale==='es'?{}:spanishMessages}}>Switch locale</button>
<button onclick={() => count = count === 1 ? 2 : 1}>Switch count</button>
<FieldPolicyGearButton />
<FieldPolicySuggestionQueue adapter={suggestions} />
<FieldPolicyEditor state={policyState} {adapter} fields={{title:{type:'text',required:true}}} onclose={() => {}} onmutated={async () => {}} />
</div>
