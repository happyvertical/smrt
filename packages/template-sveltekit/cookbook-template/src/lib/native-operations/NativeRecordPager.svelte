<script lang="ts">
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { RecordPager } from '@happyvertical/smrt-svelte/operations';
import { recordPageHref, type RecordPageState } from '@happyvertical/smrt-svelte/operations/forms';

// The shared pager under this app's router: pages and searches live in the address.
let { scope = 'records', label, state, part }: {
  scope?: string;
  label: string;
  state: RecordPageState;
  /** Draw only the search box or only the page buttons; both by default. */
  part?: 'search' | 'pages';
} = $props();
</script>

<RecordPager
  {scope}
  {label}
  {state}
  {part}
  hrefFor={(to, search) => recordPageHref(page.url, scope, to, search)}
  onsearch={(search) => goto(recordPageHref(page.url, scope, 1, search), { reset: false, replaceState: true })}
/>
