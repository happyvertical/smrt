<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import MyRequests from '../../../../smrt-product-kit/src/svelte/MyRequests.svelte';
import ReportProblem from '../../../../smrt-product-kit/src/svelte/ReportProblem.svelte';
import ChangesPill from '../../lib/components/ChangesPill.svelte';

let { store }: { store: I18nStore } = $props();
setI18nContext(store);
const api = {
  status: async () => ({ enabled: true }),
  list: async () => ({
    ok: true as const,
    submissions: [],
    nextCursor: null,
    serverTime: '2026-12-02T00:00:00Z',
  }),
  submit: async () => {
    throw Error('unused');
  },
  get: async () => {
    throw Error('unused');
  },
  reply: async () => {
    throw Error('unused');
  },
};
</script>
<div class="localization-proof" lang={store.locale} dir={store.locale === 'ar' ? 'rtl' : 'ltr'}>
 <ChangesPill changes={{count:2,checkState:'ready',blockers:[]} as never} />
 <ReportProblem {api} />
 <MyRequests {api} />
</div>
<style>.localization-proof{box-sizing:border-box;max-inline-size:100%;padding:1rem;font-family:system-ui}.localization-proof :global(button){white-space:normal;max-inline-size:100%}.localization-proof :global(textarea){max-inline-size:100%;box-sizing:border-box}</style>
