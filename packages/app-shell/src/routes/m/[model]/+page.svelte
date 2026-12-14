<script lang="ts">
import type { DataTableSortRule } from '@happyvertical/smrt-ui/data';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { interfaceCount } from '../../../i18n/count.js';
import { M as ShellM } from '../../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { fieldLabel, recordLabel } = $derived(
  createLocalizedFields(shellT, shellI18n.locale),
);
const { modelHref } = $derived(createLocalizedMenu(shellT, shellI18n.locale));
const { formulaWords } = $derived(
  createLocalizedFormula(shellT, shellI18n.locale),
);

import RecordList from '#lib/components/RecordList.svelte';
import RecordSearchForm from '#lib/components/RecordSearchForm.svelte';
import { can } from '#lib/ui/access.js';
import { createLocalizedFields } from '#lib/ui/fields.js';
import { createLocalizedFormula } from '#lib/ui/formula.js';
import { createLocalizedMenu } from '#lib/ui/menu.js';
import {
  recordSearchHref,
  recordSearchOptions,
} from '#lib/ui/record-search.js';
import { prefilledNewHref } from '#lib/ui/related.js';
import { goto } from '$app/navigation';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const description = $derived(data.description);
const info = $derived(description?.models[data.model]);
const picker = $derived(data.picker);
const filter = $derived(data.filter);
const searchForm = $derived(data.searchForm);
const searchOptions = $derived(info ? recordSearchOptions(info) : []);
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
const searchParams = $derived(
  searchForm?.query
    ? {
        ...data.persistent,
        q: searchForm.query,
        searchField: searchForm.field,
        ...(searchForm.sort ? { sort: searchForm.sort } : {}),
      }
    : (data.persistent ?? {}),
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
const newHref = $derived(
  filter
    ? prefilledNewHref(data.model, filter.field, filter.id)
    : `${modelHref(data.model)}/new`,
);
</script>

<svelte:head><title>{picker?.label ?? info?.label ?? data.model}</title></svelte:head>

{#if description && info}
  <div class="smrt-app-shell__page">
    <header class="smrt-app-shell__head">
      <div>
        <h1>{picker?.label ?? info.label}</h1>
        {#if picker}
          <p class="smrt-app-shell__sub">{shellT(ShellM['app_shell.experience.choose_parent'], { model: info.label })}</p>
        {:else if !data.searchError}
          <p class="smrt-app-shell__sub">
            {interfaceCount(search?.total ?? data.rows.length, 'record', shellT, shellI18n.locale)}
          </p>
        {/if}
      </div>
      {#if !picker && can(description, data.model, 'create') && (!ownerSale || (!description.staff && description.mode === 'live'))}
        <a class="smrt-app-shell__btn smrt-app-shell__btn-primary" href={newHref}>
          {shellT(ShellM['app_shell.model.create_record'], { model: info.label })}
        </a>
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
    {#if !picker}
      <details class="smrt-app-shell__card"><summary>{shellT(ShellM["app_shell.page.fields"])}</summary><dl>
        {#each Object.entries(info.fields) as [name, field] (name)}
          <dt>{fieldLabel(name, field)}{#if field.calculated}{' '}<small class="smrt-app-shell__muted">{shellT(ShellM["app_shell.page.calculated"])}</small>{/if}</dt>
          <dd>{field.calculated ? formulaWords(field.calculated, info.fields) : field.type}</dd>
        {/each}
      </dl></details>
    {/if}
    {#if searchForm && searchOptions.length}
      {#key JSON.stringify([data.model, searchForm.field, searchForm.query])}
        <RecordSearchForm
          action={pathname}
          options={searchOptions}
          field={searchForm.field}
          query={searchForm.query}
          sort={searchForm.sort}
          persistent={data.persistent}
          clearHref={recordSearchHref(pathname, data.persistent, {})}
        />
      {/key}
      {#if !search && !data.searchError}
        <p class="smrt-app-shell__muted">{shellT(ShellM['app_shell.record_search.browse_limit'])}</p>
      {/if}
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
        {search}
        {picker}
        onSearchViewChange={changeSearchView}
      />
    {/if}
  </div>
{/if}
