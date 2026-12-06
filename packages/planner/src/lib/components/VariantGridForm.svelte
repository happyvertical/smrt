<script lang="ts">
import {
  type PlannerDisplayMessage,
  plannerErrorMessage,
} from '../i18n/stock.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { TagsInput } from '@happyvertical/smrt-ui/forms';
import { useDataSource } from '../data/context.ts';
import type { ActiveForm } from '../forms/active.ts';
import { catalogModels } from '../forms/shared.ts';
import {
  blankCell,
  blankGrid,
  cleanValues,
  type ExistingGrid,
  type GridCombo,
  type GridState,
  gridCellInputs,
  gridCombos,
  gridProductInputs,
  loadGrid,
  planGridSave,
  skuCode,
} from '../forms/variantGrid.ts';
import { plannerCount } from '../i18n/count.js';
import type { VariantGridForm } from '../recipes/types.ts';
import '../styles/planner-forms.css';
import FieldInput from './FieldInput.svelte';

interface VariantGridFormProps {
  active: ActiveForm<VariantGridForm>;
  /** The product to edit; omitted when creating. */
  id?: string;
  onsaved: () => void;
  oncancel: () => void;
}

let { active, id, onsaved, oncancel }: VariantGridFormProps = $props();

const source = useDataSource();
const productInputs = $derived(gridProductInputs(active, catalogModels));
const cellInputs = $derived(gridCellInputs(active, catalogModels));

// svelte-ignore state_referenced_locally
let grid = $state<GridState>(blankGrid(active, catalogModels));
let existing = $state<ExistingGrid | undefined>(undefined);
// svelte-ignore state_referenced_locally
let loaded = $state(id === undefined);
let error = $state<PlannerDisplayMessage>('');

async function load(productId: string) {
  const found = await loadGrid(source, active, catalogModels, productId);
  if (found) {
    grid = found.state;
    existing = found.existing;
  }
  loaded = true;
}
// svelte-ignore state_referenced_locally
if (id !== undefined) void load(id);

const combos = $derived(gridCombos(active.form, grid));
/** Axes with values: a matrix needs exactly two. */
const usedAxes = $derived(
  active.form.axes.filter(
    (axis) => cleanValues(grid.axes[axis.name] ?? []).length,
  ),
);
const matrix = $derived(usedAxes.length === 2);
const rowAxis = $derived(usedAxes[0]);
const colAxis = $derived(usedAxes[1]);
const rowValues = $derived(cleanValues(grid.axes[rowAxis?.name ?? ''] ?? []));
const colValues = $derived(cleanValues(grid.axes[colAxis?.name ?? ''] ?? []));
const comboByKey = $derived(new Map(combos.map((c) => [c.key, c])));
const productName = $derived(grid.values.name);

const keyOf = (...values: string[]) => JSON.stringify(values);
const labelOf = (combo: GridCombo) => combo.values.join(' ');

function cellValue(key: string, fieldId: string): unknown {
  return grid.cells[key]?.[fieldId];
}

function setCell(key: string, fieldId: string, value: number | null) {
  grid.cells[key] = {
    ...blankCell(active, catalogModels),
    ...(grid.cells[key] ?? {}),
    [fieldId]: value,
  };
}

function numberFrom(raw: string): number | null {
  if (raw.trim() === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

async function save(event: SubmitEvent) {
  event.preventDefault();
  error = '';
  if (combos.length === 0) {
    error = {
      key: M[
        'planner.copy.add_at_least_one_value_to_sell_such_as_a_size_or_a_colo_830997'
      ],
    };
    return;
  }
  try {
    await source.apply(planGridSave(active, catalogModels, grid, existing));
    onsaved();
  } catch (cause) {
    error = plannerErrorMessage(cause, {
      key: M['planner.copy.could_not_save_4ff8fa'],
    });
  }
}
</script>

{#snippet cellInput(combo: GridCombo)}
  {#each cellInputs as { field } (field.id)}
    <input
      type="number"
      min="0"
      step="1"
      aria-label={`${field.label}, ${labelOf(combo)}`}
      onfocus={(event) => event.currentTarget.select()}
      value={cellValue(combo.key, field.id) ?? ''}
      oninput={(event) =>
        setCell(combo.key, field.id, numberFrom(event.currentTarget.value))}
    />
  {:else}
    <span class="smrt-variant-grid-form__sku" data-smrt-part="value">{skuCode(productName, combo)}</span>
  {/each}
{/snippet}

{#if !loaded}
  <p data-smrt-component="VariantGridForm">{i18n.t(M["planner.copy.loading_47d2a5"])}</p>
{:else}
  <form class="smrt-planner-form__root" onsubmit={save} data-smrt-component="VariantGridForm">
    <h3>{id === undefined ? i18n.t(M["planner.copy.new_value1_e9bc6e"], { value1: active.form.label.toLowerCase() }) : i18n.t(M["planner.copy.edit_value1_b3cfc6"], { value1: active.form.label.toLowerCase() })}</h3>
    {#each productInputs as { field, catalogField } (field.id)}
      <FieldInput
        field={{ ...catalogField, required: field.required ?? catalogField.required }}
        label={field.label}
        help={field.help}
        idPrefix={active.form.id}
        value={grid.values[field.id]}
        onchange={(value) => (grid.values[field.id] = value)}
      />
    {/each}

    {#each active.form.axes as axis (axis.name)}
      <TagsInput
        label={axis.label}
        placeholder={i18n.t(M["planner.copy.add_a_value1_1c8975"], { value1: axis.label.replace(/s$/i, '').toLowerCase() })}
        values={grid.axes[axis.name] ?? []}
        onvalueschange={(values) => (grid.axes[axis.name] = cleanValues(values))}
      />
    {/each}

    <div class="smrt-planner-form__grid" role="group" aria-labelledby={`${active.form.id}-grid`}>
      <h4 id={`${active.form.id}-grid`}>
        {usedAxes.map((a, i) => (i === 0 ? a.label : a.label.toLowerCase())).join(` ${i18n.t(M['planner.copy.by_a7e2d2'])} `) || i18n.t(M["planner.copy.combinations_fcf218"])}
        <small>
          {plannerCount(combos.length, 'combinations', i18n.locale, i18n.t)}{i18n.t(M["planner.copy.one_sku_each_d052e7"])}{cellInputs.length ? i18n.t(M["planner.copy.with_value1_for_each_f22c20"], { value1: new Intl.ListFormat(i18n.locale, { type: 'conjunction' }).format(cellInputs.map((c) => c.field.label.toLowerCase())) }) : ''}
        </small>
      </h4>
      {#if combos.length === 0}
        <p class="smrt-variant-grid-form__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.add_sizes_or_colors_above_to_build_the_grid_173af7"])}</p>
      {:else if matrix && rowAxis && colAxis}
        <div class="smrt-variant-grid-form__scroll" data-smrt-part="panel">
          <table>
            <caption class="smrt-variant-grid-form__visually-hidden" data-smrt-part="caption">
              {rowAxis.label} {i18n.t(M["planner.copy.by_a7e2d2"])} {colAxis.label.toLowerCase()}
            </caption>
            <thead>
              <tr>
                <td><span class="smrt-variant-grid-form__visually-hidden" data-smrt-part="label">{rowAxis.label}</span></td>
                {#each colValues as color (color)}
                  <th scope="col">{color}</th>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each rowValues as size (size)}
                <tr>
                  <th scope="row">{size}</th>
                  {#each colValues as color (color)}
                    {@const combo = comboByKey.get(keyOf(size, color))}
                    <td>{#if combo}{@render cellInput(combo)}{/if}</td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}
        <div class="smrt-variant-grid-form__scroll" data-smrt-part="panel">
          <table>
            <caption class="smrt-variant-grid-form__visually-hidden" data-smrt-part="caption">{i18n.t(M["planner.copy.combinations_fcf218"])}</caption>
            <thead>
              <tr>
                {#each usedAxes as axis (axis.name)}
                  <th scope="col">{axis.label}</th>
                {/each}
                <th scope="col">{cellInputs.length ? cellInputs.map((c) => c.field.label).join(', ') : 'SKU'}</th>
              </tr>
            </thead>
            <tbody>
              {#each combos as combo (combo.key)}
                <tr>
                  {#each combo.values as value, i (i)}
                    <th scope="row">{value}</th>
                  {/each}
                  <td>{@render cellInput(combo)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>

    {#if error}<p class="smrt-planner-form__error" role="alert">{i18n.message(error)}</p>{/if}
    <div class="smrt-planner-form__actions">
      <button type="submit">{i18n.t(M["planner.copy.save_1509f5"])}</button>
      <button type="button" class="smrt-variant-grid-form__secondary" onclick={oncancel} data-smrt-part="action">{i18n.t(M["planner.copy.cancel_19766e"])}</button>
    </div>
  </form>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  h3,
  h4,
  p {
    margin: 0;
  }
  .smrt-planner-form__grid {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  .smrt-variant-grid-form__scroll {
    overflow-x: auto;
  }
  th,
  td {
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
  }
  td input {
    width: 6rem;
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
  }
  .smrt-planner-form__actions {
    display: flex;
    gap: var(--smrt-spacing-2);
  }
  button {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    cursor: pointer;
  }
  .smrt-variant-grid-form__visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}

@layer smrt.theme {
  small,
  .smrt-variant-grid-form__meta,
  .smrt-variant-grid-form__sku {
    color: var(--smrt-color-on-surface-variant);
    font-weight: 400;
  }
  table {
    border-collapse: collapse;
  }
  th,
  td {
    border: var(--smrt-hairline);
    text-align: left;
  }
  td input {
    border: var(--smrt-control-border);
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-surface-control);
    color: var(--smrt-color-on-surface);
    font: inherit;
  }
  .smrt-variant-grid-form__sku {
    font-size: 0.85rem;
  }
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
  button.smrt-variant-grid-form__secondary {
    border: var(--smrt-control-border);
    background: transparent;
    color: var(--smrt-color-on-surface);
  }
}

</style>
