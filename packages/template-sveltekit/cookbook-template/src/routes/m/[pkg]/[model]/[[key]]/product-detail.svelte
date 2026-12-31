<script lang="ts">
import { StatusBadge } from '@happyvertical/smrt-ui/display';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { M } from '../../../../../lib/i18n/cookbook.js';
import type { ProductDetail } from './product-detail.js';

let {
  detail,
  backHref,
  unitHref,
}: {
  detail: ProductDetail;
  backHref: string;
  /** Where the owner sets units; absent for everyone else. */
  unitHref: string | null;
} = $props();
const { t } = useI18n();
</script>

<main class="product">
  <PageHeader title={detail.name} {backHref} backLabel={t(M['cookbook.product.back'])} />
  {#each detail.items as item (item.id)}
    <Card>
      <div class="details">
        {#if detail.items.length > 1 || item.hidden}
          <div class="heading">
            <h2>{item.name}</h2>
            {#if item.hidden}<StatusBadge status="inactive" label={t(M['cookbook.product.hidden'])} case="as-is" size="sm" />{/if}
          </div>
        {/if}
        {#if item.hidden}<Alert variant="info">{t(M['cookbook.product.hidden_help'])}</Alert>{/if}
        <dl>
          <div><dt>{t(M['cookbook.product.code'])}</dt><dd>{item.code ?? t(M['cookbook.order.unavailable'])}</dd></div>
          <div>
            <dt>{t(M['cookbook.product.unit'])}</dt>
            <dd>
              {item.unit ?? t(M['cookbook.product.unit_none'])}
              {#if unitHref && !item.hidden && !item.unitLocked}<a href={unitHref}>{t(M['cookbook.product.unit_change'])}</a>{/if}
            </dd>
          </div>
        </dl>
        {#if item.unitLocked}<p>{t(M['cookbook.product.unit_locked'])}</p>{/if}
        {#if item.tasks.length}
          <nav class="tasks" aria-label={t(M['cookbook.product.actions'])}>
            {#each item.tasks as task (task.href)}<Button href={task.href} variant="secondary">{task.title}</Button>{/each}
          </nav>
        {:else}<p>{t(M['cookbook.product.owner_only'])}</p>{/if}
      </div>
    </Card>
  {/each}
</main>

<style>
.product { display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); gap: var(--smrt-spacing-4); max-inline-size: 40rem; padding: var(--smrt-spacing-6); }
.details { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--smrt-spacing-4); }
.heading, .tasks { display: flex; flex-wrap: wrap; align-items: center; gap: var(--smrt-spacing-2); }
h2, p, dl, dd { margin: 0; }
h2 { font: var(--smrt-typography-title-medium-font); }
dl { display: grid; gap: var(--smrt-spacing-3); }
dl > div { display: grid; grid-template-columns: minmax(6rem, 10rem) minmax(0, 1fr); gap: var(--smrt-spacing-3); }
dt { color: var(--smrt-color-on-surface-variant); }
dd { overflow-wrap: anywhere; }
dd > a { margin-inline-start: var(--smrt-spacing-2); }
@media (max-width: 40rem) { .product { padding: var(--smrt-spacing-4); } }
</style>
