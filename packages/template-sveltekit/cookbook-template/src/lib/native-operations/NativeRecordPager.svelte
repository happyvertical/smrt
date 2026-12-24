<script lang="ts">
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { SearchInput } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../i18n/cookbook.js';
import { nativePageHref, type NativePageState } from './paging.js';

let { scope = 'records', label, state, part }: {
  scope?: string;
  label: string;
  state: NativePageState;
  /** Draw only the search box or only the page buttons; both by default. */
  part?: 'search' | 'pages';
} = $props();
const { t } = useI18n();
const showSearch = $derived(state.searchable && part !== 'pages');
const showPrevious = $derived(state.page > 1 && part !== 'search');
const showNext = $derived(state.more && state.page < 20_000 && part !== 'search');
</script>

{#if showSearch || showPrevious || showNext}
  <div class="pager">
    {#if showSearch}
      <div class="search">
        <SearchInput
          name={`${scope}.q`}
          value={state.search}
          {label}
          placeholder={label}
          onsearch={(search) => goto(nativePageHref(page.url, scope, 1, search), { reset: false, replaceState: true })}
        />
      </div>
    {/if}
    {#if showPrevious}
      <Button variant="secondary" size="sm" href={nativePageHref(page.url, scope, state.page - 1, state.search)}>{t(M['cookbook.native.previous'])}</Button>
    {/if}
    {#if showNext}
      <Button variant="secondary" size="sm" href={nativePageHref(page.url, scope, state.page + 1, state.search)}>{t(M['cookbook.native.more'])}</Button>
    {/if}
  </div>
{/if}

<style>
.pager { display: flex; align-items: end; gap: var(--smrt-spacing-2); flex-wrap: wrap; }
.search { flex: 1 1 14rem; max-inline-size: 24rem; }
</style>
