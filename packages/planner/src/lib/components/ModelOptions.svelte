<script lang="ts">
import { presentModelLabel } from '../i18n/models.js';
import type { PlannerDisplayMessage } from '../i18n/stock.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { Input, Switch } from '@happyvertical/smrt-ui/forms';
import type { CatalogModel } from '../catalog/types.ts';
import {
  draftFrom,
  formFields,
  isFieldLockedOn,
  type ModelDraft,
  narrowedFromDraft,
  resolveExposure,
  rowsFromDraft,
  SURFACE_LABEL,
  SURFACES,
} from '../recipes/policy.ts';
import { recipeState } from '../recipes/state.svelte.ts';
import type { RecipeModelHints } from '../recipes/types.ts';
import FieldInput from './FieldInput.svelte';

interface ModelOptionsProps {
  model: CatalogModel;
  /** The recipe's curation hints for this model. */
  hints?: RecipeModelHints;
  /** The heading level of the model's title (3 by default). */
  headingLevel?: number;
}

let { model, hints, headingLevel = 3 }: ModelOptionsProps = $props();

function fresh(): ModelDraft {
  return draftFrom(
    model,
    hints,
    recipeState.rows,
    recipeState.narrowed[model.id] ?? [],
  );
}

// The draft is the form's own copy; it is only written back on Save.
let draft = $state<ModelDraft>(fresh());
let status = $state<PlannerDisplayMessage>('');

// What the recipe starts from, so locks and hidden parameters are known.
const seed = $derived(formFields(model, hints));
const exposure = $derived(resolveExposure(model, hints));
const hiddenByRecipe = $derived(
  Object.entries(hints?.fields ?? {})
    .filter(([, hint]) => hint.visibility === 'hidden')
    .map(([name]) => name),
);

function save(event: SubmitEvent) {
  event.preventDefault();
  recipeState.save(
    model.id,
    rowsFromDraft(model, hints, draft),
    narrowedFromDraft(model, hints, draft),
  );
  status = {
    key: M['planner.copy.options_saved_the_views_below_use_them_6f1e1b'],
  };
}

function reset() {
  recipeState.reset(model.id);
  draft = fresh();
  status = {
    key: M['planner.copy.options_reset_to_the_recipe_defaults_e6e0a2'],
  };
}

function setOrder(name: string, raw: string) {
  const value = Number(raw);
  if (raw.trim() !== '' && Number.isFinite(value)) {
    draft.fields[name].order = value;
  }
}
const modelLabel = $derived(presentModelLabel(model, i18n));
const optionsLabel = $derived(
  i18n.t(M['planner.copy.options_for_value1_82d262'], { value1: modelLabel }),
);
</script>

<form class="smrt-model-options__root" onsubmit={save} aria-label={optionsLabel} data-smrt-component="ModelOptions">
  <svelte:element this={`h${Math.min(headingLevel, 6)}`}>{optionsLabel}</svelte:element>
  <p class="smrt-model-options__hint" data-smrt-part="description">
    {i18n.t(M["planner.copy.stored_in_the_05f2bf"])} <code>{model.collection}</code> {i18n.t(M["planner.copy.table_switch_fields_on_or_off_and_set_their_label_help__0fb9ba"])}
  </p>

  <fieldset>
    <legend>{i18n.t(M["planner.copy.exposure_can_only_be_narrowed_20c61c"])}</legend>
    <div class="smrt-model-options__surfaces" data-smrt-part="grid">
      {#each SURFACES as surface (surface)}
        <Switch
          checked={draft.exposure[surface]}
          disabled={exposure[surface].locked}
          onchange={(event) => (draft.exposure[surface] = event.currentTarget.checked)}
          label={i18n.t(M["planner.copy.expose_value1_over_value2_value3_e295f8"], { value1: modelLabel, value2: SURFACE_LABEL[surface], value3: exposure[surface].available ? '' : i18n.t(M["planner.copy.none_declared_144c6e"]) })}
        />
      {/each}
    </div>
  </fieldset>

  {#each seed as entry (entry.field.name)}
    {@const name = entry.field.name}
    {@const lockedOn = isFieldLockedOn(entry)}
    {@const frozen = entry.locked}
    {#if draft.fields[name]}
      <fieldset class="smrt-model-options__field" data-smrt-part="field">
        <legend><code>{name}</code> <span class="smrt-model-options__type" data-smrt-part="meta">{entry.field.type}</span></legend>
        <Switch
          checked={draft.fields[name].use}
          disabled={lockedOn}
          onchange={(event) => (draft.fields[name].use = event.currentTarget.checked)}
          label={i18n.t(M["planner.copy.use_field_value1_value2_7e90c7"], { value1: name, value2: entry.required ? i18n.t(M["planner.copy.required_e68d8d"]) : frozen ? i18n.t(M["planner.copy.locked_d990ae"]) : '' })}
        />
        <div class="smrt-model-options__controls" data-smrt-part="grid">
          <label>
            <span>{i18n.t(M["planner.copy.label_0e6637"])}</span>
            <Input
              bind:value={draft.fields[name].label}
              disabled={frozen}
              aria-label={i18n.t(M["planner.copy.label_for_value1_a6750e"], { value1: name })}
            />
          </label>
          <label>
            <span>{i18n.t(M["planner.copy.help_text_c4cd2b"])}</span>
            <Input
              bind:value={draft.fields[name].help}
              disabled={frozen}
              aria-label={i18n.t(M["planner.copy.help_text_for_value1_3cf299"], { value1: name })}
            />
          </label>
          <fieldset class="smrt-model-options__default" disabled={frozen} data-smrt-part="value">
            <FieldInput
              field={{ ...entry.field, required: false }}
              modelId={model.id}
              creatable={false}
              label={i18n.t(M["planner.copy.default_value_for_value1_04a958"], { value1: name })}
              idPrefix={`default-${model.name}`}
              value={draft.fields[name].default}
              onchange={(value) => {
                draft.fields[name].default = value;
              }}
            />
          </fieldset>
          <label>
            <span>{i18n.t(M["planner.copy.order_6be090"])}</span>
            <Input
              type="number"
              value={draft.fields[name].order}
              disabled={frozen}
              oninput={(event) => setOrder(name, event.currentTarget.value)}
              aria-label={i18n.t(M["planner.copy.order_of_value1_45ffc0"], { value1: name })}
            />
          </label>
        </div>
      </fieldset>
    {/if}
  {/each}

  {#if hiddenByRecipe.length}
    <p class="smrt-model-options__hint" data-smrt-part="description">
      {i18n.t(M["planner.copy.hidden_by_the_recipe_e89fb2"])} {hiddenByRecipe.join(', ')}.
    </p>
  {/if}

  <div class="smrt-model-options__actions" data-smrt-part="actions">
    <button type="submit">{i18n.t(M["planner.copy.save_options_8d9fe6"])}</button>
    <button type="button" class="smrt-model-options__secondary" onclick={reset} data-smrt-part="action">
      {i18n.t(M["planner.copy.reset_to_recipe_defaults_abb801"])}
    </button>
  </div>
  <p class="smrt-model-options__status" role="status" aria-live="polite" data-smrt-part="status">{i18n.message(status)}</p>
</form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-model-options__root {
    display: grid;
    gap: var(--smrt-spacing-3);
  }
  h3,
  h4,
  h5,
  h6,
  p {
    margin: 0;
  }
  fieldset {
    display: grid;
    gap: var(--smrt-spacing-2);
    margin: 0;
    padding: var(--smrt-spacing-3) var(--smrt-spacing-4);
  }
  .smrt-model-options__surfaces,
  .smrt-model-options__controls {
    display: grid;
    gap: var(--smrt-spacing-3);
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  }
  label {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  fieldset.smrt-model-options__default {
    padding: 0;
  }
  .smrt-model-options__actions {
    display: flex;
    gap: var(--smrt-spacing-2);
  }
  button {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    cursor: pointer;
  }
}

@layer smrt.theme {
  .smrt-model-options__hint,
  .smrt-model-options__type {
    color: var(--smrt-color-on-surface-variant);
  }
  fieldset {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-large);
  }
  label {
    font-weight: 500;
  }
  fieldset.smrt-model-options__default {
    border: 0;
  }
  fieldset.smrt-model-options__default:disabled {
    opacity: 0.6;
  }
  button {
    border: 0;
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
    font: inherit;
  }
  button.smrt-model-options__secondary {
    border: var(--smrt-control-border);
    background: transparent;
    color: var(--smrt-color-on-surface);
  }
  /* Forced colours: a disabled default reads as GrayText, not by opacity. */
  @media (forced-colors: active) {
    fieldset.smrt-model-options__default:disabled {
      color: GrayText;
      opacity: 1;
    }
  }
}

</style>
