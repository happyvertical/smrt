<!--
  The form of one operation a package's recipe publishes: the fields of its
  `OperationFormView` (`forms.ts`), the rows of its list, and the hidden key
  that makes sending it twice safe. It posts like any form; a host that sends
  the input itself reads the submit event's form data with
  `parseOperationForm` and stops the event.
-->
<script lang="ts">
import {
  Checkbox,
  Form,
  FormGroup,
  Input,
  Select,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../i18n/strings.operations.js';
import {
  type OperationChoice,
  type OperationFormView,
  removeRowField,
} from './forms.js';

type Field = OperationFormView['fields'][number];

let {
  view,
  values = $bindable({}),
  selected = $bindable({}),
  operationId,
  fixedRecord = false,
  pending = false,
  disabled = false,
  submitLabel,
  rowWords,
  onsubmit,
}: {
  view: OperationFormView;
  /** What each field holds, by field name. */
  values?: Record<string, string>;
  /** The record chosen in each reference field, by field name. */
  selected?: Record<string, OperationChoice>;
  /** The request's key, sent hidden as `operationId` when the operation takes one. */
  operationId?: string;
  /** The form changes one stored record: its field shows the record and cannot change. */
  fixedRecord?: boolean;
  pending?: boolean;
  disabled?: boolean;
  /** The submit button; the form's title when left out. */
  submitLabel?: string;
  /** What a row of the form's list is called, when "Row 1" is too plain. */
  rowWords?: {
    row: (number: number) => string;
    add: string;
    remove: string;
  };
  onsubmit?: (event: SubmitEvent) => void;
} = $props();
const { t } = useI18n();

/** Fields outside the list, then each row of it. */
const single = $derived(view.fields.filter(({ row }) => row === undefined));
const rows = $derived(
  Array.from({ length: view.rows ?? 0 }, (_, row) =>
    view.fields.filter((field) => field.row === row),
  ),
);
const taken = (row: number) => values[removeRowField(row)] === 'on';
</script>

{#snippet entry(field: Field)}
  {@const required = field.required && !(field.row !== undefined && taken(field.row))}
  <FormGroup label={field.label} {required}>
    {#if fixedRecord && field.name === view.record}
      <span class="smrt-operation-form__fixed">{selected[field.name]?.label}</span>
      <Input name={field.name} type="hidden" value={values[field.name] ?? ''} interaction={false} />
    {:else if field.kind === 'select'}
      <Select name={field.name} {required} value={values[field.name] ?? ''} onchange={(event) => {
        values[field.name] = event.currentTarget.value;
        if (field.widget !== 'reference') return;
        const id = event.currentTarget.value;
        const hit = field.options?.find((option) => option.id === id);
        if (hit) selected[field.name] = hit;
        else if (!id) delete selected[field.name];
      }}>
        <option value="">{t(M['ui.operations.choose_option'])}</option>
        {#if selected[field.name] && !field.options?.some((option) => option.id === selected[field.name].id)}
          <option value={selected[field.name].id}>{selected[field.name].label}</option>
        {/if}
        {#each field.options ?? [] as option (option.id)}
          <option value={option.id}>{option.label}</option>
        {/each}
      </Select>
    {:else}
      <Input name={field.name} type={field.kind === 'money' ? 'text' : field.kind} inputmode={field.kind === 'money' ? 'decimal' : undefined} {required} value={values[field.name] ?? ''} oninput={(event) => { values[field.name] = event.currentTarget.value; }} maxlength={field.maxLength} step={field.kind === 'number' ? 'any' : undefined} />
    {/if}
  </FormGroup>
{/snippet}

<div class="smrt-operation-form__root" data-smrt-component="OperationForm">
  <Form method="POST" preventDefault={false} stagedReview={false} {onsubmit}>
    <div class="smrt-operation-form__fields">
      {#if operationId}
        <Input name="operationId" type="hidden" value={operationId} interaction={false} />
      {/if}
      {#each single as field (field.name)}{@render entry(field)}{/each}
      {#each rows as fields, row (row)}
        {@const extra = rows.length > 1 && row === rows.length - 1}
        <fieldset class="smrt-operation-form__row">
          <legend>{extra ? (rowWords?.add ?? t(M['ui.operations.add_row'])) : (rowWords?.row(row + 1) ?? t(M['ui.operations.row'], { number: row + 1 }))}</legend>
          {#each fields as field (field.name)}{@render entry(field)}{/each}
          {#if !extra}
            <Checkbox name={removeRowField(row)} value="on" label={rowWords?.remove ?? t(M['ui.operations.remove_row'])} checked={taken(row)} onchange={(event) => { values[removeRowField(row)] = event.currentTarget.checked ? 'on' : ''; }} />
          {/if}
        </fieldset>
      {/each}
      <div class="smrt-operation-form__actions"><Button type="submit" loading={pending} {disabled}>{submitLabel ?? view.title}</Button></div>
    </div>
  </Form>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-operation-form__fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--smrt-spacing-4);
    max-inline-size: 28rem;
  }

  .smrt-operation-form__row {
    display: grid;
    gap: var(--smrt-spacing-4);
    min-inline-size: 0;
    margin: 0;
    padding: var(--smrt-spacing-4);
  }

  .smrt-operation-form__row > legend {
    padding-inline: var(--smrt-spacing-1);
  }

  .smrt-operation-form__fixed {
    overflow-wrap: anywhere;
  }

  .smrt-operation-form__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
}

@layer smrt.theme {
  .smrt-operation-form__row {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
  }

  .smrt-operation-form__row > legend {
    font: var(--smrt-typography-label-large-font);
  }
}
</style>
