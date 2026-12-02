<script lang="ts">
import {
  type PlannerDisplayMessage,
  plannerErrorMessage,
} from '../i18n/stock.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { tick } from 'svelte';
import { errorSummary, missingRequired } from '../data/columns.ts';
import { useDataSource } from '../data/context.ts';
import { createNoun } from '../data/format.ts';
import type { ModelRecord } from '../data/source.ts';
import { focusFirstInvalid } from '../fields/invalid.ts';
import type { ActiveForm } from '../forms/active.ts';
import {
  blankFieldMap,
  fieldMapInputs,
  fieldMapParts,
  loadFieldMapState,
  planFieldMapSave,
  primaryIndex,
} from '../forms/fieldMap.ts';
import { catalogModels } from '../forms/shared.ts';
import { recipeState } from '../recipes/state.svelte.ts';
import type { FieldMapForm } from '../recipes/types.ts';
import '../styles/planner-forms.css';
import FieldInput from './FieldInput.svelte';

interface FieldMapFormProps {
  active: ActiveForm<FieldMapForm>;
  /** The row to edit; omitted when creating. */
  id?: string;
  /** Called with the saved row of the form's own model. */
  onsaved: (saved: ModelRecord) => void;
  oncancel: () => void;
  /** Values a NEW row carries, e.g. the filter of the page it was added on. */
  preset?: Record<string, unknown>;
  /** What the page calls one record ("member"); wins over the form's label. */
  noun?: string;
}

let { active, id, onsaved, oncancel, preset, noun }: FieldMapFormProps =
  $props();

const source = useDataSource();
// An option row that hides a field (a cookbook's, or the visitor's) takes it
// out of the form too.
const inputs = $derived(
  fieldMapInputs(active, catalogModels).filter(
    ({ catalogField, modelId }) =>
      !recipeState.rows.some(
        (row) =>
          row.objectRef === modelId &&
          row.fieldName === catalogField.name &&
          row.visibility === 'hidden',
      ),
  ),
);

// svelte-ignore state_referenced_locally
let values = $state<Record<string, unknown>>(
  blankFieldMap(active, catalogModels),
);
// svelte-ignore state_referenced_locally
let loaded = $state(id === undefined);
let error = $state<PlannerDisplayMessage>('');
let errors = $state<Record<string, string>>({});
const requiredFields = $derived(
  inputs.map(({ field, catalogField }) => ({
    ...catalogField,
    name: field.id,
    label: field.label,
    required: field.required ?? catalogField.required,
  })),
);
const summary = $derived(
  errorSummary(requiredFields, errors, i18n.t, i18n.locale),
);
/** The rows an edited row's records point at; see `planFieldMapSave`. */
let rows: Record<string, ModelRecord | undefined> = {};

async function load(rowId: string) {
  const state = await loadFieldMapState(source, active, catalogModels, rowId);
  values = state.values;
  rows = state.rows;
  loaded = true;
}
// svelte-ignore state_referenced_locally
if (id !== undefined) void load(id);

async function save(event: SubmitEvent) {
  event.preventDefault();
  const form = event.currentTarget;
  error = '';
  errors = missingRequired(requiredFields, values, new Set(), i18n.t);
  if (Object.keys(errors).length > 0) {
    await tick();
    focusFirstInvalid(form);
    return;
  }
  try {
    const written = await source.apply(
      planFieldMapSave(active, catalogModels, values, id, rows, preset),
    );
    const primary = fieldMapParts(active).records[primaryIndex(active)];
    const saved = primary ? written[primary.as] : undefined;
    if (!saved)
      throw new Error(i18n.t(M['planner.copy.nothing_was_saved_2a100b']));
    onsaved(saved);
  } catch (cause) {
    error = plannerErrorMessage(cause, {
      key: M['planner.copy.could_not_save_4ff8fa'],
    });
  }
}
</script>

{#if !loaded}
  <p>{i18n.t(M["planner.copy.loading_47d2a5"])}</p>
{:else}
  <form class="smrt-planner-form__root" onsubmit={save} novalidate data-smrt-component="FieldMapForm">
    <h3>{id === undefined ? i18n.t(M["planner.copy.new_18fdd5"]) : i18n.t(M["planner.copy.edit_464c4f"])} {createNoun(active.form.label, noun, noun !== undefined)}</h3>
    {#each inputs as { field, catalogField, modelId } (field.id)}
      <FieldInput
        {modelId}
        field={{ ...catalogField, required: field.required ?? catalogField.required }}
        label={field.label}
        help={field.help}
        idPrefix={active.form.id}
        error={errors[field.id] ? i18n.t(M["planner.copy.label_is_required_760bcf"], { label: field.label }) : undefined}
        value={values[field.id]}
        onchange={(value) => {
          values[field.id] = value;
          delete errors[field.id];
        }}
      />
    {/each}
    {#if summary}<p class="smrt-planner-form__error" role="alert" data-error-summary>{summary}</p>{/if}
    {#if error}<p class="smrt-planner-form__error" role="alert">{i18n.message(error)}</p>{/if}
    <div class="smrt-planner-form__actions">
      <button type="submit">{i18n.t(M["planner.copy.save_1509f5"])}</button>
      <button type="button" class="smrt-field-map-form__secondary" data-smrt-part="action" onclick={oncancel}>{i18n.t(M["planner.copy.cancel_19766e"])}</button>
    </div>
  </form>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  h3 {
    margin: 0;
  }
  .smrt-planner-form__actions {
    display: flex;
    gap: var(--smrt-spacing-2);
  }
  .smrt-planner-form__error {
    margin: 0;
  }
  button {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    cursor: pointer;
  }
}

@layer smrt.theme {
  .smrt-planner-form__error {
    color: var(--smrt-color-error);
  }
  button {
    border: 0;
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
    font: inherit;
  }
  button.smrt-field-map-form__secondary {
    border: var(--smrt-control-border);
    background: transparent;
    color: var(--smrt-color-on-surface);
  }
}

</style>
