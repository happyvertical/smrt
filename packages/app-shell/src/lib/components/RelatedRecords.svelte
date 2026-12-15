<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { recordLabel, singularLabel } = $derived(
  createLocalizedFields(shellT, shellI18n.locale),
);
const { modelHref } = $derived(createLocalizedMenu(shellT, shellI18n.locale));
const { cellText, indexReferences, orderRows } = $derived(
  createLocalizedColumns(shellT, shellI18n.locale),
);

import { can } from '#lib/ui/access.js';
import { createLocalizedColumns } from '#lib/ui/columns.js';
import { createLocalizedFields } from '#lib/ui/fields.js';
import { createLocalizedMenu } from '#lib/ui/menu.js';
import { withRecordReturn } from '#lib/ui/record-return.js';
import {
  arrangeTabs,
  countLabel,
  FILTER_SCAN_LIMIT,
  filteredHref,
  prefilledNewHref,
  type RelatedData,
  relatedColumnsFor,
  relatedDocumentReference,
  reverseRelations,
} from '#lib/ui/related.js';
import type { Description, RecordRow } from '#lib/ui/types.js';
import {
  WORKBOOK_LOOKUP,
  WORKBOOK_ROW,
} from '../../engine/import-bookkeeping.ts';

interface Props {
  /** The model of the record being shown. */
  model: string;
  description: Description;
  record: RecordRow;
  /** Loaded rows and counts, one entry per reverse relation. */
  related: RelatedData[];
  /** Records of the models the related tables' link cells point at. */
  references?: Record<string, RecordRow[]>;
  lockedRelation?: { model: string; field: string };
  excludedRelationKey?: string;
  parentEntryOnlyModels?: string[];
  editableLineRelations?: string[];
  parentHref?: string;
}

let {
  model,
  description,
  record,
  related,
  references = {},
  lockedRelation,
  excludedRelationKey,
  parentEntryOnlyModels = [],
  editableLineRelations = [],
  parentHref,
}: Props = $props();
function isInternalWorkbookSource(model: string) {
  const fields = description.models[model]?.fields;
  return (
    fields?.[WORKBOOK_ROW]?.hidden === true &&
    fields?.[WORKBOOK_LOOKUP]?.hidden === true &&
    description.experience?.navigation.some(
      (entry) =>
        entry.model === model &&
        entry.visible === false &&
        entry.internal === true,
    ) === true
  );
}

const canAdd = (model: string, field: string) =>
  can(description, model, 'create') &&
  (lockedRelation?.model !== model || lockedRelation.field !== field) &&
  (parentEntryOnlyModels.includes(model)
    ? editableLineRelations.includes(`${model}.${field}`)
    : !isInternalWorkbookSource(model));

function addHref(model: string, field: string) {
  const href = prefilledNewHref(model, field, record.id);
  return parentHref && parentEntryOnlyModels.includes(model)
    ? withRecordReturn(href, parentHref)
    : href;
}

const info = $derived(description.models[model]);
const relations = $derived(
  reverseRelations(description.models, model).filter(
    ({ key }) => key !== excludedRelationKey,
  ),
);
const data = $derived(new Map(related.map((r) => [r.key, r])));
const lookup = $derived(indexReferences(references));
const count = (key: string) => data.get(key)?.total ?? 0;
const badge = (key: string) =>
  countLabel(count(key), data.get(key)?.truncated ?? false);
const arranged = $derived(
  arrangeTabs(relations.map((r) => ({ key: r.key, count: count(r.key) }))),
);
const byKey = $derived(new Map(relations.map((r) => [r.key, r])));
const thisLabel = $derived(recordLabel(info, record));

let chosen = $state<string | null>(null);
const active = $derived(
  chosen && byKey.has(chosen) ? chosen : (arranged.tabs[0] ?? null),
);

// Narrow screens stack every relation as a collapsible section instead.
let narrow = $state(false);
$effect(() => {
  if (typeof window === 'undefined' || !window.matchMedia) return;
  const query = window.matchMedia('(max-width: 40rem)');
  const update = () => {
    narrow = query.matches;
  };
  update();
  query.addEventListener('change', update);
  return () => query.removeEventListener('change', update);
});

let moreOpen = $state(false);
function pick(key: string) {
  chosen = key;
  moreOpen = false;
}
function onTabKeys(event: KeyboardEvent) {
  const keys = arranged.tabs;
  const at = active ? keys.indexOf(active) : -1;
  if (at < 0 || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft'))
    return;
  event.preventDefault();
  const next =
    keys[
      (at + (event.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length
    ];
  chosen = next;
  document.getElementById(`related-tab-${next}`)?.focus();
}
</script>

{#snippet panel(key: string)}
  {@const rel = byKey.get(key)}
  {@const relInfo = rel ? description.models[rel.model] : undefined}
  {#if rel && relInfo}
    {@const loaded = data.get(key)}
    {@const rows = orderRows(relInfo, loaded?.records ?? [])}
    {@const columns = relatedColumnsFor(description, model, rel)}
    {@const documentReference = relatedDocumentReference(description, rel)}
    {@const lower = relInfo.label.toLowerCase()}
    {@const one = singularLabel(relInfo.label).toLowerCase()}
    <div class="smrt-related__panel" data-smrt-part="body">
      {#if rows.length === 0}
        <p class="smrt-app-shell__muted" data-smrt-part="empty">{shellT(ShellM["app_shell.related_records.empty_for"], { label: relInfo.label, record: thisLabel })}</p>
      {:else}
        <div class="smrt-app-shell__tablewrap">
          <table class="smrt-app-shell__table" data-smrt-part="table">
            <caption class="smrt-related__sr">{rel.tabLabel} {shellT(ShellM["app_shell.related_records.for"])} {thisLabel}</caption>
            <thead>
              <tr>{#each columns as col (col.name)}<th scope="col">{col.label}</th>{/each}</tr>
            </thead>
            <tbody>
              {#each rows as row (row.id)}
                <tr>
                  {#each columns as col, c (col.name)}
                    {@const value = cellText(col.def, row[col.name], description.models, lookup)}
                    <td>
                      {#if c === 0}
                        <a class="smrt-app-shell__link" href="{modelHref(rel.model)}/{encodeURIComponent(row.id)}" data-smrt-part="link"
                          aria-label={col.name === documentReference && !value ? recordLabel(relInfo, row) : undefined}>
                          {value || (col.name === documentReference ? '—' : recordLabel(relInfo, row))}
                        </a>
                      {:else}
                        {value}
                      {/if}
                    </td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <p class="smrt-app-shell__muted" data-smrt-part="description">
          {shellT(ShellM["app_shell.related_records.showing"])} {rows.length} {shellT(ShellM["app_shell.related_records.of"])} {loaded?.total ?? rows.length}{loaded?.truncated ? '+' : ''}{loaded?.truncated ? shellT(ShellM["app_shell.relatedrecords.only_the_newest_were_searched_98cd21"], { FILTER_SCAN_LIMIT: FILTER_SCAN_LIMIT, lower: lower }) : ''}
        </p>
      {/if}
      <div class="smrt-related__actions">
        {#if canAdd(rel.model, rel.field)}
          <a class="smrt-app-shell__btn smrt-app-shell__btn-small" href={addHref(rel.model, rel.field)} data-smrt-part="trigger">
            {shellT(ShellM["app_shell.related_records.add"])} {one}
          </a>
        {/if}
        {#if rows.length > 0}
          <a class="smrt-app-shell__link" href={filteredHref(rel.model, rel.field, record.id)} data-smrt-part="link">
            {shellT(ShellM["app_shell.related_records.see_all"])} {lower} {shellT(ShellM["app_shell.related_records.for"])} {thisLabel}
          </a>
        {/if}
      </div>
    </div>
  {/if}
{/snippet}

{#if relations.length > 0}
  <section class="smrt-related__root" aria-label={shellT(ShellM["app_shell.related_records.related_records"])} data-smrt-part="related">
    {#if arranged.tabs.length === 0}
      <!-- Nothing links here yet: say so, instead of a lone "More" tab. -->
      <ul class="smrt-related__empty" data-smrt-part="empty">
        {#each relations as rel (rel.key)}
          <li>
            <span class="smrt-app-shell__muted">{shellT(ShellM["app_shell.related_records.empty"], { label: rel.tabLabel })}</span>
            {#if canAdd(rel.model, rel.field)}
              · <a class="smrt-app-shell__link" href={addHref(rel.model, rel.field)} data-smrt-part="trigger">{shellT(ShellM["app_shell.related_records.add"])} {singularLabel(rel.modelLabel).toLowerCase()}</a>
            {/if}
          </li>
        {/each}
      </ul>
    {:else if narrow}
      {#each [...arranged.tabs, ...arranged.more] as key (key)}
        {@const rel = byKey.get(key)}
        {#if rel}
          <details class="smrt-app-shell__card smrt-related__section" open={arranged.tabs.includes(key) && key === arranged.tabs[0]}>
            <summary>{rel.tabLabel} <span class="smrt-app-shell__badge smrt-related__pill">{badge(key)}</span></summary>
            {@render panel(key)}
          </details>
        {/if}
      {/each}
    {:else}
      <div class="smrt-related__bar">
        <div role="tablist" aria-label={shellT(ShellM["app_shell.related_records.related_records"])} tabindex="-1" onkeydown={onTabKeys} class="smrt-related__tabs">
          {#each arranged.tabs as key (key)}
            {@const rel = byKey.get(key)}
            {#if rel}
              <button
                type="button"
                role="tab"
                id="related-tab-{key}"
                aria-selected={active === key}
                aria-controls="related-panel"
                tabindex={active === key ? 0 : -1}
                class="smrt-related__tab"
                onclick={() => pick(key)}
              >
                {rel.tabLabel} <span class="smrt-app-shell__badge smrt-related__pill">{badge(key)}</span>
              </button>
            {/if}
          {/each}
        </div>
        {#if arranged.more.length > 0}
          <div class="smrt-related__more">
            <button type="button" class="smrt-related__tab" aria-expanded={moreOpen} aria-haspopup="true" onclick={() => (moreOpen = !moreOpen)}>
              {shellT(ShellM["app_shell.related_records.more"])}
            </button>
            {#if moreOpen}
              <ul class="smrt-related__menu" data-smrt-part="menu">
                {#each arranged.more as key (key)}
                  {@const rel = byKey.get(key)}
                  {#if rel}
                    <li>
                      <button type="button" class="smrt-related__menuitem" onclick={() => pick(key)}>
                        {rel.tabLabel} <span class="smrt-app-shell__badge smrt-related__pill">{badge(key)}</span>
                      </button>
                    </li>
                  {/if}
                {/each}
              </ul>
            {/if}
          </div>
        {/if}
      </div>
      {#if active}
        <div role="tabpanel" id="related-panel" aria-labelledby="related-tab-{active}">
          {@render panel(active)}
        </div>
      {/if}
    {/if}
  </section>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-related__root {
    margin-top: 1.5rem;
  }
  .smrt-related__bar {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  .smrt-related__tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
  }
  .smrt-related__tab {
    cursor: pointer;
    padding: 0.5rem 0.75rem;
  }
  .smrt-related__pill {
    margin-inline-start: 0.25rem;
    padding: 0 0.5rem;
  }
  .smrt-related__more {
    position: relative;
  }
  .smrt-related__menu {
    position: absolute;
    inset-inline-start: 0;
    z-index: 5;
    min-width: 12rem;
    margin: 0;
    padding: 0.25rem;
    list-style: none;
  }
  .smrt-related__menuitem {
    cursor: pointer;
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    width: 100%;
    padding: 0.375rem 0.5rem;
  }
  .smrt-related__panel {
    padding-top: 0.75rem;
  }
  .smrt-related__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1rem;
    margin-top: 0.75rem;
  }
  .smrt-related__section {
    margin-bottom: 0.5rem;
    padding: 0.5rem 0.75rem;
  }
  .smrt-related__section > summary {
    cursor: pointer;
  }
  .smrt-related__empty {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-related__sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}

@layer smrt.theme {
  .smrt-related__bar {
    border-bottom: 1px solid var(--smrt-color-outline-variant);
  }
  .smrt-related__tab {
    appearance: none;
    background: none;
    border: 0;
    border-bottom: 2px solid transparent;
    color: var(--smrt-color-on-surface-variant, inherit);
    font: inherit;
  }
  .smrt-related__tab[aria-selected='true'] {
    border-bottom-color: var(--smrt-color-primary);
    color: var(--smrt-color-on-surface, inherit);
    font-weight: var(--smrt-typography-weight-semibold);
  }
  .smrt-related__menu {
    border: 1px solid var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-md, 0.5rem);
    background: var(--smrt-surface-raised);
  }
  .smrt-related__menuitem {
    appearance: none;
    background: none;
    border: 0;
    font: inherit;
    text-align: start;
    color: inherit;
  }
}

</style>
