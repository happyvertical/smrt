<!--
  Search box and page buttons for a list of records too long for one page.
  It owns no address: the host says where a page lives (`hrefFor`) and what a
  search does (`onsearch`), so it runs under any router.
-->
<script lang="ts">
import { SearchInput } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../i18n/strings.operations.js';
import type { RecordPageState } from './paging.js';

let {
  scope = 'records',
  label,
  state,
  part,
  hrefFor,
  onsearch,
}: {
  /** The picker's own name: its search field is `<scope>.q`. */
  scope?: string;
  label: string;
  state: RecordPageState;
  /** Draw only the search box or only the page buttons; both by default. */
  part?: 'search' | 'pages';
  /** The address of a page of these records, with the search kept. */
  hrefFor: (page: number, search: string) => string;
  /** A new search: the host goes to its first page. */
  onsearch: (search: string) => void;
} = $props();
const { t } = useI18n();
const showSearch = $derived(state.searchable && part !== 'pages');
const showPrevious = $derived(state.page > 1 && part !== 'search');
const showNext = $derived(
  state.more && state.page < 20_000 && part !== 'search',
);
</script>

{#if showSearch || showPrevious || showNext}
  <div class="smrt-record-pager__root" data-smrt-component="RecordPager">
    {#if showSearch}
      <div class="smrt-record-pager__search">
        <SearchInput
          name={`${scope}.q`}
          value={state.search}
          {label}
          placeholder={label}
          {onsearch}
        />
      </div>
    {/if}
    {#if showPrevious}
      <Button variant="secondary" size="sm" href={hrefFor(state.page - 1, state.search)}>{t(M['ui.operations.previous'])}</Button>
    {/if}
    {#if showNext}
      <Button variant="secondary" size="sm" href={hrefFor(state.page + 1, state.search)}>{t(M['ui.operations.more'])}</Button>
    {/if}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-record-pager__root { display: flex; align-items: end; gap: var(--smrt-spacing-2); flex-wrap: wrap; }
  .smrt-record-pager__search { flex: 1 1 14rem; max-inline-size: 24rem; }
}
</style>
