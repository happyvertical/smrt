<script lang="ts">
import { CurrencyDisplay } from '@happyvertical/smrt-ui/display';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../../../../lib/i18n/cookbook.js';
import {
  listWord,
  readableCode,
} from '../../../../../lib/native-operations/list.js';
import type { OrderDetail, OrderTask } from './order-detail.js';

let {
  detail,
  backHref,
  tasks = [],
  turnOnHref = null,
  recordingOff = false,
}: {
  detail: OrderDetail;
  backHref: string;
  tasks?: readonly OrderTask[];
  turnOnHref?: string | null;
  /** The sale could be worked on, but nothing can be recorded now. */
  recordingOff?: boolean;
} = $props();
const { t } = useI18n();
const statusText = (code: string) => {
  const known = listWord('status', code);
  return known ? t(M[known]) : readableCode(code);
};
</script>

<article class="order-document">
  <nav class="document-actions" aria-label={t(M['cookbook.order.actions'])}>
    <Button href={backHref} variant="ghost">{t(M['cookbook.order.back'])}</Button>
    <Button variant="secondary" onclick={() => window.print()}>{t(M['cookbook.order.print'])}</Button>
  </nav>
  {#if tasks.length}
    <div class="document-tasks">
      {#each tasks as task, index (task.href)}<Button href={task.href} variant={index ? 'secondary' : 'primary'}>{task.title}</Button>{/each}
    </div>
  {:else if recordingOff}
    <div class="document-tasks"><Alert variant="info">
      {t(M['cookbook.order.recording_off'])}
      {#if turnOnHref}<Button href={turnOnHref} variant="secondary" size="sm">{t(M['cookbook.list.turn_on'])}</Button>{/if}
    </Alert></div>
  {/if}
  <h1>{t(M[detail.purchase ? 'cookbook.order.purchase' : 'cookbook.order.sale'])}</h1>
  <p>{t(M['cookbook.order.not_invoice'])}</p>
  <dl>
    <dt>{t(M['cookbook.order.reference'])}</dt><dd>{detail.reference}</dd>
    <dt>{t(M['cookbook.order.status'])}</dt><dd>{detail.status ? statusText(detail.status) : t(M['cookbook.order.unavailable'])}</dd>
    <dt>{t(M[detail.purchase ? 'cookbook.order.vendor' : 'cookbook.order.customer'])}</dt><dd>{detail.party ?? t(M['cookbook.order.unavailable'])}</dd>
  </dl>
  {#if detail.lines.length}
    <div class="line-table"><table>
      <caption>{t(M['cookbook.order.lines'])}</caption>
      <thead><tr><th scope="col">{t(M['cookbook.order.description'])}</th><th scope="col">{t(M['cookbook.order.quantity'])}</th><th scope="col">{t(M['cookbook.order.unit_price'])}</th></tr></thead>
      <tbody>{#each detail.lines as line (line.id)}<tr>
        <td>{line.description ?? t(M['cookbook.order.unavailable'])}</td>
        <td>{line.quantity ?? t(M['cookbook.order.unavailable'])} {line.unit ?? ''}</td>
        <td>{#if line.unitPrice !== null && detail.currency}<CurrencyDisplay amount={line.unitPrice} currency={detail.currency} unit="cents" />{:else}{t(M['cookbook.order.unavailable'])}{/if}</td>
      </tr>{/each}</tbody>
    </table></div>
  {:else}<p>{t(M['cookbook.order.no_lines'])}</p>{/if}
  <p><strong>{t(M['cookbook.order.total'])}:</strong> {#if detail.total !== null && detail.currency}<CurrencyDisplay amount={detail.total} currency={detail.currency} unit="cents" />{:else}{t(M['cookbook.order.unavailable'])}{/if}</p>
</article>

<style>
.order-document { display: grid; gap: var(--smrt-spacing-4); max-inline-size: 60rem; margin: var(--smrt-spacing-6); }
.document-actions { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--smrt-spacing-2); }
.document-tasks { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-2); }
dl { display: grid; grid-template-columns: auto 1fr; gap: var(--smrt-spacing-2) var(--smrt-spacing-4); } dt { color: var(--smrt-color-on-surface-variant); } dd { margin: 0; overflow-wrap: anywhere; }
.line-table { overflow-x: auto; } table { inline-size: 100%; border-collapse: collapse; } caption, th, td { text-align: start; padding: var(--smrt-spacing-2); } th, td { border-block-end: var(--smrt-hairline, 1px solid currentColor); }
@page { margin: 16mm; }
@media print {
  /* Remove shell siblings from print flow, then release every document ancestor
     from screen grids, fixed heights, transforms and scrolling containers. */
  :global(body:has(.order-document) *:not(.order-document):not(.order-document *):not(:has(.order-document))) { display: none !important; }
  :global(html:has(.order-document)) { background: white !important; box-shadow: none !important; }
  :global(body:has(.order-document)),
  :global(body:has(.order-document) *:has(.order-document)) {
    display: block !important; position: static !important;
    inline-size: auto !important; max-inline-size: none !important;
    block-size: auto !important; min-block-size: 0 !important;
    margin: 0 !important; padding: 0 !important;
    overflow: visible !important; transform: none !important;
    contain: none !important;
    background: white !important; box-shadow: none !important;
  }
  .document-actions, .document-tasks { display: none !important; }
  .order-document { display: block; position: static; margin: 0; max-inline-size: none; color: black; background: white; }
  .order-document > :global(*) { margin-block: 0 5mm; }
  .line-table { overflow: visible; }
  table { table-layout: fixed; font-size: 10pt; }
  th, td { overflow-wrap: anywhere; padding: 2mm; vertical-align: top; }
  th:first-child { inline-size: 50%; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
}
</style>
