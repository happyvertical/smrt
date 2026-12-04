<script lang="ts">
import { L } from '../i18n.remaining.js';
import { validationMessages } from '../i18n.validation.js';

import { useI18n as useUIText } from '../i18n-context.js';
import {
  type FieldPolicyFeedback,
  fieldPolicyFeedbackFromCause,
  fieldPolicyFeedbackText,
  fieldPolicyLabel,
} from '../interface-text.js';

const { t: uiText } = useUIText();

/** Accessible, transport-neutral editor for context-derived policy rows. */

import { Modal } from '@happyvertical/smrt-ui/feedback';
import { Input, Select, Toggle } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import { type Component, untrack } from 'svelte';
import type {
  FieldPolicyEditorState,
  FieldPolicyScopeType,
} from '../../types.js';
import {
  defaultValueSerializationFeedback,
  draftFromRow,
  type FieldPolicyEditorAdapter,
  type FieldPolicyEditorDraft,
  type FieldPolicyEditorTab,
  type FieldPolicyOrganizationScope,
  mutationFromDraft,
  requiredVisibilityIsInvalid,
  rowForScope,
} from '../field-policy-editor.js';
import type {
  FieldInputComponent,
  FieldInputRegistry,
} from '../input-registry.js';
import type { FieldInputProps, ObjectFormFieldDefinition } from '../types.js';
import FieldInput from './FieldInput.svelte';

interface Props {
  /** Current editor state including policy rows, capabilities, and field metadata. */
  state: FieldPolicyEditorState;
  /** Transport and mutation handler for policy row operations. */
  adapter: FieldPolicyEditorAdapter;
  /** Field definitions for the object being edited. */
  fields: Readonly<Record<string, ObjectFormFieldDefinition>>;
  /** Optional registry of custom field input components. */
  inputRegistry?: FieldInputRegistry;
  /** Scope level for organization defaults (e.g., 'tenant'). */
  organizationScope?: FieldPolicyOrganizationScope;
  /** Callback invoked when the editor dialog closes. */
  onclose: () => void;
  /** Async callback invoked after policy mutations are saved. */
  onmutated: () => Promise<void>;
}

let {
  state: editorState,
  adapter,
  fields,
  inputRegistry,
  organizationScope = 'tenant',
  onclose,
  onmutated,
}: Props = $props();

let tab = $state<FieldPolicyEditorTab>(
  untrack(() =>
    editorState.capabilities.manage ? 'organization' : 'personal',
  ),
);
let drafts = $state<Record<string, FieldPolicyEditorDraft>>({});
let saving = $state<string | null>(null);
let error = $state<FieldPolicyFeedback | null>(null);
const errorText = $derived(
  error ? fieldPolicyFeedbackText(error, uiText) : null,
);
let invalidDefaults = $state<Set<string>>(new Set());
const tabInstanceId = $props.id();

const scope = $derived<FieldPolicyScopeType>(
  tab === 'organization' ? organizationScope : 'user',
);
const availableTabs = $derived<FieldPolicyEditorTab[]>([
  ...(editorState.capabilities.manage ? (['organization'] as const) : []),
  ...(editorState.capabilities.personalize ? (['personal'] as const) : []),
]);
const orderedFields = $derived(
  Object.values(editorState.policy.fields).sort(
    (left, right) =>
      (left.order ?? Number.MAX_SAFE_INTEGER) -
        (right.order ?? Number.MAX_SAFE_INTEGER) ||
      left.fieldName.localeCompare(right.fieldName),
  ),
);

function tabId(tabName: FieldPolicyEditorTab): string {
  return `field-policy-tab-${tabInstanceId}-${tabName}`;
}

function tabPanelId(tabName: FieldPolicyEditorTab): string {
  return `field-policy-panel-${tabInstanceId}-${tabName}`;
}

function selectTab(nextTab: FieldPolicyEditorTab, focus = false): void {
  tab = nextTab;
  if (focus) {
    // The selected button receives tabindex=0 after this reactive update.
    requestAnimationFrame(() => {
      document.getElementById(tabId(nextTab))?.focus();
    });
  }
}

function handleTabKeydown(
  event: KeyboardEvent,
  currentTab: FieldPolicyEditorTab,
): void {
  const currentIndex = availableTabs.indexOf(currentTab);
  if (currentIndex === -1 || availableTabs.length < 2) return;

  let nextIndex: number | null = null;
  switch (event.key) {
    case 'ArrowRight':
      nextIndex = (currentIndex + 1) % availableTabs.length;
      break;
    case 'ArrowLeft':
      nextIndex =
        (currentIndex - 1 + availableTabs.length) % availableTabs.length;
      break;
    case 'Home':
      nextIndex = 0;
      break;
    case 'End':
      nextIndex = availableTabs.length - 1;
      break;
    default:
      return;
  }

  event.preventDefault();
  const nextTab = availableTabs[nextIndex];
  if (nextTab) selectTab(nextTab, true);
}

function draftFor(fieldName: string): FieldPolicyEditorDraft {
  const key = `${scope}:${fieldName}`;
  return (
    drafts[key] ?? draftFromRow(rowForScope(editorState, fieldName, scope))
  );
}

function setDraft(
  fieldName: string,
  patch: Partial<FieldPolicyEditorDraft>,
): void {
  const key = `${scope}:${fieldName}`;
  drafts[key] = { ...draftFor(fieldName), ...patch };
}

function defaultValueFor(fieldName: string): unknown {
  const draft = draftFor(fieldName);
  if (draft.defaultEnabled) return draft.defaultValue;
  const row = rowForScope(editorState, fieldName, scope);
  // Clearing a current row must not count its own resolved default. Replay
  // only lower layers, preserving explicit null as a present (unusable) default.
  if (row?.defaultValue != null) {
    // Personal callers intentionally receive no org rows/layers. The server
    // supplies only whether the hidden code/app/tenant fallback is usable,
    // which is enough to enforce the required-field invariant without
    // disclosing any lower-layer default value.
    if (scope === 'user') {
      return editorState.personalLowerDefaultUsable[fieldName]
        ? true
        : undefined;
    }
    const definition = fields[fieldName];
    let fallback: unknown =
      definition && Object.hasOwn(definition, 'default')
        ? definition.default
        : undefined;
    for (const layer of editorState.policy.layers[fieldName] ?? []) {
      if (scope === 'app' && layer.layer !== 'code') continue;
      if (scope === 'tenant' && layer.layer === 'user') continue;
      if (
        scope === 'tenant' &&
        layer.layer === 'tenant' &&
        layer.tenantId === row.tenantId
      )
        continue;
      if (layer.delta.default) fallback = layer.delta.default.value;
    }
    return fallback;
  }
  return editorState.policy.fields[fieldName].defaultValue;
}

function userLocked(fieldName: string): boolean {
  return scope === 'user' && editorState.policy.fields[fieldName].locked;
}

function invalidRequiredDemotion(fieldName: string): boolean {
  const field = editorState.policy.fields[fieldName];
  const draft = draftFor(fieldName);
  return requiredVisibilityIsInvalid(
    field.required,
    draft.visibility,
    defaultValueFor(fieldName),
  );
}

function defaultSerializationError(
  fieldName: string,
): FieldPolicyFeedback | null {
  const draft = draftFor(fieldName);
  if (draft.defaultEnabled && invalidDefaults.has(`${scope}:${fieldName}`)) {
    return { kind: 'message', key: L['fields.field_policy_editor.dynamic_1'] };
  }
  return draft.defaultEnabled
    ? defaultValueSerializationFeedback(draft.defaultValue)
    : null;
}

function draftTextFromInput(event: Event): string | null {
  const value = (event.currentTarget as HTMLInputElement).value;
  return value.trim() === '' ? null : value;
}

function setDefaultValidity(
  fieldScope: FieldPolicyScopeType,
  fieldName: string,
  valid: boolean,
): void {
  const next = new Set(invalidDefaults);
  const key = `${fieldScope}:${fieldName}`;
  if (valid) next.delete(key);
  else next.add(key);
  invalidDefaults = next;
}

function inputFor(fieldName: string): FieldInputComponent {
  const definition = fields[fieldName];
  return (
    inputRegistry?.resolve(
      editorState.policy.objectRef,
      fieldName,
      definition?.type ?? 'text',
    ) ?? (FieldInput as unknown as Component<FieldInputProps>)
  );
}

function editorField(fieldName: string) {
  const definition = fields[fieldName] ?? { type: 'text' };
  const policy = editorState.policy.fields[fieldName];
  return {
    name: fieldName,
    definition,
    group: policy.group,
    order: policy.order,
  };
}

async function save(fieldName: string): Promise<void> {
  if (
    userLocked(fieldName) ||
    invalidRequiredDemotion(fieldName) ||
    defaultSerializationError(fieldName)
  ) {
    return;
  }
  saving = fieldName;
  error = null;
  try {
    const row = rowForScope(editorState, fieldName, scope);
    const mutation = mutationFromDraft(
      editorState.policy.objectRef,
      fieldName,
      scope,
      draftFor(fieldName),
    );
    if (row) await adapter.update({ ...mutation, id: row.id });
    else await adapter.create(mutation);
    drafts = {};
    await onmutated();
  } catch (cause) {
    error = fieldPolicyFeedbackFromCause(
      cause,
      L['fields.field_policy_editor.dynamic_2'],
    );
  } finally {
    saving = null;
  }
}

async function reset(fieldName: string): Promise<void> {
  const row = rowForScope(editorState, fieldName, scope);
  if (!row || userLocked(fieldName)) return;
  saving = fieldName;
  error = null;
  try {
    await adapter.delete({ id: row.id });
    drafts = {};
    await onmutated();
  } catch (cause) {
    error = fieldPolicyFeedbackFromCause(
      cause,
      L['fields.field_policy_editor.dynamic_3'],
    );
  } finally {
    saving = null;
  }
}
</script>

<Modal open={true} onClose={onclose} title={uiText(L["fields.field_policy_editor.copy_1"])} size="xl" ariaDescribedBy="field-policy-editor-description">
<div class="smrt-field-policy-editor__root" data-smrt-part="body">
  <p id="field-policy-editor-description">{uiText(L["fields.field_policy_editor.copy_2"])}</p>

  <div class="smrt-field-policy-editor__tabs" data-smrt-part="list" role="tablist" aria-label={uiText(L["fields.field_policy_editor.copy_3"])}>
    {#if editorState.capabilities.manage}
      <Button
        type="button"
        role="tab"
        id={tabId('organization')}
        aria-selected={tab === 'organization'}
        aria-controls={tabPanelId('organization')}
        tabindex={tab === 'organization' ? 0 : -1}
        onclick={() => selectTab('organization')}
        onkeydown={(event: KeyboardEvent) => handleTabKeydown(event, 'organization')}
      >
        {uiText(L["fields.field_policy_editor.copy_4"])}
      </Button>
    {/if}
    {#if editorState.capabilities.personalize}
      <Button
        type="button"
        role="tab"
        id={tabId('personal')}
        aria-selected={tab === 'personal'}
        aria-controls={tabPanelId('personal')}
        tabindex={tab === 'personal' ? 0 : -1}
        onclick={() => selectTab('personal')}
        onkeydown={(event: KeyboardEvent) => handleTabKeydown(event, 'personal')}
      >
        {uiText(L["fields.field_policy_editor.copy_5"])}
      </Button>
    {/if}
  </div>

  {#if errorText}
    <p class="smrt-field-policy-editor__error" data-smrt-part="error" role="alert">{errorText}</p>
  {/if}

  <div
    role="tabpanel"
    id={tabPanelId(tab)}
    aria-labelledby={tabId(tab)}
    aria-label={tab === 'organization' ? uiText(L["fields.policy.organization_settings"]) : uiText(L["fields.policy.personal_settings"])}
  >
    {#each orderedFields as policyField (policyField.fieldName)}
      {@const fieldName = policyField.fieldName}
      {@const defaultScope = scope}
      {@const draft = draftFor(fieldName)}
      {@const serializationError = defaultSerializationError(fieldName)}
      {@const InputComponent = inputFor(fieldName)}
      <fieldset class="smrt-field-policy-editor__field" data-smrt-part="field" disabled={userLocked(fieldName) || saving === fieldName}>
        <legend>{fieldPolicyLabel(policyField, uiText, fieldName)}</legend>
        {#if userLocked(fieldName)}
          <p class="smrt-field-policy-editor__notice" data-smrt-part="meta">{uiText(L["fields.field_policy_editor.copy_6"])}</p>
        {/if}
        {#if policyField.required}
          <p id={`${fieldName}-required-invariant`} class="smrt-field-policy-editor__notice" data-smrt-part="meta">
            {uiText(L["fields.field_policy_editor.copy_7"])}
          </p>
        {/if}
        <label>
          {uiText(L["fields.field_policy_editor.copy_8"])}
          <Select
            value={draft.visibility ?? ''}
            aria-describedby={policyField.required ? `${fieldName}-required-invariant` : undefined}
            onchange={(event: Event) => setDraft(fieldName, { visibility: ((event.currentTarget as HTMLSelectElement).value || null) as FieldPolicyEditorDraft['visibility'] })}
          >
            <option value="">{uiText(L["fields.field_policy_editor.copy_9"])}</option>
            <option value="basic">{uiText(L["fields.field_policy_editor.copy_10"])}</option>
            <option value="advanced">{uiText(L["fields.field_policy_editor.copy_11"])}</option>
            <option value="hidden">{uiText(L["fields.field_policy_editor.copy_12"])}</option>
          </Select>
        </label>
        {#if invalidRequiredDemotion(fieldName)}
          <p class="smrt-field-policy-editor__error" data-smrt-part="error" role="status">{uiText(L["fields.field_policy_editor.copy_13"])}</p>
        {/if}
        <Toggle
          checked={draft.defaultEnabled}
          label={uiText(L["fields.field_policy_editor.copy_14"])}
          onchange={(value) => {
            setDraft(fieldName, { defaultEnabled: value });
            if (!value) setDefaultValidity(defaultScope, fieldName, true);
          }}
        />
        {#if draft.defaultEnabled}
          <label for={`${fieldName}-default`}>{uiText(L["fields.field_policy_editor.copy_15"])}</label>
          {#key `${scope}:${fieldName}`}
            <InputComponent
              id={`${fieldName}-default`}
              name={`${fieldName}-default`}
              label={uiText(L["fields.policy.default_label"], {label: fieldPolicyLabel(policyField, uiText, fieldName)})}
              field={editorField(fieldName)}
              value={draft.defaultValue}
              required={false}
              disabled={false}
              onvaluechange={(value) => setDraft(fieldName, { defaultValue: value })}
              onvaliditychange={(valid) => setDefaultValidity(defaultScope, fieldName, valid)}
            />
          {/key}
          {#if serializationError}
            <p class="smrt-field-policy-editor__error" data-smrt-part="error" role="status">
              {fieldPolicyFeedbackText(serializationError, uiText)}
            </p>
          {/if}
        {/if}
        <label>{uiText(L["fields.field_policy_editor.copy_16"])} <Input value={draft.label ?? ''} oninput={(event: Event) => setDraft(fieldName, { label: draftTextFromInput(event) })} /></label>
        <label>{uiText(L["fields.field_policy_editor.copy_17"])} <Input value={draft.help ?? ''} oninput={(event: Event) => setDraft(fieldName, { help: draftTextFromInput(event) })} /></label>
        <label>{uiText(L["fields.field_policy_editor.copy_18"])} <Input type="number" value={draft.displayOrder ?? ''} oninput={(event: Event) => { const value = (event.currentTarget as HTMLInputElement).value; setDraft(fieldName, { displayOrder: value === '' ? null : Number(value) }); }} /></label>
        {#if scope !== 'user'}
          <Toggle checked={draft.locked === true} ariaLabel={uiText(validationMessages["fields.policy.lock_label"], {label: fieldPolicyLabel(policyField, uiText, fieldName)})} onchange={(value) => setDraft(fieldName, { locked: value ? true : null })} />
          <span>{uiText(L["fields.field_policy_editor.copy_19"])}</span>
        {/if}
        <div class="smrt-field-policy-editor__actions" data-smrt-part="actions">
          <Button type="button" onclick={() => save(fieldName)} disabled={invalidRequiredDemotion(fieldName) || !!serializationError}>{saving === fieldName ? uiText(L["fields.field_policy_editor.dynamic_4"]) : uiText(L["fields.field_policy_editor.dynamic_5"])}</Button>
          {#if rowForScope(editorState, fieldName, scope)}
            <Button type="button" variant="ghost" onclick={() => reset(fieldName)}>{uiText(L["fields.field_policy_editor.copy_20"])}</Button>
          {/if}
        </div>
      </fieldset>
    {/each}
  </div>
</div>
</Modal>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-field-policy-editor__root {
    display: grid;
    gap: var(--smrt-spacing-4, 1rem);
    max-block-size: min(90vh, 56rem);
    overflow: auto;
    padding: var(--smrt-spacing-5, 1.25rem);
  }
  .smrt-field-policy-editor__actions, .smrt-field-policy-editor__tabs {
    align-items: center;
    display: flex;
    gap: var(--smrt-spacing-2, .5rem);
    justify-content: space-between;
  }
  .smrt-field-policy-editor__field {
    display: grid;
    gap: var(--smrt-spacing-3, .75rem);
    margin: 0 0 var(--smrt-spacing-3, .75rem);
    padding: var(--smrt-spacing-3, .75rem);
  }
  .smrt-field-policy-editor__field label {
    display: grid;
    gap: var(--smrt-spacing-1, .25rem);
  }
  .smrt-field-policy-editor__notice {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-field-policy-editor__root {
    background: var(--smrt-color-surface, white);
    color: var(--smrt-color-on-surface);
  }
  .smrt-field-policy-editor__field {
    border: var(--smrt-hairline-strong);
  }
  .smrt-field-policy-editor__error {
    color: var(--smrt-color-error);
  }
}

</style>
