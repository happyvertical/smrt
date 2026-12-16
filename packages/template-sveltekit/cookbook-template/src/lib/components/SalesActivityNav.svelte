<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../i18n/cookbook.js';

let { current }: { current: 'live' | 'history' } = $props();
const { t } = useI18n();
</script>

<nav class="sales-nav" aria-label={t(M['cookbook.history.activity'])}>
  <a href="/m/commerce/Order" aria-current={current === 'live' ? 'page' : undefined}>
    {t(M['cookbook.history.live_sales'])}
  </a>
  <a href="/historical-sales" aria-current={current === 'history' ? 'page' : undefined}>
    {t(M['cookbook.history.title'])}
  </a>
</nav>

<style>
  .sales-nav { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-4); }
  a { padding: var(--smrt-spacing-2) 0; }
  a[aria-current='page'] { font-weight: 600; text-underline-offset: .25em; }
  @media print { .sales-nav { display: none; } }
</style>
