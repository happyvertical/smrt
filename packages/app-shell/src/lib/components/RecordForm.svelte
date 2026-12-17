<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import { M as ShellM } from '../../i18n/messages.js';
import { localizeStoredMessage } from '../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const {
  changedFields,
  fieldOfError,
  formFields,
  initialValues,
  recordLabel,
  serializeForm,
  singularLabel,
  stripFieldPrefix,
} = $derived(createLocalizedFields(shellT, shellI18n.locale));
const { modelHref } = $derived(createLocalizedMenu(shellT, shellI18n.locale));
const { formulaWords } = $derived(
  createLocalizedFormula(shellT, shellI18n.locale),
);
const { cellText, indexReferences } = $derived(
  createLocalizedColumns(shellT, shellI18n.locale),
);

import { can } from '#lib/ui/access.js';
import { ApiError, isPendingApproval, records } from '#lib/ui/api.js';
import { createLocalizedColumns } from '#lib/ui/columns.js';
import { DEPENDS } from '#lib/ui/events.js';
import { createLocalizedFields, type FormValues } from '#lib/ui/fields.js';
import { createLocalizedFormula } from '#lib/ui/formula.js';
import { createLocalizedMenu } from '#lib/ui/menu.js';
import type { Description, PendingApproval, RecordRow } from '#lib/ui/types.js';
import { goto, invalidate } from '$app/navigation';
import ConfirmDialog from './ConfirmDialog.svelte';
import FieldInput from './FieldInput.svelte';
import MethodRunner from './MethodRunner.svelte';

interface Props {
  /** The model's name in the definition. */
  model: string;
  description: Description;
  /** The record being edited; omit for a new one. */
  record?: RecordRow | null;
  /** Records of the models this one refers to, by model name. */
  references?: Record<string, RecordRow[]>;
  /** Exact readable record profiles, keyed by the source field. */
  referenceLinks?: Record<string, { href: string; label: string }>;
  /** Values a new record starts with (link fields set from a related tab). */
  prefill?: Record<string, string>;
  /** Where to go after a new record is saved; default its table. */
  returnTo?: string | null;
  /** Open the saved record so the owner can add its related rows. */
  openOnCreate?: boolean;
  locked?: boolean;
  /** An alternative document view for a mapped saved record. */
  readDetails?: Snippet;
  editHeading?: Snippet;
  /** A validated return to the list the record was opened from. */
  listHref?: string;
  listBackLabel?: string | null;
  /** The exact parent selected before this bound line form opened. */
  fixedParent?: {
    field: string;
    id: string;
    label: string;
    href: string;
  } | null;
}

let {
  model,
  description,
  record = null,
  references = {},
  referenceLinks = {},
  prefill = {},
  returnTo = null,
  openOnCreate = false,
  locked = false,
  readDetails,
  editHeading,
  listHref,
  listBackLabel,
  fixedParent,
}: Props = $props();

const info = $derived(description.models[model]);
const specs = $derived(formFields(info));
const sale = $derived(description.salePosting?.sale);
const writeSpecs = $derived(
  sale?.model === model
    ? specs.filter(({ name }) => name !== sale.gross && name !== sale.request)
    : specs,
);
const uid = `f-${Math.random().toString(36).slice(2, 8)}`;
const editing = $derived(record !== null);
const canUpdate = $derived(!locked && can(description, model, 'update'));
const canDelete = $derived(!locked && can(description, model, 'delete'));
const lookup = $derived(indexReferences(references));
const singular = $derived(singularLabel(info.label).toLowerCase());
// A saved record opens as a read view; Edit swaps in the form.
let changing = $state(false);
const reading = $derived(editing && (locked || !changing));
const shown = (def: (typeof info.fields)[string], value: unknown) =>
  cellText(def, value, description.models, lookup) || '—';

let values: FormValues = $state({});
let errors: Record<string, string> = $state({});
let formError = $state('');
let saving = $state(false);
let saved = $state(false);
let pending: PendingApproval | null = $state(null);
let confirming = $state(false);
let deleteError = $state('');
let deleting = $state(false);

// Load the record into the form. A fresh server copy of the same record (a
// live update) never overwrites what the owner is typing.
let touched = false;
let loadedId: string | null | undefined;
$effect(() => {
  const id = record?.id ?? null;
  if (id !== loadedId || !touched) {
    values = {
      ...initialValues(info.fields, record),
      ...(record ? {} : prefill),
    };
    errors = {};
    touched = false;
  }
  if (id !== loadedId) changing = false;
  loadedId = id;
});

async function save(event: SubmitEvent) {
  event.preventDefault();
  formError = '';
  saved = false;
  const writable = writeSpecs.map(({ name }) => name);
  const only = record
    ? changedFields(info.fields, values, record).filter((name) =>
        writable.includes(name),
      )
    : writable;
  if (record && only?.length === 0) {
    saved = true;
    changing = false;
    return;
  }
  const submittedValues =
    fixedParent && !record
      ? { ...values, [fixedParent.field]: fixedParent.id }
      : values;
  const { data, errors: found } = serializeForm(
    info.fields,
    submittedValues,
    only,
  );
  errors = found;
  if (Object.keys(found).length) {
    formError = ShellM['app_shell.record_form.fix_the_highlighted_fields'];
    return;
  }
  saving = true;
  try {
    if (record) {
      await records.update(model, record.id, data, description.mode);
      touched = false;
      await invalidate(DEPENDS.records);
      saved = true;
      changing = false;
    } else {
      const result = await records.create(model, data, description.mode);
      touched = false;
      await invalidate(DEPENDS.records);
      const list = modelHref(model);
      const id = result.data?.id;
      await goto(
        returnTo ??
          ((openOnCreate || sale?.model === model) && typeof id === 'string'
            ? `${list}/${encodeURIComponent(id)}`
            : list),
      );
    }
  } catch (e) {
    const message =
      e instanceof ApiError
        ? e.message
        : shellT(ShellM['app_shell.record_form.could_not_save']);
    const field = fieldOfError(message, model, Object.keys(info.fields));
    if (field) {
      errors = { ...errors, [field]: stripFieldPrefix(message, model) };
      formError = ShellM['app_shell.record_form.fix_the_highlighted_fields'];
    } else {
      formError = message;
    }
  } finally {
    saving = false;
  }
}

async function confirmDelete() {
  if (!record) return;
  deleting = true;
  deleteError = '';
  try {
    const { data } = await records.remove(model, record.id, description.mode);
    confirming = false;
    if (isPendingApproval(data)) {
      pending = data;
      await invalidate(DEPENDS.shell);
    } else {
      await invalidate(DEPENDS.records);
      await goto(listHref ?? modelHref(model));
    }
  } catch (e) {
    deleteError =
      e instanceof ApiError
        ? e.message
        : ShellM['app_shell.record_form.could_not_delete'];
  } finally {
    deleting = false;
  }
}

const methods = $derived(Object.entries(info.methods));

function cancelEdit() {
  touched = false;
  errors = {};
  formError = '';
  values = initialValues(info.fields, record);
  changing = false;
}
function askDelete() {
  deleteError = '';
  confirming = true;
}
</script>

{#snippet fieldGrid()}
  <dl class="smrt-record-form__grid">
    {#each specs as spec (spec.name)}
      {@const field = info.fields[spec.name]}
      {@const link = Object.hasOwn(referenceLinks, spec.name) ? referenceLinks[spec.name] : undefined}
      <div class="smrt-record-form__item">
        <dt class="smrt-app-shell__muted">{spec.label}</dt>
        <dd>
          {#if link}
            <a class="smrt-app-shell__link" href={link.href}>{link.label}</a>
          {:else}
            {shown(field, record?.[spec.name])}
          {/if}
        </dd>
      </div>
    {/each}
  </dl>
  {#if specs.length === 0}
    <p class="smrt-app-shell__muted">{shellT(ShellM["app_shell.record_form.this_model_has_no_fields_yet_ask_the_assistant_to_add_some"])}</p>
  {/if}
{/snippet}

{#snippet deleteButton()}
  {#if canDelete}
    <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-danger" onclick={askDelete}>{shellT(ShellM["app_shell.record_form.delete"])}</button>
  {/if}
{/snippet}

{#if reading && record}
  <section class="smrt-record-form__details" aria-label={shellT(ShellM["app_shell.recordform.details_6b07a0"], { value1: info.label })} data-smrt-part="details">
    {#if readDetails}
      {@render readDetails()}
      <details class="smrt-record-form__fields">
        <summary>{shellT(ShellM["app_shell.transaction_detail.record_fields"])}</summary>
        {@render fieldGrid()}
      </details>
    {:else}
      {@render fieldGrid()}
    {/if}
    {#if canUpdate || canDelete || (!readDetails && listBackLabel !== null)}
      <div class="smrt-app-shell__actions">
        {#if canUpdate}
          <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={specs.length === 0} onclick={() => {
              saved = false;
              changing = true;
            }}>
            {shellT(ShellM["app_shell.record_form.edit"])}
          </button>
        {/if}
        {#if !readDetails && listBackLabel !== null}
          <a class="smrt-app-shell__btn" href={listHref ?? modelHref(model)}>{listBackLabel ?? shellT(ShellM["app_shell.record_form.back_to_list"])}</a>
        {/if}
        {@render deleteButton()}
      </div>
    {/if}
    <p class="smrt-app-shell__muted" aria-live="polite" role="status">{saved ? shellT(ShellM["app_shell.record_form.saved"]) : ''}</p>
  </section>
{:else}
{#if editing && editHeading}{@render editHeading()}{/if}
<form
  oninput={() => (touched = true)}
  onchange={() => (touched = true)}
  onsubmit={save}
  novalidate aria-describedby={formError ? `${uid}-err` : undefined}>
  {#if formError}
    <p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert" id="{uid}-err">{localizeStoredMessage(formError,shellT)}</p>
  {/if}
  {#each writeSpecs as spec (spec.name)}
    {@const field = info.fields[spec.name]}
    {#if fixedParent?.field === spec.name && !editing}
      <div class="smrt-app-shell__field">
        <p class="smrt-app-shell__label">{spec.label}</p>
        <a class="smrt-app-shell__link" href={fixedParent.href}>{fixedParent.label}</a>
      </div>
    {:else if field.calculated}
      <div class="smrt-app-shell__field"><p class="smrt-app-shell__label">{spec.label} <small class="smrt-app-shell__muted">{shellT(ShellM["app_shell.record_form.calculated"])}</small></p>
        <output aria-label={spec.label}>{record ? cellText(field, record[spec.name]) : ''}</output>
        <p class="smrt-app-shell__muted">{formulaWords(field.calculated, info.fields)}{#if !record} {shellT(ShellM["app_shell.record_form.available_after_saving"])}{/if}</p>
      </div>
    {:else}
    <FieldInput
      id="{uid}-{spec.name}"
      {spec}
      bind:value={values[spec.name]}
      error={errors[spec.name]}
      options={spec.ref ? (references[spec.ref] ?? []) : []}
      refModel={spec.ref ? description.models[spec.ref] : undefined}
      disabled={saving}
    />
    {/if}
  {/each}
  {#if specs.length === 0}
    <p class="smrt-app-shell__muted">{shellT(ShellM["app_shell.record_form.this_model_has_no_fields_yet_ask_the_assistant_to_add_some"])}</p>
  {/if}

  <div class="smrt-app-shell__actions">
    <button type="submit" class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={saving || writeSpecs.length === 0}>
      {saving ? shellT(ShellM["app_shell.record_form.saving"]) : editing ? shellT(ShellM["app_shell.record_form.save_changes"]) : shellT(ShellM["app_shell.record_form.create"])}
    </button>
    {#if editing}
      <button type="button" class="smrt-app-shell__btn" disabled={saving} onclick={cancelEdit}>{shellT(ShellM["app_shell.record_form.cancel"])}</button>
      {@render deleteButton()}
    {:else}
      <a class="smrt-app-shell__btn" href={returnTo ?? modelHref(model)}>{shellT(ShellM["app_shell.record_form.cancel"])}</a>
    {/if}
  </div>
  <p class="smrt-app-shell__muted" aria-live="polite" role="status">{saved ? shellT(ShellM["app_shell.record_form.saved"]) : ''}</p>
</form>
{/if}

{#if pending}
  <p class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="status">
    {shellT(ShellM["app_shell.record_form.waiting_for_your_approval"])} {pending.summary}{shellT(ShellM["app_shell.record_form.nothing_is_deleted_yet"])}
    <a class="smrt-app-shell__link" href="/approvals">{shellT(ShellM["app_shell.record_form.review_it_on_the_approvals_page"])}</a>.
  </p>
{/if}

{#if editing && record && methods.length}
  <section aria-labelledby="{uid}-methods">
    <h2 id="{uid}-methods">{shellT(ShellM["app_shell.record_form.actions"])}</h2>
    {#each methods as [name, method] (name)}
      <MethodRunner
        className={info.className}
        {name}
        {method}
        recordId={record.id}
        target={description.mode}
      />
    {/each}
  </section>
{/if}

{#if record && canDelete}
  <ConfirmDialog
    open={confirming}
    title={shellT(ShellM["app_shell.recordform.delete_this_41c868"], { singular: singular })}
    confirmLabel={description.mode === 'draft' ? shellT(ShellM["app_shell.record_form.delete"]) : shellT(ShellM["app_shell.record_form.ask_to_delete"])}
    danger
    busy={deleting}
    error={localizeStoredMessage(deleteError,shellT)}
    onconfirm={confirmDelete}
    oncancel={() => (confirming = false)}
  >
    <p>
      {#if description.mode === 'draft'}
        {shellT(ShellM["app_shell.record_form.delete"])} <strong>{recordLabel(info, record)}</strong> {shellT(ShellM["app_shell.record_form.from_the_draft_your_live_record_stays_unchanged"])}
      {:else}
        <strong>{recordLabel(info, record)}</strong> {shellT(ShellM["app_shell.record_form.will_not_be_deleted_right_away_the_request_goes_to_your_approvals_page_and_"])}
      {/if}
    </p>
  </ConfirmDialog>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-record-form__grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr));
    gap: var(--smrt-spacing-md, 0.75rem) var(--smrt-spacing-lg, 1rem);
    margin: 0 0 var(--smrt-spacing-lg, 1rem);
  }
  .smrt-record-form__item dd {
    margin: 0;
    overflow-wrap: break-word;
  }
}

@layer smrt.theme {
  .smrt-record-form__item dt {
    font-size: var(--smrt-typography-body-small-size);
  }
}
</style>
