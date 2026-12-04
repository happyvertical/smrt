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
import type { CatalogModel } from '../catalog/types.ts';
import {
  blankRecord,
  type ChildTable,
  cellValue,
  columnLabel,
  errorSummary,
  listColumns,
  missingRequired,
  recordTitle,
} from '../data/columns.ts';
import { useDataSource } from '../data/context.ts';
import {
  derivedFieldNames,
  isAllocationModel,
  isLineModel,
  TOTAL_FIELDS,
} from '../data/derived.ts';
import { editableFields, type ModelRecord } from '../data/fakes.ts';
import {
  createNoun,
  fieldLabel,
  formatValue,
  recordCount,
} from '../data/format.ts';
import { relationLabels, resolveRelated, shortId } from '../data/labels.ts';
import {
  type ListSort,
  nextListSort,
  sortListRows,
} from '../data/list-sort.ts';
import { focusFirstInvalid } from '../fields/invalid.ts';
import { type ActiveForm, isFieldMap } from '../forms/active.ts';
import { presentViewField } from '../i18n/fields.js';
import { presentModelLabel } from '../i18n/models.js';
import { appHref } from '../planner/app.svelte.ts';
import { takeCreate } from '../planner/create.ts';
import { modelPath, recordPath } from '../planner/routes.ts';
import type { ViewField } from '../recipes/policy.ts';
import { inScope, type RowScope } from '../recipes/scope.ts';
import type { FieldMapForm as FieldMapFormShape } from '../recipes/types.ts';
import '../styles/planner-forms.css';
import '../styles/planner-lists.css';
import ChildRecords from './ChildRecords.svelte';
import FieldInput from './FieldInput.svelte';
import FieldMapForm from './FieldMapForm.svelte';

interface ModelWorkspaceProps {
  model: CatalogModel;
  /** The fields to show, policy applied; defaults to every editable field. */
  fields?: ViewField[];
  /**
   * The forms of the added recipes for this model. A field-map form replaces
   * the generic one: New offers each, and Edit uses the first, so the related
   * rows it saves (a Customer's Profile) are edited together.
   */
  forms?: ActiveForm[];
  /**
   * Records that live inside this one (line items): shown under an open
   * record, filtered to it, with the foreign key preset and hidden.
   */
  childTables?: ChildTable[];
  /** The list's heading (the menu entry's label); defaults to the plural name. */
  title?: string;
  /** What New creates, e.g. "sales order"; defaults to the model's name. */
  noun?: string;
  /** The slice of rows this page lists (a filtered nav entry), if any. */
  scope?: RowScope;
  /** Values a new row carries so it stays in `scope`. */
  preset?: Record<string, unknown>;
  /** An in-app path as a link; the planner's `appHref` by default. */
  href?: (path: string) => string;
}

let {
  model,
  fields: shownFields,
  forms = [],
  childTables = [],
  title,
  noun,
  scope,
  preset,
  href = appHref,
}: ModelWorkspaceProps = $props();

const source = useDataSource();
const fields = $derived<ViewField[]>(
  (
    shownFields ??
    editableFields(model).map((f) => ({
      ...f,
      label: fieldLabel(f),
      labelSource: 'schema' as const,
    }))
  ).map((field) => presentViewField(field, model.id, i18n)),
);
const mapForms = $derived(
  forms.filter((f): f is ActiveForm<FieldMapFormShape> => isFieldMap(f)),
);
const columns = $derived(listColumns(fields));
/** Shown but not typed: a line's amount, a parent's totals. */
const calculated = $derived(
  derivedFieldNames(
    model,
    childTables.some((c) => isLineModel(c.model)),
    childTables.some((c) => isAllocationModel(c.model)),
  ),
);
/** Subtotal, tax and total, shown as one summary. */
const totalFields = $derived(
  fields.filter(
    (f) =>
      calculated.has(f.name) &&
      (TOTAL_FIELDS as readonly string[]).includes(f.name),
  ),
);
const newNoun = $derived(noun ?? presentModelLabel(model, i18n).toLowerCase());
const heading = $derived(presentModelLabel(model, i18n, title, true));
const packageId = $derived(getModelByQualifiedName(model.id)?.pkg.id ?? '');
/** A row opens its record page (smrt#3718 record view). */
const viewHref = (row: ModelRecord) =>
  href(recordPath(packageId, model.name, row.id));
/**
 * The list narrowed to one record's rows ("View all" on a record page): the
 * reference field the scope filters on, so the heading can say whose rows
 * these are and offer the whole list.
 */
const filterField = $derived(
  scope?.equals !== undefined
    ? fields.find(
        (f) =>
          f.name === scope.field &&
          (f.type === 'foreignKey' || f.type === 'crossPackageRef') &&
          f.related,
      )
    : undefined,
);
let filterLabel = $state('');
$effect(() => {
  const field = filterField;
  const id = scope?.equals;
  filterLabel = '';
  if (!field?.related || id === undefined) return;
  const target = getModelByQualifiedName(field.related)?.model;
  if (!target) return;
  void resolveRelated(source, target, id, i18n.locale).then((found) => {
    if (found && filterField === field) filterLabel = found.label;
  });
});

let rows = $state<ModelRecord[]>([]);
let sort = $state<ListSort | null>(null);
/** Labels of the records the rows point at, so a cell shows a name, not an id. */
let labels = $state(new Map<string, string>());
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
/** `null` closed, `'new'` creating, otherwise the id being edited. */
let editing = $state<string | 'new' | null>(null);
/** The field-map form open when `mapForms` replace the generic form. */
let mapForm = $state<ActiveForm<FieldMapFormShape> | undefined>(undefined);
let draft = $state<Record<string, unknown>>({});
/** Bumped each time a form opens, so inputs remount with the new draft. */
let formKey = $state(0);
/** Required fields the last save found empty, by field name. */
let errors = $state<Record<string, string>>({});
/** Why the data source refused the last save or delete (an issued document's lines). */
let failure = $state<PlannerDisplayMessage>('');
const summary = $derived(errorSummary(fields, errors, i18n.t, i18n.locale));
const reason = (error: unknown) => plannerErrorMessage(error);
/** What names a row to a person: its customer or reference, else a short id. */
const nameOf = (row: ModelRecord) =>
  recordTitle(model, fields, row, labels, i18n.locale) || shortId(row.id);
const editTitle = $derived(
  editing && editing !== 'new'
    ? recordTitle(
        model,
        fields,
        rows.find((r) => r.id === editing) ?? {},
        labels,
      )
    : '',
);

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
  const listed = (await source.list(model)).filter((row) =>
    inScope(scope, row),
  );
  labels = await relationLabels(source, fields, listed, i18n.locale);
  rows = listed;
  loaded = true;
}

$effect(() => {
  // Reload (and close any open form) when the model changes.
  model.id;
  scope;
  sort = null;
  editing = null;
  loaded = false;
  void load().then(() => {
    // A section page's "New ..." arrives with the form already open.
    if (typeof location !== 'undefined' && takeCreate(location.pathname))
      startCreate(mapForms[0]);
  });
});

// A reset (a cookbook applied, the app reset) swaps the rows underneath an
// open page: read them again rather than keep showing the old ones.
$effect(() => source.onReset?.(() => void load()));

async function savedMap() {
  editing = null;
  await load();
}

function startCreate(form?: ActiveForm<FieldMapFormShape>) {
  if (form) {
    mapForm = form;
    editing = 'new';
    formKey++;
    return;
  }
  mapForm = undefined;
  draft = { ...blankRecord(fields), ...preset };
  errors = {};
  editing = 'new';
  formKey++;
}

/** A click on the row (not on one of its controls) opens the record. */
function openRow(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (target?.closest('a, button')) return;
  const link = event.currentTarget as HTMLElement;
  link.querySelector<HTMLAnchorElement>('a[data-view]')?.click();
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
  failure = '';
  try {
    if (editing === 'new') {
      const created = await source.create(model, values);
      // A record with line items stays open after its first save, so they
      // can be added to it right away.
      editing = childTables.length ? created.id : null;
      if (editing) {
        draft = { ...created };
        formKey++;
      }
    } else if (editing) {
      await source.update(model, editing, values);
      editing = null;
    }
  } catch (error) {
    // The write was undone; the form stays open with the reason.
    failure = reason(error);
    return;
  }
  await load();
}

/** A line item changed: bring the open record's calculated totals up to date. */
async function refreshDerived() {
  if (!editing || editing === 'new') return;
  const fresh = await source.get(model, editing);
  if (fresh) {
    for (const name of calculated) draft[name] = fresh[name];
    // What is paid moves the status too (paid, overdue).
    if (calculated.has('amountPaid')) draft.status = fresh.status;
  }
  await load();
}

async function remove(row: ModelRecord) {
  failure = '';
  try {
    await source.delete(model, row.id);
  } catch (error) {
    failure = reason(error);
    return;
  }
  await load();
}
</script>

<section data-smrt-component="ModelWorkspace">
  <header>
    <h2>{heading} {#if loaded}<small>{recordCount(rows.length, i18n.locale, i18n.t)}</small>{/if}</h2>
    {#if failure}
      <p class="smrt-planner-form__error" role="alert" data-write-error>{i18n.message(failure)}</p>
    {/if}
    {#if filterField}
      <p class="smrt-model-workspace__filter" data-list-filter data-smrt-part="meta">
        {filterField.label}: {filterLabel || shortId(scope?.equals)}
        · <a href={href(modelPath(packageId, model.name))}>{i18n.t(M["planner.copy.show_all_2150d8"])}</a>
      </p>
    {/if}
    {#if mapForms.length}
      {#each mapForms as active (active.form.id)}
        <button type="button" onclick={() => startCreate(active)}>
          {i18n.t(M["planner.copy.new_18fdd5"])} {createNoun(active.form.label, noun, mapForms.length === 1)}
        </button>
      {/each}
    {:else}
      <button type="button" onclick={() => startCreate()}>{i18n.t(M["planner.copy.new_18fdd5"])} {newNoun}</button>
    {/if}
  </header>

  {#if editing}
    {#key formKey}
    {#if mapForm}
      <FieldMapForm
        active={mapForm}
        id={editing === 'new' ? undefined : editing}
        {preset}
        noun={mapForms.length === 1 ? noun : undefined}
        onsaved={savedMap}
        oncancel={() => (editing = null)}
      />
    {:else}
    <form class="smrt-planner-form__root" onsubmit={save} novalidate>
      <h3>{editing === 'new' ? i18n.t(M["planner.copy.new_value1_e9bc6e"], { value1: newNoun }) : editTitle || presentModelLabel(model, i18n)}</h3>
      {#each fields as field (field.name)}
        {#if totalFields.includes(field)}
          {#if field === totalFields[0]}
            <div class="smrt-planner-form__derived smrt-planner-form__totals" data-derived-group="totals">
              <dl>
                {#each totalFields as total (total.name)}
                  <div>
                    <dt>{total.label}</dt>
                    <dd>
                      <output data-derived={total.name}>
                        {formatValue(total, draft[total.name] ?? 0, labels, i18n.locale, i18n.t, i18n.hasMessage)}
                      </output>
                    </dd>
                  </div>
                {/each}
              </dl>
              <small>{i18n.t(M["planner.copy.calculated_from_the_line_items_a73326"])}</small>
            </div>
          {/if}
        {:else if calculated.has(field.name)}
          <div class="smrt-planner-form__derived">
            <FieldLabel label={field.label} />
            <output data-derived={field.name}>
              {formatValue(field, draft[field.name] ?? 0, labels, i18n.locale, i18n.t, i18n.hasMessage) || '—'}
            </output>
            <small>{i18n.t(M["planner.copy.calculated_from_the_payments_applied_to_this_record_e1a02e"])}</small>
          </div>
        {:else}
          <FieldInput
            {field}
        error={errors[field.name] ? i18n.t(M["planner.copy.label_is_required_760bcf"], { label: field.label }) : undefined}
            modelId={model.id}
            label={field.label}
            help={field.help}
            value={draft[field.name]}
            onchange={(value) => {
              draft[field.name] = value;
              delete errors[field.name];
            }}
          />
        {/if}
      {/each}
      {#if summary}
        <p class="smrt-planner-form__error" role="alert" data-error-summary>{summary}</p>
      {/if}
      <div class="smrt-planner-form__actions">
        <button type="submit">{i18n.t(M["planner.copy.save_1509f5"])}</button>
        <button type="button" class="smrt-model-workspace__secondary" onclick={() => (editing = null)} data-smrt-part="action">
          {childTables.length ? i18n.t(M["planner.copy.back_to_list_5da8f7"]) : i18n.t(M["planner.copy.cancel_19766e"])}
        </button>
      </div>
    </form>
    {/if}
    {/key}
    {#if editing !== 'new'}
      {#each childTables as child (child.model.id)}
        <ChildRecords
          model={child.model}
          fields={child.fields}
          fk={child.fk}
          title={child.title}
          noun={child.noun}
          parentId={editing}
          onchanged={refreshDerived}
        />
      {/each}
    {/if}
  {/if}

  {#if editing && childTables.length}
    <!-- The open record (with its line items) stands in for the list. -->
  {:else if !loaded}
    <p>{i18n.t(M["planner.copy.loading_47d2a5"])}</p>
  {:else if rows.length === 0}
    <p>{i18n.t(M["planner.copy.no_records_yet_create_one_above_3b97f2"])}</p>
  {:else}
    <div class="smrt-model-workspace__scroll" data-smrt-part="body">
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
            <th scope="col"><span class="smrt-model-workspace__visually-hidden" data-smrt-part="label">{i18n.t(M["planner.copy.actions_ff8059"])}</span></th>
          </tr>
        </thead>
        <tbody>
          {#each sortedRows as row (row.id)}
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
            <tr class="smrt-model-workspace__row" onclick={openRow} data-smrt-part="row">
              {#each columns as column (column.name)}
                <td>{formatValue(column, cellValue(column, row), labels, i18n.locale, i18n.t, i18n.hasMessage)}</td>
              {/each}
              <td class="smrt-model-workspace__row-actions" data-smrt-part="actions">
                <a
                  class="smrt-model-workspace__secondary"
                  href={viewHref(row)}
                  aria-label={i18n.t(M["planner.copy.view_value1_2efb65"], { value1: nameOf(row) })}
                  data-view
                  data-smrt-part="action"
                >
                  {i18n.t(M["planner.copy.view_dcc839"])}
                </a>
                <button
                  type="button"
                  class="smrt-model-workspace__secondary"
                  aria-label={i18n.t(M["planner.copy.delete_value1_ff5250"], { value1: nameOf(row) })}
                  onclick={() => remove(row)}
                  data-smrt-part="action"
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
  section {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  header {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-3);
    align-items: center;
    justify-content: space-between;
  }
  h2,
  h3 {
    margin: 0;
  }
  .smrt-planner-form__actions,
  .smrt-model-workspace__row-actions {
    display: flex;
    gap: var(--smrt-spacing-2);
  }
  .smrt-planner-form__error {
    margin: 0;
  }
  .smrt-planner-form__derived {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-planner-form__totals dl {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2) var(--smrt-spacing-6);
    margin: 0 0 var(--smrt-spacing-1);
  }
  .smrt-planner-form__totals dd {
    margin: 0;
  }
  .smrt-model-workspace__scroll {
    overflow-x: auto;
  }
  .smrt-model-workspace__filter {
    margin: 0;
    flex: 1 1 100%;
  }
  .smrt-model-workspace__row {
    cursor: pointer;
  }
  table {
    width: 100%;
  }
  th,
  td {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    white-space: nowrap;
  }
  button {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    cursor: pointer;
  }
  button.smrt-model-workspace__secondary,
  a.smrt-model-workspace__secondary {
    display: inline-block;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-model-workspace__visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}

@layer smrt.theme {
  small {
    color: var(--smrt-color-on-surface-variant);
    font-weight: 400;
  }
  .smrt-planner-form__error {
    color: var(--smrt-color-error);
  }
  .smrt-planner-form__totals dt {
    color: var(--smrt-color-on-surface-variant);
    font-size: 0.875rem;
  }
  .smrt-planner-form__totals dd {
    font-weight: 600;
  }
  .smrt-model-workspace__filter {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.8125rem);
  }
  .smrt-model-workspace__row:hover td {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-hover) * 100%), transparent);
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
  button.smrt-model-workspace__secondary,
  a.smrt-model-workspace__secondary {
    border: var(--smrt-control-border);
    border-radius: var(--smrt-radius-medium);
    background: transparent;
    color: var(--smrt-color-on-surface);
    text-decoration: none;
  }
}

</style>
