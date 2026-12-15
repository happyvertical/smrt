<script lang="ts">
import { Button } from '@happyvertical/smrt-ui';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import {
  BUSINESS_SETTING_KEYS,
  type BusinessSettingKey,
  type BusinessSettingsPatch,
  type BusinessSettingValues,
  type DocumentNumberingPolicy,
} from '../../engine/business-settings.js';
import type { WorkbookBusinessSuggestion } from '../../engine/workbook-business-evidence.js';
import { M } from '../../i18n/messages.js';

interface Props {
  values: BusinessSettingValues;
  required?: BusinessSettingKey[];
  suggestions?: WorkbookBusinessSuggestion[];
  busy?: boolean;
  onsubmit: (patch: BusinessSettingsPatch) => void;
}

let {
  values,
  required,
  suggestions = [],
  busy = false,
  onsubmit,
}: Props = $props();
let form: HTMLFormElement;
const { t } = useI18n();
const uid = $props.id();
const workbook = $derived(required !== undefined);
const textFields = [
  'organizationName',
  'organizationAddress',
  'contactEmail',
  'invoiceTerms',
] as const;
type NumberingKey = 'invoiceNumbering' | 'purchaseOrderNumbering';
const numberingFields = ['invoiceNumbering', 'purchaseOrderNumbering'] as const;
let taxMode = $state(untrack(() => values.invoiceTax?.mode ?? ''));
let series = $state(
  untrack(() => ({
    invoiceNumbering: Boolean(values.invoiceNumbering),
    purchaseOrderNumbering: Boolean(values.purchaseOrderNumbering),
  })),
);

const label = (key: BusinessSettingKey) =>
  t(M[`app_shell.business_settings.${key}`]);

function useSuggestion(suggestion: WorkbookBusinessSuggestion) {
  const input = form.elements.namedItem(suggestion.key);
  if (
    input instanceof HTMLInputElement ||
    input instanceof HTMLTextAreaElement
  ) {
    input.value = suggestion.value;
    input.focus();
  }
}

function submit(event: SubmitEvent) {
  event.preventDefault();
  const data = new FormData(event.currentTarget as HTMLFormElement);
  const read = (name: string) => String(data.get(name) ?? '').trim();
  const next: BusinessSettingsPatch = {};
  for (const key of textFields) {
    if (data.has(key)) next[key] = read(key) || null;
  }
  if (!workbook) {
    next.invoiceDueDays = read('invoiceDueDays')
      ? Number(read('invoiceDueDays'))
      : null;
    next.invoiceTax =
      taxMode === 'none'
        ? { mode: 'none' }
        : taxMode === 'rate'
          ? {
              mode: 'rate',
              basisPoints: Math.round(Number(read('taxRate')) * 100),
            }
          : null;
    for (const key of numberingFields) {
      next[key] = series[key]
        ? {
            prefix: read(`${key}-prefix`),
            includeYear: data.has(`${key}-year`),
            padding: Number(read(`${key}-padding`)),
            startAt: Number(read(`${key}-start`)),
            ...(data.has(`${key}-manual`) ? { allowManual: true } : {}),
          }
        : null;
    }
  }
  const edits = BUSINESS_SETTING_KEYS.flatMap((key) =>
    Object.hasOwn(next, key) &&
    JSON.stringify(next[key] ?? null) !== JSON.stringify(values[key] ?? null)
      ? [[key, next[key]]]
      : [],
  );
  onsubmit(Object.fromEntries(edits));
}
</script>

<form class="smrt-app-shell__business-settings-form" bind:this={form} onsubmit={submit}>
  <fieldset disabled={busy} class="smrt-app-shell__business-settings-fields">
    {#each textFields as key (key)}
      {#if !workbook || required?.includes(key)}
        {@const suggestion = suggestions.find((item) => item.key === key)}
        <div class="smrt-app-shell__business-settings-field">
          <label for="{uid}-{key}">{label(key)}</label>
          {#if key === 'organizationAddress'}
            <textarea id="{uid}-{key}" name={key} value={values[key] ?? ''} rows="3" maxlength="500" required={required?.includes(key)} autocomplete="street-address"></textarea>
          {:else}
            <input id="{uid}-{key}" name={key} value={values[key] ?? ''} type={key === 'contactEmail' ? 'email' : 'text'}
              maxlength={key === 'invoiceTerms' ? 500 : key === 'contactEmail' ? 254 : 160}
              required={required?.includes(key)} autocomplete={key === 'organizationName' ? 'organization' : key === 'contactEmail' ? 'email' : 'off'} />
          {/if}
          {#if values[key]}
            <small>{t(M['app_shell.business_settings.confirmed'])}</small>
          {:else if workbook && suggestion}
            <small id="{uid}-{key}-suggestion" class="smrt-app-shell__business-setting-suggestion">
              {t(M['app_shell.business_settings.workbook_suggestion'], {
                value: suggestion.value, sheet: suggestion.sheet, cell: suggestion.cell,
              })}
            </small>
            <Button type="button" variant="ghost" aria-describedby="{uid}-{key}-suggestion"
              disabled={busy} onclick={() => useSuggestion(suggestion)}>
              {t(M['app_shell.business_settings.use_workbook_suggestion'], { field: label(key) })}
            </Button>
          {/if}
        </div>
      {/if}
    {/each}
    {#if !workbook}
      <div class="smrt-app-shell__business-settings-field">
        <label for="{uid}-days">{label('invoiceDueDays')}</label>
        <input id="{uid}-days" name="invoiceDueDays" type="number" min="0" max="365" step="1" value={values.invoiceDueDays ?? ''} />
      </div>
      <div class="smrt-app-shell__business-settings-field">
        <label for="{uid}-tax">{label('invoiceTax')}</label>
        <select id="{uid}-tax" bind:value={taxMode}>
          <option value="">{t(M['app_shell.business_settings.deferred'])}</option>
          <option value="none">{t(M['app_shell.business_settings.explicit_no_tax'])}</option>
          <option value="rate">{t(M['app_shell.business_settings.explicit_tax_rate'])}</option>
        </select>
      </div>
      {#if taxMode === 'rate'}
        <div class="smrt-app-shell__business-settings-field">
          <label for="{uid}-rate">{t(M['app_shell.business_settings.tax_percent'])}</label>
          <input id="{uid}-rate" name="taxRate" type="number" min="0" max="100" step="0.01"
            value={values.invoiceTax?.mode === 'rate' ? values.invoiceTax.basisPoints / 100 : ''} required />
        </div>
      {/if}
      {#each numberingFields as key (key)}
        {@render numbering(key, values[key])}
      {/each}
    {/if}
  </fieldset>
  <Button type="submit" disabled={busy}>
    {t(M[workbook ? 'app_shell.business_settings.submit_confirmation' : 'app_shell.business_settings.submit_review'])}
  </Button>
</form>

{#snippet numbering(key: NumberingKey, value: DocumentNumberingPolicy | undefined)}
  <fieldset class="smrt-app-shell__business-settings-fields smrt-app-shell__business-numbering">
    <legend>{label(key)}</legend>
    <label class="smrt-app-shell__business-checkbox">
      <input type="checkbox" bind:checked={series[key]} />
      {t(M['app_shell.business_settings.set_policy'])}
    </label>
    {#if series[key]}
      <div class="smrt-app-shell__business-settings-field">
        <label for="{uid}-{key}-prefix">{t(M['app_shell.business_settings.prefix'])}</label>
        <input id="{uid}-{key}-prefix" name="{key}-prefix" value={value?.prefix ?? ''}
          maxlength="20" pattern={'[A-Za-z0-9][A-Za-z0-9\\-]{0,19}'} required />
      </div>
      <div class="smrt-app-shell__business-settings-field">
        <label for="{uid}-{key}-padding">{t(M['app_shell.business_settings.padding'])}</label>
        <input id="{uid}-{key}-padding" name="{key}-padding" type="number" min="1" max="12" step="1" value={value?.padding ?? ''} required />
      </div>
      <div class="smrt-app-shell__business-settings-field">
        <label for="{uid}-{key}-start">{t(M['app_shell.business_settings.start'])}</label>
        <input id="{uid}-{key}-start" name="{key}-start" type="number" min="1" max="999999999999" step="1" value={value?.startAt ?? ''} required />
      </div>
      <label class="smrt-app-shell__business-checkbox">
        <input type="checkbox" name="{key}-year" checked={value?.includeYear ?? false} />
        {t(M['app_shell.business_settings.include_year'])}
      </label>
      <label class="smrt-app-shell__business-checkbox">
        <input type="checkbox" name="{key}-manual" checked={value?.allowManual ?? false} />
        {t(M['app_shell.business_settings.manual'])}
      </label>
    {/if}
  </fieldset>
{/snippet}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell__business-settings-form,
  .smrt-app-shell__business-settings-fields,
  .smrt-app-shell__business-settings-field {
    display: grid;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-app-shell__business-settings-form {
    justify-items: start;
    max-inline-size: 36rem;
  }
  .smrt-app-shell__business-settings-fields {
    margin: 0;
    min-inline-size: 0;
    padding: 0;
    width: 100%;
  }
  .smrt-app-shell__business-numbering {
    padding-block: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-app-shell__business-settings-field {
    min-inline-size: 0;
    padding-block: var(--smrt-spacing-1, 0.25rem);
  }
  .smrt-app-shell__business-setting-suggestion {
    overflow-wrap: anywhere;
  }
  .smrt-app-shell__business-checkbox {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
}
@layer smrt.theme {
  .smrt-app-shell__business-settings-fields {
    border: 0;
  }
  .smrt-app-shell__business-numbering {
    border-block-start: var(--smrt-hairline);
  }
}
</style>
