<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import TransactionDetail from '#lib/components/TransactionDetail.svelte';
import { M } from '../../../../../i18n/messages.js';
import type { PageProps } from './$types';

let { data, form }: PageProps = $props();
const { t } = useI18n();
const title = $derived(
  t(
    data.document.kind === 'invoice'
      ? M['app_shell.transaction_issue.invoice']
      : M['app_shell.transaction_issue.purchase_order'],
  ),
);
</script>

<svelte:head><title>{title}</title></svelte:head>

<div class="smrt-app-shell__page">
  <a class="smrt-app-shell__link" href={data.backHref}>
    <span aria-hidden="true">←</span> {t(M['app_shell.transaction_issue.back'])}
  </a>
  <header class="smrt-app-shell__head">
    <h1>{title}</h1>
  </header>
  <TransactionDetail transaction={data.document} modelLabel={data.modelLabel} />
  {#if form?.message}
    <p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert">{form.message}</p>
  {/if}
  {#if data.issue}
    <form method="POST" class="smrt-app-shell__card">
      <p>{t(M['app_shell.transaction_issue.explanation'])}</p>
      <input type="hidden" name="attempt" value={data.attempt} />
      <input type="hidden" name="draftRevision" value={data.issue.draftRevision} />
      <input type="hidden" name="settingsRevision" value={data.issue.settingsRevision} />
      {#if data.issue.allowManual}
        <label for="official-number">{t(M['app_shell.transaction_issue.manual_number'])}</label>
        <input id="official-number" name="officialNumber" maxlength="64" />
      {/if}
      <button type="submit" class="smrt-app-shell__btn smrt-app-shell__btn-primary">{title}</button>
    </form>
  {:else}
    <p>{t(M['app_shell.transaction_issue.missing_details'])}</p>
    <a class="smrt-app-shell__link" href="/settings/business">{t(M['app_shell.transaction_issue.settings'])}</a>
  {/if}
</div>
