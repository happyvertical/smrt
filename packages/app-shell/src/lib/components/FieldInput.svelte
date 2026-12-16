<script lang="ts">
import {
  type DictationFieldOptions,
  Input,
} from '@happyvertical/smrt-ui/forms';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';
import { localizeStoredMessage } from '../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { recordLabel, sortByLabel } = $derived(
  createLocalizedFields(shellT, shellI18n.locale),
);

import type { FieldSpec, FormValue } from '#lib/ui/fields.js';
import { createLocalizedFields } from '#lib/ui/fields.js';
import { minorToInput } from '#lib/ui/money.js';
import type { ModelInfo, RecordRow } from '#lib/ui/types.js';

interface Props {
  id: string;
  spec: FieldSpec;
  value: FormValue;
  error?: string;
  /** Records of the referenced model (reference fields). */
  options?: RecordRow[];
  /** The referenced model, to label its records. */
  refModel?: ModelInfo;
  disabled?: boolean;
  dictation?: DictationFieldOptions;
}

let {
  id,
  spec,
  value = $bindable(),
  error = '',
  options = [],
  refModel,
  disabled = false,
  dictation,
}: Props = $props();

const ordered = $derived(sortByLabel(refModel, options));
const hintId = $derived(`${id}-hint`);
const errorId = $derived(`${id}-error`);
const describedBy = $derived(
  [error ? errorId : '', hintFor(spec) ? hintId : '']
    .filter(Boolean)
    .join(' ') || undefined,
);

function hintFor(s: FieldSpec): string {
  if (s.kind === 'money')
    return shellT(
      ShellM[
        s.money
          ? 'app_shell.fields.currency_example'
          : 'app_shell.fields.amount_example'
      ],
      {
        currency: s.money?.currency,
        example: minorToInput(
          125 * 10 ** Math.max(0, (s.money?.scale ?? 2) - 1),
          s.money?.scale,
        ),
      },
    );
  if (s.kind === 'json')
    return shellT(ShellM['app_shell.field_input.json_for_example_a_1']);
  return '';
}
</script>

<div class="smrt-app-shell__field" data-smrt-component="FieldInput">
  {#if spec.kind === 'checkbox'}
    <label class="smrt-app-shell__check" data-smrt-part="label">
      <input
        {id}
        type="checkbox"
        {disabled}
        checked={value === true}
        onchange={(e) => (value = e.currentTarget.checked)}
        aria-describedby={describedBy}
      />
      <span>{spec.label}</span>
    </label>
  {:else}
    <label for={id}>
      {spec.label}{#if spec.required}<span class="smrt-app-shell__req" aria-hidden="true" data-smrt-part="label"> *</span
        ><span class="smrt-field-input__sr" data-smrt-part="label"> {shellT(ShellM["app_shell.field_input.required"])}</span>{/if}
    </label>
    {#if spec.kind === 'select'}
      <select
        {id}
        class="smrt-app-shell__input"
        {disabled}
        bind:value
        aria-invalid={error ? 'true' : undefined}
        aria-required={spec.required}
        aria-describedby={describedBy} data-smrt-part="input"
      >
        <option value="">{spec.required ? shellT(ShellM["app_shell.field_input.choose"]) : shellT(ShellM["app_shell.field_input.none"])}</option>
        {#each spec.choices as choice (choice)}
          <option value={choice}>{choice}</option>
        {/each}
      </select>
    {:else if spec.kind === 'reference'}
      <select
        {id}
        class="smrt-app-shell__input"
        {disabled}
        bind:value
        aria-invalid={error ? 'true' : undefined}
        aria-required={spec.required}
        aria-describedby={describedBy} data-smrt-part="input"
      >
        <option value="">{spec.required ? shellT(ShellM["app_shell.field_input.choose"]) : shellT(ShellM["app_shell.field_input.none"])}</option>
        {#each ordered as option (option.id)}
          <option value={option.id}>{recordLabel(refModel, option)}</option>
        {/each}
        {#if typeof value === 'string' && value && !options.some((o) => o.id === value)}
          <option {value}>{value} {shellT(ShellM["app_shell.field_input.not_found"])}</option>
        {/if}
      </select>
    {:else if spec.kind === 'json'}
      <textarea
        {id}
        class="smrt-app-shell__input"
        {disabled}
        spellcheck="false"
        bind:value
        aria-invalid={error ? 'true' : undefined}
        aria-required={spec.required}
        aria-describedby={describedBy} data-smrt-part="input"
      ></textarea>
    {:else if dictation && !disabled && spec.kind === 'text'}
      <Input
        {id}
        type="text"
        {dictation}
        interaction={false}
        bind:value={() => String(value ?? ''), (next) => (value = String(next ?? ''))}
        aria-invalid={error ? 'true' : undefined}
        aria-required={spec.required}
        aria-describedby={describedBy}
      />
    {:else}
      <input
        {id}
        class="smrt-app-shell__input"
        {disabled}
        bind:value
        type={spec.kind === 'date'
          ? 'date'
          : spec.kind === 'number' || spec.kind === 'integer'
            ? 'number'
            : 'text'}
        step={spec.kind === 'integer' ? '1' : spec.kind === 'number' ? 'any' : undefined}
        inputmode={spec.kind === 'money' ? 'decimal' : undefined}
        aria-invalid={error ? 'true' : undefined}
        aria-required={spec.required}
        aria-describedby={describedBy} data-smrt-part="input"
      />
    {/if}
  {/if}
  {#if hintFor(spec)}<p class="smrt-app-shell__hint" id={hintId} data-smrt-part="hint">{hintFor(spec)}</p>{/if}
  {#if error}<p class="smrt-app-shell__error" id={errorId} data-smrt-part="error">{localizeStoredMessage(error,shellT)}</p>{/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-field-input__sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}

@layer smrt.theme {
}
</style>
