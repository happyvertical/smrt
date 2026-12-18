<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { formatMoney } from '#lib/ui/money.js';
import { interfaceCount } from '../../../../i18n/count.js';
import { M } from '../../../../i18n/messages.js';
import type { PageProps } from './$types';

const i18n = useI18n();
const t = i18n.t;
const refusalMessages = {
  incompatible: M['app_shell.workbook_refresh.incompatible'],
  late_line: M['app_shell.workbook_refresh.late_line'],
  source_unavailable: M['app_shell.workbook_refresh.source_unavailable'],
  changes_waiting: M['app_shell.workbook_refresh.changes_waiting'],
};
let { data }: PageProps = $props();
let source = $state('');
let files: FileList | undefined = $state();
let busy = $state(false);
let message = $state('');
let failure = $state(false);
let review = $state<{
  sales: number;
  items: number;
  revenue: number;
  currency: string;
  scale: number;
}>();
let reviewMessage = $derived(
  review
    ? t(M['app_shell.workbook_refresh.review_summary'], {
        sales: interfaceCount(
          review.sales,
          'new workbook sale',
          t,
          i18n.locale,
        ),
        items: interfaceCount(
          review.items,
          'workbook sale item',
          t,
          i18n.locale,
        ),
        revenue: formatMoney(
          review.revenue,
          review.currency,
          i18n.locale,
          review.scale,
        ),
      })
    : '',
);
function refusal(status: number, reason: unknown) {
  if (typeof reason === 'string' && Object.hasOwn(refusalMessages, reason))
    return refusalMessages[reason as keyof typeof refusalMessages];
  if (status === 413) return M['app_shell.workbook_refresh.upload_too_large'];
  if (status === 415) return M['app_shell.workbook_refresh.upload_invalid'];
  if (status === 400) return M['app_shell.workbook_refresh.source_placeholder'];
  return M['app_shell.workbook_refresh.failed'];
}

async function refresh(event: SubmitEvent) {
  event.preventDefault();
  const file = files?.[0];
  if (!file || !source || busy) return;
  busy = true;
  message = '';
  failure = false;
  review = undefined;
  try {
    const response = await fetch(
      `/api/shell/import/refresh?source=${encodeURIComponent(source)}`,
      {
        method: 'POST',
        headers: {
          'content-type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
        body: file,
      },
    );
    const result = await response.json();
    if (!response.ok) {
      failure = true;
      message = refusal(response.status, result.reason);
    } else if (result.status === 'unchanged') {
      message = M['app_shell.workbook_refresh.unchanged'];
    } else if (result.status === 'review') {
      review = result;
    }
  } catch {
    failure = true;
    message = M['app_shell.workbook_refresh.failed'];
  } finally {
    busy = false;
  }
}
</script>

<svelte:head><title>{t(M['app_shell.workbook_refresh.title'])}</title></svelte:head>
<div class="smrt-app-shell__page" data-smrt-component="AppShellWorkbookRefresh">
  <header class="smrt-app-shell__head" data-smrt-part="header"><h1>{t(M['app_shell.workbook_refresh.title'])}</h1></header>
  {#if data.sources.length}
    <form onsubmit={refresh} class="smrt-app-shell__card" data-smrt-part="panel">
      <label>
        {t(M['app_shell.workbook_refresh.source'])}
        <select required bind:value={source} disabled={busy || !!review}>
          <option value="">{t(M['app_shell.workbook_refresh.source_placeholder'])}</option>
          {#each data.sources as item (item.id)}
            <option value={item.id}>{t(M['app_shell.workbook_refresh.source_label'], { label: item.label, sheet: item.sheet })}</option>
          {/each}
        </select>
      </label>
      <label>
        {t(M['app_shell.workbook_refresh.updated_workbook'])}
        <input type="file" required accept=".xlsx" bind:files disabled={busy || !!review} />
      </label>
      <p>{t(M['app_shell.workbook_refresh.append_help'])}</p>
      <button class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={busy || !!review}>
        {t(busy ? M['app_shell.workbook_refresh.checking'] : M['app_shell.workbook_refresh.check'])}
      </button>
      {#if message}<p role={failure ? 'alert' : 'status'}>{t(message)}</p>{/if}
      {#if review}
        <div role="status">
          <p>{reviewMessage}</p>
          <a href="/changes">{t(M['app_shell.workbook_refresh.review_changes'])}</a>
        </div>
      {/if}
    </form>
  {:else}
    <p>{t(M['app_shell.workbook_refresh.no_sources'])}</p>
  {/if}
</div>
