<script lang="ts">
/**
 * EditForm - a create / edit form for any model, derived from its manifest
 * definition and resolved field policy (#3718).
 *
 * Policy behavior: basic-tier fields render up front and advanced-tier fields
 * sit behind an "Advanced fields" disclosure (opened automatically when one
 * has a problem); hidden fields and fields outside the policy never render;
 * policy labels, help and order win over the manifest; on create, resolved
 * policy defaults prefill the draft. System fields are never editable, and a
 * field the server refuses is neither shown nor sent, except a calculated
 * total, which shows as calculated.
 *
 * The form is transport-neutral. `onsubmit` receives a payload already
 * converted to wire values (safe integers, integer minor units for money,
 * ISO datetimes, parsed JSON); throw to report a failed save, or return
 * `{ fieldErrors }` to attach server-side validation messages to fields.
 * Remount with `{#key}` when switching to another record.
 *
 * For the policy gear, usage telemetry and per-field renderer registry use
 * `ObjectForm` from `@happyvertical/smrt-fields/svelte` instead.
 */
import { Alert } from '@happyvertical/smrt-ui/feedback';
import {
  Checkbox,
  Form,
  FormActionBar,
  FormGroup,
  Input,
  Select,
  Textarea,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Disclosure } from '@happyvertical/smrt-ui/ui';
import { SmrtWebRequestError } from '@happyvertical/smrt-web';
import { tick, untrack } from 'svelte';
import { M } from '../../i18n/strings.screens.js';
import { tryGetCookbookContext } from '../cookbook/context.js';
import { statusLabel } from '../overview/widgets/record-table.js';
import { editPayload } from './edit-payload.js';
import {
  deriveScreenFields,
  groupScreenFields,
  screenActionName,
  screenEnumLabel,
  screenPolicyErrorText,
  screenSourceError,
  screenTitles,
} from './fields.js';
import ReferencePicker from './ReferencePicker.svelte';
import { screenReferenceTarget } from './references.js';
import {
  currencyCodeField,
  deriveFieldRoles,
  fieldsWithRole,
  isCalculatedTotal,
  recordCurrencyCode,
} from './roles.js';
import type {
  EditFormProps,
  ScreenCollectionDefinition,
  ScreenDraft,
  ScreenField,
  ScreenFieldErrorCode,
  ScreenPolicy,
  ScreenRecord,
} from './types.js';
import {
  DEFAULT_SCREEN_CURRENCY,
  draftForCreate,
  draftFromRecord,
  formatScreenValue,
} from './values.js';

let {
  definition: suppliedDefinition,
  references = {},
  policy: suppliedPolicy,
  record,
  title,
  fields: include,
  currency: suppliedCurrency,
  showHeader = true,
  submitting = false,
  fieldErrors = {},
  error = null,
  onsubmit,
  oncancel,
  derivedFields = [],
}: EditFormProps = $props();

const cookbookContext = tryGetCookbookContext();
const definition = $derived(
  cookbookContext?.screenDefinition?.(suppliedDefinition) ?? suppliedDefinition,
);
const policy = $derived(
  suppliedPolicy ??
    cookbookContext?.fieldPolicy?.(definition) ??
    cookbookContext?.fieldPolicies?.[definition.objectRef] ??
    null,
);
const screenI18n = useI18n();
const { t } = screenI18n;

const isNew = $derived(record === undefined);
const currency = $derived.by(() => {
  // An amount is read in the currency it is stored in.
  const own = record && recordCurrencyCode(definition, record);
  if (own) return own;
  if (suppliedCurrency) return suppliedCurrency;
  const name = currencyCodeField(definition);
  const field = name ? policy?.fields[name] : undefined;
  const value = record
    ? undefined
    : field?.hasDefault
      ? field.defaultValue
      : name
        ? definition.fields[name].default
        : undefined;
  return typeof value === 'string' && /^[A-Za-z]{3}$/.test(value.trim())
    ? value.trim().toUpperCase()
    : DEFAULT_SCREEN_CURRENCY;
});
const titles = $derived(
  screenTitles(definition, { translate: t, hasMessage: screenI18n.hasMessage }),
);
const formatContext = $derived({
  currency,
  locale: screenI18n.locale,
  yes: t(M['ui.screens.yes']),
  no: t(M['ui.screens.no']),
  translate: t,
  hasMessage: screenI18n.hasMessage,
});
const sourceError = $derived(screenSourceError(definition, policy));
const heading = $derived(
  title ??
    t(M[isNew ? 'ui.screens.create_title' : 'ui.screens.edit_title'], {
      name: screenActionName(definition, titles.singular, 'singular'),
    }),
);

function formFields(exclude: readonly string[] = []): ScreenField[] {
  return deriveScreenFields(definition, policy, {
    mode: 'edit',
    translate: t,
    hasMessage: screenI18n.hasMessage,
    include,
    exclude,
    references,
  });
}
const allFields = $derived.by(() => {
  if (sourceError) return [];
  const fields = formFields();
  // A document whose total comes from its lines starts with none, so it
  // cannot be sent or accepted yet: it starts in the model's own status.
  return isNew && !include && fields.some(isCalculatedTotal)
    ? formFields(fieldsWithRole(deriveFieldRoles(definition), 'status'))
    : fields;
});
/** Derived fields (a total computed from line items) show but never submit. */
const isDerived = (field: ScreenField): boolean =>
  derivedFields.includes(field.name) || isCalculatedTotal(field);
const isReadOnly = (field: ScreenField): boolean => field.readOnly === true;
const basicFields = $derived(allFields.filter((f) => f.tier === 'basic'));
const advancedFields = $derived(allFields.filter((f) => f.tier === 'advanced'));

function initialDraft(): ScreenDraft {
  return record
    ? draftFromRecord(allFields, record, { currency })
    : draftForCreate(allFields, policy, { currency });
}

let draft = $state<ScreenDraft>(initialDraft());
let localErrors = $state<Record<string, ScreenFieldErrorCode>>({});
let hostErrors = $state<Record<string, string>>({});
let failed = $state<string | null>(null);
let working = $state(false);
let root = $state<HTMLElement>();
let advancedOpen = $state(false);

// Re-seed when the host swaps the record (or the field set) under a mounted
// form; typing never re-seeds because only the identity is tracked.
const sessionKey = $derived(
  `${definition.objectRef}:${record ? String(record[definition.idField ?? 'id']) : 'new'}:${allFields.map((f) => f.name).join(',')}:${JSON.stringify(policy)}`,
);
let appliedKey = untrack(() => sessionKey);
$effect(() => {
  const key = sessionKey;
  if (key === appliedKey) return;
  appliedKey = key;
  untrack(() => {
    draft = initialDraft();
    localErrors = {};
    hostErrors = {};
    failed = null;
  });
});

function text(name: string): string {
  const value = draft[name];
  return typeof value === 'string' ? value : '';
}

function setText(name: string, value: string | number | undefined): void {
  draft[name] = String(value ?? '');
}

function messageFor(field: ScreenField): string | undefined {
  const code = localErrors[field.name];
  if (code) return t(M[`ui.screens.error.${code}`]);
  return fieldErrors[field.name] ?? hostErrors[field.name];
}

const advancedHasProblem = $derived(
  advancedFields.some(
    (f) => localErrors[f.name] || fieldErrors[f.name] || hostErrors[f.name],
  ),
);

function hint(field: ScreenField): string | undefined {
  return field.help ?? undefined;
}

function label(field: ScreenField): string {
  return field.kind === 'money' ? `${field.label} (${currency})` : field.label;
}

/** Bring the first field with a problem into view; Save sits far below it. */
async function showFirstProblem(): Promise<void> {
  await tick();
  const name = [...basicFields, ...advancedFields].find((f) =>
    messageFor(f),
  )?.name;
  if (!name) return;
  const control = root?.querySelector<HTMLElement>(
    `[name="${CSS.escape(name)}"]`,
  );
  control?.focus();
}

async function submit(): Promise<void> {
  if (working || submitting) return;
  failed = null;
  hostErrors = {};
  const parsed = editPayload({
    definition,
    policy,
    fields: allFields,
    draft,
    record,
    currency,
    derivedFields,
  });
  localErrors = parsed.errors;
  if (Object.keys(parsed.errors).length > 0) {
    if (advancedFields.some((f) => parsed.errors[f.name])) advancedOpen = true;
    await showFirstProblem();
    return;
  }
  working = true;
  try {
    const result = await onsubmit(parsed.values, { isNew });
    if (result?.fieldErrors) {
      hostErrors = { ...result.fieldErrors };
      if (advancedFields.some((f) => result.fieldErrors?.[f.name])) {
        advancedOpen = true;
      }
      await showFirstProblem();
    }
  } catch (cause) {
    failed =
      cause instanceof SmrtWebRequestError && cause.publicMessage
        ? cause.publicMessage
        : cause instanceof SmrtWebRequestError && cause.requestId
          ? t(M['ui.screens.save_failed_reference'], {
              requestId: cause.requestId,
            })
          : t(M['ui.screens.save_failed']);
  } finally {
    working = false;
  }
}

const busy = $derived(working || submitting);
const formError = $derived(error ?? failed);
</script>

{#snippet control(field: ScreenField)}
  {#if isDerived(field) || (isReadOnly(field) && field.kind !== 'reference')}
    <FormGroup label={label(field)} hint={isDerived(field) ? t(M['ui.screens.derived_hint']) : hint(field)}>
      <Input
        name={field.name}
        readonly
        value={formatScreenValue(field, record ? record[field.name] : policy?.fields[field.name]?.hasDefault ? policy.fields[field.name].defaultValue : field.definition.default, formatContext)}
      />
    </FormGroup>
  {:else if field.kind === 'reference'}
    {@const target = screenReferenceTarget(definition, field, references)}
    {#key target}
      <ReferencePicker {field} {target}
        searchName={typeof policy?.fields[field.name]?.label === 'string' || typeof field.definition.label === 'string' ? field.label : field.label.toLowerCase()}
        disabled={busy || isReadOnly(field)} error={messageFor(field)}
        bind:value={() => text(field.name), (v) => setText(field.name, v)} />
    {/key}
  {:else if field.kind === 'boolean'}
    <div class="smrt-edit-form__check" data-smrt-part="field">
      <Checkbox
        name={field.name}
        label={field.label}
        disabled={busy}
        bind:checked={() => draft[field.name] === true, (v) => (draft[field.name] = v)}
      />
      {#if field.help}
        <small class="smrt-edit-form__hint" data-smrt-part="description">{field.help}</small>
      {/if}
      {#if messageFor(field)}
        <small class="smrt-edit-form__error" data-smrt-part="error" role="alert">{messageFor(field)}</small>
      {/if}
    </div>
  {:else}
    <FormGroup
      label={label(field)}
      hint={hint(field)}
      error={messageFor(field)}
      required={field.required}
    >
      {#if field.kind === 'select'}
        <Select
          name={field.name}
          disabled={busy}
          required={field.required}
          bind:value={() => text(field.name), (v) => setText(field.name, v)}
        >
          {#if !field.required || text(field.name) === ''}
            <option value="">{t(M['ui.screens.select_none'])}</option>
          {/if}
          {#each field.options ?? [] as option (option)}
            <option value={option}>{screenEnumLabel(option, field.definition, {translate:t,hasMessage:screenI18n.hasMessage}, statusLabel)}</option>
          {/each}
          {#if text(field.name) !== '' && !(field.options ?? []).includes(text(field.name))}
            <option value={text(field.name)}>{text(field.name)}</option>
          {/if}
        </Select>
      {:else if field.kind === 'textarea' || field.kind === 'json'}
        <Textarea
          name={field.name}
          rows={field.kind === 'json' ? 8 : 4}
          disabled={busy}
          required={field.required}
          bind:value={() => text(field.name), (v) => setText(field.name, v)}
        />
      {:else}
        <Input
          name={field.name}
          type={field.kind === 'email'
            ? 'email'
            : field.kind === 'url'
              ? 'url'
              : field.kind === 'tel'
                ? 'tel'
                : field.kind === 'integer' || field.kind === 'decimal'
                  ? 'number'
                  : field.kind === 'datetime'
                    ? 'datetime-local'
                    : 'text'}
          step={field.kind === 'integer' ? '1' : field.kind === 'decimal' ? 'any' : undefined}
          inputmode={field.kind === 'money' ? 'decimal' : undefined}
          disabled={busy}
          required={field.required}
          bind:value={() => text(field.name), (v) => setText(field.name, v)}
        />
      {/if}
    </FormGroup>
  {/if}
{/snippet}

{#snippet fieldList(list: ScreenField[])}
  {#each groupScreenFields(list) as [group, groupFields] (group ?? '')}
    <fieldset class="smrt-edit-form__group" data-smrt-part="group">
      {#if group}<legend>{group}</legend>{/if}
      {#each groupFields as field (field.name)}
        {@render control(field)}
      {/each}
    </fieldset>
  {/each}
{/snippet}

{#if showHeader}
  <PageHeader title={heading} />
{/if}

<section bind:this={root} class="smrt-edit-form__root" aria-label={heading} data-smrt-component="EditForm">
  {#if sourceError}
    <Alert variant="error">{screenPolicyErrorText(definition, policy, t)}</Alert>
  {:else if allFields.length === 0}
    <Alert variant="info">{t(M['ui.screens.no_editable_fields'])}</Alert>
    {#if oncancel}<Button type="button" variant="ghost" onclick={oncancel}>{t(M['ui.screens.cancel'])}</Button>{/if}
  {:else}
    <Form onsubmit={submit} novalidate>
      {@render fieldList(basicFields)}
      {#if advancedFields.length > 0}
        <Disclosure
          title={t(M['ui.screens.advanced_fields'])}
          bind:open={() => advancedOpen || advancedHasProblem, (v) => (advancedOpen = v)}
        >
          {@render fieldList(advancedFields)}
        </Disclosure>
      {/if}
      {#if formError}
        <!-- Beside Save, where the person is looking when a save fails. -->
        <Alert variant="error">{formError}</Alert>
      {/if}
      <FormActionBar>
        {#if oncancel}
          <Button type="button" variant="ghost" disabled={busy} onclick={oncancel}>
            {t(M['ui.screens.cancel'])}
          </Button>
        {/if}
        <Button type="submit" variant="primary" loading={busy} disabled={busy}>
          {t(M['ui.screens.save'])}
        </Button>
      </FormActionBar>
    </Form>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-edit-form__root {
    max-width: 40rem;
  }
  .smrt-edit-form__group {
    margin: 0 0 var(--smrt-spacing-md, 1rem);
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-md, 1rem);
  }
  .smrt-edit-form__group legend {
    margin-bottom: var(--smrt-spacing-sm, 0.5rem);
  }
  .smrt-edit-form__check {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-xs, 0.25rem);
  }
}

@layer smrt.theme {
  .smrt-edit-form__group {
    border: 0;
  }
  .smrt-edit-form__group legend {
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-edit-form__hint {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-edit-form__error {
    color: var(--smrt-color-error);
  }
}

</style>
