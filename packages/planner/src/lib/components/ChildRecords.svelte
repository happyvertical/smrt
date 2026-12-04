<script lang="ts">
import {
  type PlannerDisplayMessage,
  plannerErrorMessage,
} from '../i18n/stock.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { FieldLabel } from '@happyvertical/smrt-ui/forms';
import { tick } from 'svelte';
import { getModelByQualifiedName } from '../catalog/index.ts';
import type { CatalogField, CatalogModel } from '../catalog/types.ts';
import {
  blankChild,
  cellValue,
  columnLabel,
  errorSummary,
  listColumns,
  missingRequired,
  recordTitle,
  rowsOf,
} from '../data/columns.ts';
import { useDataSource } from '../data/context.ts';
import {
  derivedFieldNames,
  isLineModel,
  isProductField,
  lineAmount,
  productPrefill,
} from '../data/derived.ts';
import type { ModelRecord } from '../data/fakes.ts';
import { formatValue } from '../data/format.ts';
import { relationLabels, shortId } from '../data/labels.ts';
import {
  type ListSort,
  nextListSort,
  sortListRows,
} from '../data/list-sort.ts';
import { focusFirstInvalid } from '../fields/invalid.ts';
import { presentViewField } from '../i18n/fields.js';
import { presentModelLabel } from '../i18n/models.js';
import type { ViewField } from '../recipes/policy.ts';
import '../styles/planner-lists.css';
import FieldInput from './FieldInput.svelte';

interface ChildRecordsProps {
  model: CatalogModel;
  fields: ViewField[];
  /** The child's field that holds the parent's id; preset and never shown. */
  fk: string;
  parentId: string;
  title: string;
  noun?: string;
  /** Called after a row is added, changed or removed (the parent's totals moved). */
  onchanged?: () => void;
}

let {
  model,
  fields: allFields,
  fk,
  parentId,
  title,
  noun,
  onchanged,
}: ChildRecordsProps = $props();

const source = useDataSource();
// The product comes first on a line item: picking it fills in the rest.
const fields = $derived(
  [...allFields.filter((f) => f.name !== fk)]
    .map((field) => presentViewField(field, model.id, i18n))
    .sort(
      (a, b) =>
        Number(isLine && isProductField(b)) -
        Number(isLine && isProductField(a)),
    ),
);
const isLine = $derived(isLineModel(model));
const columns = $derived(listColumns(fields));
const calculated = $derived(derivedFieldNames(model, false));
/** The line's amount as it will be saved, live as quantity and price change. */
const derivedPreview = (name: string): unknown =>
  name === 'amount' ? lineAmount(draft) : draft[name];
let errors = $state<Record<string, string>>({});
let saveError = $state<PlannerDisplayMessage>('');
let removeError = $state<PlannerDisplayMessage>('');
const summary = $derived(
  errorSummary(fields, errors, i18n.t, i18n.locale) || i18n.message(saveError),
);

let rows = $state<ModelRecord[]>([]);
let labels = $state(new Map<string, string>());
let sort = $state<ListSort | null>(null);
const sortedRows = $derived(
  sortListRows(
    rows,
    sort,
    (row, key) => {
      const column = columns.find((item) => item.name === key);
      if (!column) return undefined;
      const value = cellValue(column, row);
      return column.type === 'foreignKey' || column.type === 'crossPackageRef'
        ? formatValue(
            column,
            value,
            labels,
            i18n.locale,
            i18n.t,
            i18n.hasMessage,
          )
        : value;
    },
    i18n.locale,
  ),
);
let loaded = $state(false);
/** `null` closed, `'new'` adding, otherwise the id being edited. */
let editing = $state<string | 'new' | null>(null);
let draft = $state<Record<string, unknown>>({});
let formKey = $state(0);

// Locale changes refresh display labels without closing a form or changing stored rows.
$effect(() => {
  const locale = i18n.locale;
  const currentRows = rows;
  let active = true;
  void relationLabels(source, fields, currentRows, locale).then((next) => {
    if (active) labels = next;
  });
  return () => {
    active = false;
  };
});

async function load() {
  const listed = rowsOf(await source.list(model), fk, parentId);
  labels = await relationLabels(source, fields, listed, i18n.locale);
  rows = listed;
  loaded = true;
}

$effect(() => {
  // Reload when the parent record (or the child model) changes.
  model.id;
  parentId;
  sort = null;
  editing = null;
  loaded = false;
  void load();
});

const nameOf = (row: ModelRecord) =>
  recordTitle(model, fields, row, labels, i18n.locale) || shortId(row.id);

function startCreate() {
  errors = {};
  saveError = '';
  draft = blankChild(fields, fk, parentId);
  editing = 'new';
  formKey++;
}

function startEdit(row: ModelRecord) {
  errors = {};
  saveError = '';
  draft = { ...row };
  editing = row.id;
  formKey++;
}

/** A field changed; picking a product on a line fills description and price. */
async function changed(field: CatalogField, value: unknown) {
  draft[field.name] = value;
  delete errors[field.name];
  if (!isLine || !isProductField(field) || typeof value !== 'string') return;
  const target = field.related && getModelByQualifiedName(field.related)?.model;
  const product = target ? await source.get(target, value) : undefined;
  Object.assign(draft, productPrefill(model, product));
}

async function save(event: SubmitEvent) {
  event.preventDefault();
  const form = event.currentTarget;
  errors = missingRequired(fields, draft, calculated, i18n.t);
  if (Object.keys(errors).length > 0) {
    await tick();
    focusFirstInvalid(form);
    return;
  }
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    if (!calculated.has(field.name)) values[field.name] = draft[field.name];
  }
  values[fk] = parentId;
  try {
    if (editing === 'new') await source.create(model, values);
    else if (editing) await source.update(model, editing, values);
  } catch (failure) {
    // Money the model refuses (a discount above the line's price): the
    // write was undone, and the form stays open with the reason.
    saveError = plannerErrorMessage(failure);
    return;
  }
  saveError = '';
  editing = null;
  await load();
  onchanged?.();
}

async function remove(row: ModelRecord) {
  removeError = '';
  try {
    await source.delete(model, row.id);
  } catch (failure) {
    // An issued document keeps its lines: the delete was undone.
    removeError = plannerErrorMessage(failure);
    return;
  }
  await load();
  onchanged?.();
}
</script>

<section class="smrt-child-records__root" data-child-model={model.name} data-smrt-component="ChildRecords">
  <header>
    <h3>{title} <small>{new Intl.NumberFormat(i18n.locale).format(rows.length)}</small></h3>
    {#if removeError}
      <p class="smrt-child-records__error" data-smrt-part="error" role="alert" data-remove-error>{i18n.message(removeError)}</p>
    {/if}
    <button type="button" class="smrt-child-records__secondary" data-smrt-part="action" onclick={startCreate}>
      {i18n.t(M["planner.copy.add_9fd728"])} {noun ?? presentModelLabel(model, i18n).toLowerCase()}
    </button>
  </header>

  {#if editing}
    {#key formKey}
      <form onsubmit={save} novalidate>
        {#each fields as field (field.name)}
          {#if calculated.has(field.name)}
            <div class="smrt-child-records__derived" data-smrt-part="field">
              <FieldLabel label={field.label} />
              <output data-derived={field.name}>
                {formatValue(field, derivedPreview(field.name), labels, i18n.locale, i18n.t, i18n.hasMessage)}
              </output>
              <small>{i18n.t(M["planner.copy.calculated_from_quantity_price_discount_and_tax_39e49b"])}</small>
            </div>
          {:else}
            <FieldInput
              {field}
            error={errors[field.name] ? i18n.t(M["planner.copy.label_is_required_760bcf"], { label: field.label }) : undefined}
              modelId={model.id}
              label={field.label}
              help={field.help}
              value={draft[field.name]}
              onchange={(value) => changed(field, value)}
            />
          {/if}
        {/each}
        {#if summary}
          <p class="smrt-child-records__error" data-smrt-part="error" role="alert" data-error-summary>{summary}</p>
        {/if}
        <div class="smrt-child-records__actions" data-smrt-part="actions">
          <button type="submit">{i18n.t(M["planner.copy.save_1509f5"])}</button>
          <button type="button" class="smrt-child-records__secondary" data-smrt-part="action" onclick={() => (editing = null)}>
            {i18n.t(M["planner.copy.cancel_19766e"])}
          </button>
        </div>
      </form>
    {/key}
  {/if}

  {#if !loaded}
    <p>{i18n.t(M["planner.copy.loading_47d2a5"])}</p>
  {:else if rows.length === 0}
    <p class="smrt-child-records__empty" data-smrt-part="empty">{i18n.t(M["planner.copy.none_yet_bd3ce6"])}</p>
  {:else}
    <div class="smrt-child-records__scroll" data-smrt-part="body">
      <table class="smrt-planner-list__root">
        <thead>
          <tr>
            {#each columns as column (column.name)}
              <th scope="col" aria-sort={sort?.key === column.name ? sort.direction : 'none'}>
                <button type="button" class="smrt-planner-list__sort" onclick={() => (sort = nextListSort(sort, column.name))}>
                  {columnLabel(column, i18n.t)}<span class="smrt-planner-list__icon" aria-hidden="true">{sort?.key === column.name ? (sort.direction === 'ascending' ? '↑' : '↓') : '↕'}</span>
                </button>
              </th>
            {/each}
            <th scope="col"><span class="smrt-child-records__visually-hidden" data-smrt-part="label">{i18n.t(M["planner.copy.actions_ff8059"])}</span></th>
          </tr>
        </thead>
        <tbody>
          {#each sortedRows as row (row.id)}
            <tr>
              {#each columns as column (column.name)}
                <td>{formatValue(column, cellValue(column, row), labels, i18n.locale, i18n.t, i18n.hasMessage)}</td>
              {/each}
              <td class="smrt-child-records__row-actions" data-smrt-part="actions">
                <button
                  type="button"
                  class="smrt-child-records__secondary" data-smrt-part="action"
                  aria-label={i18n.t(M["planner.copy.edit_value1_b3cfc6"], { value1: nameOf(row) })}
                  onclick={() => startEdit(row)}
                >
                  {i18n.t(M["planner.copy.edit_464c4f"])}
                </button>
                <button
                  type="button"
                  class="smrt-child-records__secondary" data-smrt-part="action"
                  aria-label={i18n.t(M["planner.copy.delete_value1_ff5250"], { value1: nameOf(row) })}
                  onclick={() => remove(row)}
                >
                  {i18n.t(M["planner.copy.delete_e2d0a5"])}
                </button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-child-records__root {
    display: grid;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-3) var(--smrt-spacing-4);
  }
  header {
    display: flex;
    gap: var(--smrt-spacing-3);
    align-items: center;
    justify-content: space-between;
  }
  h3 {
    margin: 0;
  }
  p {
    margin: 0;
  }
  form {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  .smrt-child-records__error {
    margin: 0;
  }
  .smrt-child-records__derived {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-child-records__actions,
  .smrt-child-records__row-actions {
    display: flex;
    gap: var(--smrt-spacing-2);
  }
  .smrt-child-records__scroll {
    overflow-x: auto;
  }
  table {
    width: 100%;
  }
  th,
  td {
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
    white-space: nowrap;
  }
  button {
    padding: var(--smrt-spacing-1) var(--smrt-spacing-3);
    cursor: pointer;
  }
  .smrt-child-records__visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}

@layer smrt.theme {
  .smrt-child-records__root {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-large);
  }
  h3 {
    font: var(--smrt-typography-title-medium-font);
    letter-spacing: var(--smrt-typography-title-medium-tracking);
  }
  small,
  .smrt-child-records__empty {
    color: var(--smrt-color-on-surface-variant);
    font-weight: 400;
  }
  .smrt-child-records__error {
    color: var(--smrt-color-error);
  }
  table {
    font-size: 0.875rem;
  }
  th,
  td {
    border-bottom: var(--smrt-hairline);
    text-align: left;
  }
  button {
    border: 0;
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
    font: inherit;
  }
  button.smrt-child-records__secondary {
    border: var(--smrt-control-border);
    background: transparent;
    color: var(--smrt-color-on-surface);
  }
}

</style>
