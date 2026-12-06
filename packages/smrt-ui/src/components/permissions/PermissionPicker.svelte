<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import Checkbox from '../forms/Checkbox.svelte';
import Input from '../forms/Input.svelte';

export interface PermissionPickerItem {
  id?: string;
  slug: string;
  name?: string;
  description?: string;
  category?: string;
}

export interface Props {
  /** Permission catalog the host has authorized this actor to assign. */
  permissions: readonly PermissionPickerItem[];
  /** Permission slugs checked on first render or a server-validation retry. */
  selected?: readonly string[];
  /** Repeated native form field name. */
  name?: string;
  /** Visible label for the catalog. */
  label?: string;
  /** Supporting text below the label. */
  description?: string;
  /** Accessible label and placeholder for the progressive search. */
  searchLabel?: string;
  /** Prevents changes and native form submission while retaining readable state. */
  disabled?: boolean;
}

interface PermissionGroup {
  category: string | null;
  id: string;
  label: string;
  items: readonly PermissionPickerItem[];
}

let {
  permissions,
  selected = [],
  name = 'permission',
  label: providedLabel,
  description,
  searchLabel: providedSearchLabel,
  disabled = false,
}: Props = $props();

const label = $derived(providedLabel ?? t('ui.permission_picker.label'));
const searchLabel = $derived(
  providedSearchLabel ?? t('ui.permission_picker.search_label'),
);

let query = $state('');
let localSelection = $state.raw<{
  source: readonly string[];
  slugs: Set<string>;
} | null>(null);
const instanceId = $props.id();
const labelId = `permission-picker-label-${instanceId}`;
const selectedSlugs = $derived(new Set(selected));
const currentSelectedSlugs = $derived(
  localSelection?.source === selected ? localSelection.slugs : selectedSlugs,
);
const normalizedQuery = $derived(normalize(query));
const groups = $derived(groupPermissions(permissions));
const visibleCount = $derived(
  groups.reduce(
    (count, group) =>
      count +
      group.items.filter((permission) => matches(permission, group.label))
        .length,
    0,
  ),
);

function updateSelection(slug: string, checked: boolean): void {
  const next = new Set(currentSelectedSlugs);
  if (checked) next.add(slug);
  else next.delete(slug);
  localSelection = { source: selected, slugs: next };
}

// Only a search transition should change a group's native disclosure state.
function syncSearchDisclosure(
  element: HTMLDetailsElement,
  matchingQuery: string,
) {
  if (matchingQuery) element.open = true;
  return {
    update(matchingQuery: string) {
      element.open = matchingQuery !== '';
    },
  };
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function words(value: string): string {
  const spaced = value
    .replace(/[._-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2');
  return spaced.charAt(0).toLocaleUpperCase() + spaced.slice(1);
}

function categoryOf(permission: PermissionPickerItem): string | null {
  const category = permission.category?.trim();
  if (category) return category;
  return words(permission.slug.split('.')[0] ?? '') || null;
}

function groupPermissions(
  catalog: readonly PermissionPickerItem[],
): PermissionGroup[] {
  const byCategory = new Map<string | null, PermissionPickerItem[]>();
  for (const permission of catalog) {
    const category = categoryOf(permission);
    const group = byCategory.get(category) ?? [];
    group.push(permission);
    byCategory.set(category, group);
  }
  return [...byCategory.entries()]
    .sort(([left], [right]) => {
      if (left === right) return 0;
      // Keep the stock fallback in place when its localized caption changes.
      if (left === null) return 1;
      if (right === null) return -1;
      return left.localeCompare(right);
    })
    .map(([category, items], index) => ({
      category,
      id: `permission-group-${index}`,
      label: category ?? t('ui.permission_picker.other'),
      items: [...items].sort((left, right) =>
        left.slug.localeCompare(right.slug),
      ),
    }));
}

function displayName(permission: PermissionPickerItem): string {
  return (
    permission.name?.trim() ||
    words(permission.slug) ||
    t('ui.permission_picker.other')
  );
}

function matches(permission: PermissionPickerItem, category: string): boolean {
  if (!normalizedQuery) return true;
  return normalize(
    [
      displayName(permission),
      permission.slug,
      permission.description ?? '',
      category,
    ].join(' '),
  ).includes(normalizedQuery);
}
</script>

<section class="smrt-permission-picker__root" aria-labelledby={labelId} data-smrt-component="PermissionPicker">
  <div class="smrt-permission-picker__heading" data-smrt-part="header">
    <div>
      <h2 id={labelId}>{label}</h2>
      {#if description}<p>{description}</p>{/if}
    </div>
    <label class="smrt-permission-picker__search" data-smrt-part="search">
      <span>{searchLabel}</span>
      <Input
        type="search"
        value={query}
        oninput={(event) => (query = event.currentTarget.value)}
        placeholder={searchLabel}
        autocomplete="off"
      />
    </label>
  </div>

  <fieldset {disabled}>
    <legend class="smrt-permission-picker__visually-hidden" data-smrt-part="description">{label}</legend>
    <div class="smrt-permission-picker__groups" data-smrt-part="list">
      {#each groups as group (group.category)}
        {@const groupVisible = group.items.some((permission) => matches(permission, group.label))}
        {@const selectedCount = group.items.filter((permission) => currentSelectedSlugs.has(permission.slug)).length}
        <details class="smrt-permission-picker__group" data-smrt-part="group" use:syncSearchDisclosure={groupVisible ? normalizedQuery : ''} hidden={!groupVisible}>
          <summary id={group.id}>
            <span>{group.label}</span>
            <span class="smrt-permission-picker__count" data-smrt-part="count">{t('ui.permission_picker.selected', {count: selectedCount})}</span>
          </summary>
          <div class="smrt-permission-picker__choices" data-smrt-part="list">
            {#each group.items as permission (permission.id ?? permission.slug)}
              <div class="smrt-permission-picker__choice" data-smrt-part="option" hidden={!matches(permission, group.label)}>
                <Checkbox
                  {name}
                  value={permission.slug}
                  checked={currentSelectedSlugs.has(permission.slug)}
                  onchange={(event) => updateSelection(permission.slug, event.currentTarget.checked)}
                  label={displayName(permission)}
                  {disabled}
                />
                <code>{permission.slug}</code>
                {#if permission.description}<p>{permission.description}</p>{/if}
              </div>
            {/each}
          </div>
        </details>
      {/each}
    </div>
  </fieldset>

  {#if normalizedQuery && visibleCount === 0}
    <p class="smrt-permission-picker__no-results" data-smrt-part="empty" role="status">{t('ui.permission_picker.no_match', {query: query.trim()})}</p>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-permission-picker__root {
    display: grid;
    gap: var(--smrt-spacing-4);
    min-inline-size: 0;
  }
  .smrt-permission-picker__heading {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    justify-content: space-between;
    gap: var(--smrt-spacing-4);
  }
  h2, p {
    margin: 0;
  }
  .smrt-permission-picker__heading p {
    margin-block-start: var(--smrt-spacing-1);
  }
  .smrt-permission-picker__search {
    display: grid;
    flex: 1 1 16rem;
    max-inline-size: 28rem;
    gap: var(--smrt-spacing-1);
  }
  fieldset {
    min-inline-size: 0;
    margin: 0;
    padding: 0;
  }
  .smrt-permission-picker__groups {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr));
    gap: var(--smrt-spacing-4);
    align-items: start;
  }
  .smrt-permission-picker__group {
    min-inline-size: 0;
  }
  summary {
    display: flex;
    min-block-size: 2.75rem;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-3) var(--smrt-spacing-4);
    cursor: pointer;
  }
  .smrt-permission-picker__count {
    flex: 0 0 auto;
  }
  .smrt-permission-picker__choices {
    display: grid;
    gap: var(--smrt-spacing-4);
    padding: 0 var(--smrt-spacing-4) var(--smrt-spacing-4);
    padding-block-start: var(--smrt-spacing-4);
  }
  .smrt-permission-picker__choice {
    display: grid;
    min-inline-size: 0;
    gap: var(--smrt-spacing-1);
  }
  .smrt-permission-picker__choice :global([data-smrt-component="Checkbox"]) {
    min-inline-size: 0;
  }
  .smrt-permission-picker__choice :global([data-smrt-component="Checkbox"] [data-smrt-part="label"]), code, .smrt-permission-picker__choice p {
    overflow-wrap: anywhere;
  }
  code {
    padding-inline-start: calc(1.125rem + var(--smrt-spacing-2));
  }
  .smrt-permission-picker__choice p {
    padding-inline-start: calc(1.125rem + var(--smrt-spacing-2));
  }
  .smrt-permission-picker__no-results {
    padding: var(--smrt-spacing-4);
  }
  .smrt-permission-picker__visually-hidden {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  [hidden] {
    display: none;
  }
}

@layer smrt.theme {
  h2 {
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-title-large-font);
  }
  .smrt-permission-picker__heading p, .smrt-permission-picker__choice p, code, .smrt-permission-picker__no-results {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-body-small-font);
  }
  .smrt-permission-picker__search {
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-label-medium-font);
  }
  fieldset {
    border: 0;
  }
  .smrt-permission-picker__group {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-surface);
  }
  summary {
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-title-medium-font);
  }
  summary:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-permission-picker__count {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-medium-font);
  }
  .smrt-permission-picker__choices {
    border-block-start: var(--smrt-hairline);
  }
  .smrt-permission-picker__no-results {
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-surface-container-low);
  }
  .smrt-permission-picker__visually-hidden {
    border: 0;
  }
}

</style>
