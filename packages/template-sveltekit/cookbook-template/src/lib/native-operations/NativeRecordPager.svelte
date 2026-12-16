<script lang="ts">
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Form, Input } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../i18n/cookbook.js';
import { nativePageHref, type NativePageState } from './paging.js';

let { scope = 'records', label, state }: { scope?: string; label: string; state: NativePageState } = $props();
const { t } = useI18n();
</script>

<div class="pager">
  {#if state.searchable}
    <Form method="GET" stagedReview={false} onsubmit={(event) => {
      const search = String(new FormData(event.currentTarget).get('query') ?? '');
      void goto(nativePageHref(page.url, scope, 1, search), { keepFocus: true, noScroll: true });
    }}>
      <Input name="query" aria-label={label} value={state.search} maxlength={100} />
      <Button type="submit">{t(M['cookbook.native.search'])}</Button>
    </Form>
  {/if}
  {#if state.page > 1}
    <Button href={nativePageHref(page.url, scope, state.page - 1, state.search)}>{t(M['cookbook.native.previous'])}</Button>
  {/if}
  {#if state.more && state.page < 20_000}
    <Button href={nativePageHref(page.url, scope, state.page + 1, state.search)}>{t(M['cookbook.native.more'])}</Button>
  {/if}
</div>

<style>
.pager { display: flex; gap: var(--smrt-spacing-2); flex-wrap: wrap; }
</style>
