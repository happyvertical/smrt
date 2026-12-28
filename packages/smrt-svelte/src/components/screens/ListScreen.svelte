<script lang="ts">
/**
 * ListScreen - a searchable, sortable, paged table for any model, derived from
 * its manifest definition and resolved field policy (#3718).
 *
 * Columns are the policy's basic-tier scalar fields in policy order (override
 * with `columns`). Hidden fields, fields outside the policy, and long text /
 * JSON columns never appear by default. The screen is
 * transport-neutral: the caller supplies `rows` and handles `onselect`,
 * `oncreate` and `onretry`.
 */
import { DataTable, type DataTableColumn } from '@happyvertical/smrt-ui/data';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { SearchInput } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState, PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../i18n/strings.screens.js';
import { tryGetCookbookContext } from '../cookbook/context.js';
import {
  deriveScreenFields,
  screenActionName,
  screenPolicyErrorText,
  screenSourceError,
  screenTitles,
} from './fields.js';
import { screenPresentationValue } from './record-presentation.js';
import { useScreenReferenceLabels } from './reference-labels.svelte.js';
import { screenReferenceId } from './references.js';
import { recordCurrencyCode } from './roles.js';
import type {
  ListScreenProps,
  ScreenCollectionDefinition,
  ScreenPolicy,
  ScreenRecord,
} from './types.js';
import { compareScreenValues, formatScreenValue } from './values.js';

let {
  definition: suppliedDefinition,
  references = {},
  policy: suppliedPolicy,
  rows,
  recordPresentations,
  title,
  description,
  columns,
  maxColumns,
  pageSize = 25,
  searchable = true,
  loading = false,
  error = null,
  currency,
  locale: localeProp,
  showHeader = true,
  onselect,
  oncreate,
  onretry,
  extraActions,
}: ListScreenProps = $props();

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
const locale = $derived(localeProp ?? screenI18n.locale);

const titles = $derived(
  screenTitles(definition, { translate: t, hasMessage: screenI18n.hasMessage }),
);
const heading = $derived(title ?? titles.plural);
const actionHeading = $derived(
  title ?? screenActionName(definition, heading, 'plural'),
);
const sourceError = $derived(screenSourceError(definition, policy));
const idField = $derived(definition.idField ?? 'id');

const fields = $derived(
  sourceError
    ? []
    : deriveScreenFields(definition, policy, {
        mode: 'list',
        translate: t,
        hasMessage: screenI18n.hasMessage,
        include: columns,
        maxListColumns: maxColumns,
      }),
);

const referenceNames = useScreenReferenceLabels(() => ({
  definition,
  fields,
  rows,
  references,
}));

type DisplayRow = Record<string, unknown> & { __raw: ScreenRecord };

const formatContext = $derived({
  currency,
  locale,
  yes: t(M['ui.screens.yes']),
  no: t(M['ui.screens.no']),
  translate: t,
  hasMessage: screenI18n.hasMessage,
});

const displayRows = $derived<DisplayRow[]>(
  rows.map((row) => {
    // Rows can be in different currencies; the screen's is only the fallback.
    const rowContext = {
      ...formatContext,
      currency: recordCurrencyCode(definition, row) ?? currency,
    };
    const display: DisplayRow = { __raw: row };
    for (const field of fields) {
      const id = screenReferenceId(row[field.name]);
      display[field.name] =
        field.kind === 'reference' && id
          ? (referenceNames.label(field, id) ??
            t(M['ui.screens.reference_unavailable']))
          : formatScreenValue(
              field,
              screenPresentationValue(
                row,
                definition,
                field.name,
                t,
                recordPresentations &&
                  Object.hasOwn(recordPresentations, String(row[idField]))
                  ? recordPresentations[String(row[idField])]
                  : undefined,
              ),
              rowContext,
            );
    }
    return display;
  }),
);

const tableColumns = $derived<DataTableColumn<DisplayRow>[]>(
  fields.map((field) => ({
    id: field.name,
    label: field.label,
    accessor: field.name,
    sortable: true,
    align:
      field.kind === 'integer' ||
      field.kind === 'decimal' ||
      field.kind === 'money'
        ? ('right' as const)
        : ('left' as const),
    sortFn: (a, b, direction) =>
      compareScreenValues(
        field.kind === 'reference' ? a[field.name] : a.__raw[field.name],
        field.kind === 'reference' ? b[field.name] : b.__raw[field.name],
        direction,
      ),
  })),
);

let query = $state('');
const needle = $derived(query.trim().toLowerCase());
function matches(row: DisplayRow): boolean {
  if (!needle) return true;
  return fields.some((field) =>
    String(row[field.name] ?? '')
      .toLowerCase()
      .includes(needle),
  );
}
</script>

{#if showHeader}
  <PageHeader title={heading} subtitle={description}>
    {#snippet actions()}
      {#if extraActions}{@render extraActions()}{/if}
      {#if oncreate}
        <Button variant="primary" onclick={oncreate}>
          {t(M['ui.screens.create_action'], { name: screenActionName(definition, titles.singular, 'singular') })}
        </Button>
      {/if}
    {/snippet}
  </PageHeader>
{/if}

<section class="smrt-list-screen__root" aria-label={heading} data-smrt-component="ListScreen">
  {#if sourceError}
    <Alert variant="error">{screenPolicyErrorText(definition, policy, t)}</Alert>
  {:else}
    {#if searchable}
      <div class="smrt-list-screen__search" data-smrt-part="field">
        <SearchInput
          value={query}
          onsearch={(next) => {
            query = next;
          }}
          label={t(M['ui.screens.search'], { name: actionHeading })}
          placeholder={t(M['ui.screens.search'], { name: actionHeading })}
        />
      </div>
    {/if}

    <DataTable
      data={displayRows}
      columns={tableColumns}
      rowKey={(row: DisplayRow) => String(row.__raw[idField])}
      sortable
      {pageSize}
      {loading}
      error={error ?? undefined}
      onRetry={onretry}
      filterFn={matches}
      caption={heading}
      phoneLayout="cards"
      hoverable
      onRowClick={onselect ? (row: DisplayRow) => onselect(row.__raw) : undefined}
    >
      {#snippet empty()}
        <EmptyState
          title={needle
            ? t(M['ui.screens.empty_search'])
            : t(M['ui.screens.empty_title'], { name: actionHeading })}
          actionLabel={!needle && oncreate
            ? t(M['ui.screens.create_action'], { name: screenActionName(definition, titles.singular, 'singular') })
            : undefined}
          onaction={!needle ? oncreate : undefined}
        />
      {/snippet}
    </DataTable>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-list-screen__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-md, 1rem);
  }
  .smrt-list-screen__search {
    max-width: 24rem;
  }
}

@layer smrt.theme {
}

</style>
