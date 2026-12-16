<script lang="ts">
import { Button, Icon, Popover } from '@happyvertical/smrt-ui';
import type { DataTableSortRule } from '@happyvertical/smrt-ui/data';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Checkbox } from '@happyvertical/smrt-ui/forms';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import ContextHelpButton from '#lib/components/ContextHelpButton.svelte';
import { interfaceCount } from '../../../i18n/count.js';
import { M as ShellM } from '../../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { recordLabel } = $derived(
  createLocalizedFields(shellT, shellI18n.locale),
);
const { modelHref } = $derived(createLocalizedMenu(shellT, shellI18n.locale));

import type { Snippet } from 'svelte';
import RecordList from '#lib/components/RecordList.svelte';
import RecordSearchForm from '#lib/components/RecordSearchForm.svelte';
import { can } from '#lib/ui/access.js';
import { selectColumns } from '#lib/ui/columns.js';
import { documentDrafts } from '#lib/ui/document-drafts.js';
import { createLocalizedFields } from '#lib/ui/fields.js';
import { createLocalizedMenu } from '#lib/ui/menu.js';
import {
  recordSearchHref,
  recordSearchOptions,
} from '#lib/ui/record-search.js';
import { prefilledNewHref } from '#lib/ui/related.js';
import { hasWorkbookStock, liveWorkbookStockField } from '#lib/ui/stock.js';
import { defaultTransactionFields } from '#lib/ui/transaction-list.js';
import { goto } from '$app/navigation';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const description = $derived(data.description);
const info = $derived(description?.models[data.model]);
const picker = $derived(data.picker);
const transaction = $derived(
  picker
    ? undefined
    : description?.transactions?.find(({ model }) => model === data.model),
);
const createTask = $derived(
  description?.experience?.tasks.find(
    (task) => task.kind === 'create' && task.model === data.model,
  ),
);
const filter = $derived(data.filter);
const searchForm = $derived(data.searchForm);
const searchOptions = $derived(
  info ? recordSearchOptions(info, transaction) : [],
);
const fieldOptions = $derived(info ? selectColumns(info, Infinity) : []);
const defaultFields = $derived.by(() => {
  const fields = new Set(
    info ? defaultTransactionFields(info, transaction) : [],
  );
  const liveStock =
    description && liveWorkbookStockField(description, data.model);
  if (liveStock) fields.add(liveStock);
  return fields;
});
const fieldPreferenceKey = $derived(
  `smrt-app-shell:record-fields:${data.session?.activeTenantId ?? ''}:${data.session?.user?.id ?? ''}:${data.model}`,
);
let overrides = $state.raw<Record<string, boolean>>({});
let fieldsOpen = $state(false);
$effect(() => {
  const key = fieldPreferenceKey;
  fieldsOpen = false;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    overrides =
      stored && typeof stored === 'object' && !Array.isArray(stored)
        ? Object.fromEntries(
            Object.entries(stored).filter(
              ([, value]) => typeof value === 'boolean',
            ),
          )
        : {};
  } catch {
    overrides = {};
  }
});
const visibleFields = $derived(
  new Set(
    fieldOptions
      .filter(({ name }) =>
        Object.hasOwn(overrides, name)
          ? overrides[name]
          : defaultFields.has(name),
      )
      .map(({ name }) => name),
  ),
);

function saveFields(next: Record<string, boolean>) {
  overrides = next;
  try {
    if (Object.keys(next).length)
      localStorage.setItem(fieldPreferenceKey, JSON.stringify(next));
    else localStorage.removeItem(fieldPreferenceKey);
  } catch {
    // Keep the current view usable when browser storage is unavailable.
  }
}

function toggleField(name: string, visible: boolean) {
  const next = { ...overrides, [name]: visible };
  if (visible === defaultFields.has(name)) delete next[name];
  saveFields(next);
}
const search = $derived(
  data.search
    ? {
        page: data.search.page,
        total: data.search.total,
        sort: data.search.sort
          ? {
              columnId: data.search.sort.field,
              direction: data.search.sort.direction,
            }
          : undefined,
      }
    : undefined,
);
const browseSort = $derived(
  data.browseSort
    ? { columnId: data.browseSort.field, direction: data.browseSort.direction }
    : undefined,
);
const searchParams = $derived(
  searchForm?.query
    ? {
        ...data.persistent,
        q: searchForm.query,
        searchField: searchForm.field,
        ...(searchForm.sort ? { sort: searchForm.sort } : {}),
      }
    : {
        ...data.persistent,
        ...(searchForm?.sort ? { sort: searchForm.sort } : {}),
      },
);
const pathname = $derived(data.pathname ?? modelHref(data.model));

function changeSearchView(page: number, sort?: DataTableSortRule) {
  void goto(
    recordSearchHref(pathname, searchParams, {
      page: page === 1 ? null : String(page),
      sort: sort ? `${sort.columnId}:${sort.direction}` : null,
    }),
    { reset: false },
  );
}
const filterTarget = $derived(
  filter ? data.references[filter.ref]?.find((r) => r.id === filter.id) : null,
);
const filterLabel = $derived(
  filter && filterTarget
    ? recordLabel(description?.models[filter.ref], filterTarget)
    : (filter?.id ?? ''),
);
const ownerSale = $derived(description?.salePosting?.sale.model === data.model);
const stockModel = $derived(
  description?.salePosting?.stock.model === data.model,
);
const draft = $derived(
  description &&
    documentDrafts(description).find(({ model }) => model === data.model),
);
const createLabel = $derived(
  createTask?.label ??
    (ownerSale
      ? shellT(ShellM['app_shell.workbook_design.operation_sale'])
      : stockModel
        ? shellT(ShellM['app_shell.stock.add_product'])
        : draft
          ? shellT(ShellM[draft.label])
          : undefined),
);
const newHref = $derived(
  filter
    ? prefilledNewHref(data.model, filter.field, filter.id)
    : `${modelHref(data.model)}/new`,
);
</script>

<svelte:head><title>{picker?.label ?? info?.label ?? data.model}</title></svelte:head>

{#snippet fieldPicker(searchField?: Snippet)}
  {#if !picker && fieldOptions.length}
    <div class="smrt-app-shell__record-field-picker">
      <Popover
        label={shellT(ShellM['app_shell.page.fields'])}
        placement="bottom-end"
        bind:open={fieldsOpen}
      >
        {#snippet trigger()}
          <span class="smrt-app-shell__record-field-picker__label">
            <Icon name="chevron-down" size={15} />
            {shellT(ShellM['app_shell.page.fields'])}
          </span>
        {/snippet}
        {#if searchField}
          <div class="smrt-app-shell__record-field-picker__search">
            <span>{shellT(ShellM['app_shell.record_search.field'])}</span>
            {@render searchField()}
          </div>
        {/if}
        {#if description && hasWorkbookStock(description, data.model)}
          <p class="smrt-app-shell__muted smrt-app-shell__record-stock-note">{shellT(ShellM['app_shell.stock.workbook_note'])}</p>
        {/if}
        <div class="smrt-app-shell__record-field-picker__options">
          {#each fieldOptions as { name, label } (name)}
            <Checkbox
              {label}
              checked={visibleFields.has(name)}
              onchange={(event) => toggleField(name, event.currentTarget.checked)}
            />
          {/each}
        </div>
        <Button
          size="sm"
          variant="ghost"
          onclick={() => saveFields({})}
        >
          {shellT(ShellM['app_shell.record_list.reset_fields'])}
        </Button>
      </Popover>
    </div>
  {/if}
{/snippet}

{#if description && info}
  <div class="smrt-app-shell__page">
    <header class="smrt-app-shell__head smrt-app-shell-model-list__head">
      <div>
        <div class="smrt-app-shell__heading-label"><h1>{picker?.label ?? info.label}</h1><ContextHelpButton /></div>
        {#if picker}
          <p class="smrt-app-shell__sub">{shellT(ShellM['app_shell.experience.choose_parent'], { model: info.label })}</p>
        {:else if !data.searchError}
          <p class="smrt-app-shell__sub">
            {interfaceCount(search?.total ?? data.browse?.total ?? data.rows.length, 'record', shellT, shellI18n.locale)}
          </p>
        {/if}
      </div>
      {#if !picker && !data.parentEntryOnly && can(description, data.model, 'create') && (!ownerSale || (!description.staff && description.mode === 'live'))}
        <Button href={newHref} aria-label={createLabel ? undefined : shellT(ShellM['app_shell.model.create_record'], { model: info.label })}>
          {createLabel ?? shellT(ShellM['app_shell.page.add'])}
        </Button>
      {/if}
    </header>
    {#if filter && info}
      <p class="smrt-app-shell__muted" role="status" data-smrt-part="status">
        {shellT(ShellM['app_shell.model.filtered_records'], {
          model: info.label,
          reference: filterLabel,
        })}
        <a class="smrt-app-shell__link" href={recordSearchHref(pathname, searchParams, { where: null })} data-smrt-part="link">{shellT(ShellM["app_shell.page.show_all"])}</a>
      </p>
    {/if}
    {#if (searchForm && searchOptions.length) || (!picker && fieldOptions.length)}
      <div class="smrt-app-shell__record-toolbar">
        {#if searchForm && searchOptions.length}
          {#key JSON.stringify([data.model, searchForm.field, searchForm.query])}
            <RecordSearchForm
              action={pathname}
              options={searchOptions}
              field={searchForm.field}
              query={searchForm.query}
              sort={searchForm.sort}
              persistent={data.persistent}
              clearHref={recordSearchHref(pathname, searchParams, { q: null, searchField: null, page: null })}
              fieldMenu={!picker && fieldOptions.length > 0}
              tools={fieldPicker}
            />
          {/key}
        {:else}
          {@render fieldPicker()}
        {/if}
      </div>
      {#if searchForm && searchOptions.length && !search && !data.searchError && Math.max(data.browse?.total ?? 0, data.rows.length) >= 500}
        <p class="smrt-app-shell__muted smrt-app-shell__record-search-note">{shellT(ShellM['app_shell.record_search.browse_limit'])}</p>
      {/if}
    {:else}
      <details class="smrt-app-shell__card">
        <summary>{shellT(ShellM["app_shell.page.fields"])}</summary>
        {@render fields()}
      </details>
    {/if}
    {#if data.searchError}
      <Alert variant="error">
        {shellT(data.searchError === 'invalid' ? ShellM['app_shell.record_search.invalid'] : ShellM['app_shell.record_search.failed'])}
      </Alert>
    {:else}
      <RecordList
        model={data.model}
        {description}
        rows={data.rows}
        references={data.references}
        counterpartyLabels={data.counterpartyLabels}
        {search}
        {transaction}
        {browseSort}
        browse={data.browse}
        itemPreviews={data.itemPreviews}
        parentEntryOnly={data.parentEntryOnly}
        hideReference={transaction?.header.reference ? overrides[transaction.header.reference] === false : false}
        returnTo={data.returnTo}
        lockedIds={data.lockedIds}
        visibleFields={picker ? undefined : visibleFields}
        {picker}
        onSearchViewChange={changeSearchView}
      />
    {/if}
  </div>
{/if}


<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell__record-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-sm);
    margin-block: var(--smrt-spacing-sm);
  }

  .smrt-app-shell__record-field-picker {
    flex: 0 0 auto;
    margin-inline-start: auto;
    --smrt-popover-panel-padding: var(--smrt-spacing-sm);
  }

  .smrt-app-shell__record-field-picker :global(button[data-smrt-part='trigger']) {
    min-block-size: max(var(--smrt-control-height), var(--smrt-control-target-min));
  }

  .smrt-app-shell__record-field-picker__label {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-xs);
  }

  .smrt-app-shell__record-field-picker__search {
    display: grid;
    gap: var(--smrt-spacing-xs);
    padding: var(--smrt-spacing-xs);
  }

  .smrt-app-shell__record-field-picker__options {
    display: grid;
    max-block-size: min(50vh, 20rem);
    overflow-y: auto;
    padding: var(--smrt-spacing-xs);
    margin-block-end: var(--smrt-spacing-xs);
  }

  .smrt-app-shell__record-field-picker__options :global([data-smrt-component='Checkbox']) {
    --smrt-control-hit-size: 2rem;
    min-block-size: max(2rem, var(--smrt-control-target-min));
  }

  .smrt-app-shell__record-stock-note {
    max-inline-size: min(16rem, 60vw);
    margin: var(--smrt-spacing-xs);
  }

  .smrt-app-shell__record-search-note {
    margin-block: var(--smrt-spacing-sm) var(--smrt-spacing-md);
  }
}
@layer smrt.theme {
  .smrt-app-shell-model-list__head h1 {
    font-size: var(--smrt-typography-headline-medium-size);
    line-height: var(--smrt-typography-headline-medium-line-height);
    font-weight: var(--smrt-typography-weight-semibold);
  }
}
</style>
