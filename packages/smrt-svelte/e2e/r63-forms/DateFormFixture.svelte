<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import DateTimeInput from '../../src/components/forms/DateTimeInput.svelte';
import Form from '../../src/components/forms/Form.svelte';
import { createAppState } from '../../src/state/app-state.svelte.js';
import { setAppStateContext } from '../../src/state/context.js';

const app = createAppState({ initialMode: 'smrt' });
setAppStateContext(app);
void app.initialize();

const i18n = setI18nContext(createI18nContext({ locale: 'en', messages: {} }));
let date = $state('2026-12-04');
let timestamp = $state('2026-12-04T13:42:17.123');
let changes = $state<string[]>([]);
let submitted = $state<Record<string, unknown>>({});
let form: ReturnType<typeof Form> | undefined = $state();
let inspected = $state('');

function inspectDate() {
  const control = form?.getInteractionRegistry().get({
    formId: 'date-contract',
    controlId: 'date',
  });
  inspected = JSON.stringify({
    disabled: control?.state.disabled,
    readonly: control?.state.readonly,
  });
}
</script>

<button type="button" onclick={() => i18n.snapshot = {
  locale: i18n.locale === 'en' ? 'es' : 'en', messages: {},
}}>Switch fixture locale</button>
<button type="button" onclick={() => app.setMode('default')}>Use native picker</button>
<button type="button" onclick={inspectDate}>Inspect date control</button>
<output aria-label="Control state">{inspected}</output>
<output aria-label="Date change callbacks">{JSON.stringify(changes)}</output>
<output aria-label="Bound date">{date}</output>
<output aria-label="Rich submitted values">{JSON.stringify(submitted)}</output>

<Form id="date-contract" bind:this={form} onsubmit={(values) => { submitted = values; }}>
  <DateTimeInput name="date" label="Calendar date" includeTime={false}
    bind:value={date} onchange={(value) => { changes = [...changes, value]; }} />
  <DateTimeInput name="stamp" label="Precise local time" bind:value={timestamp} />
  <DateTimeInput name="optional" label="Optional date" includeTime={false} />
  <DateTimeInput name="disabled-date" label="Disabled date" disabled value="2026-12-03" includeTime={false} />
  <fieldset disabled>
    <DateTimeInput name="fieldset-date" label="Fieldset date" value="2026-12-02" includeTime={false} />
  </fieldset>
  <button type="submit">Submit rich form</button>
</Form>

<form id="other-form">
  <DateTimeInput name="other-date" label="Other form date" value="2026-12-01" includeTime={false} />
</form>
