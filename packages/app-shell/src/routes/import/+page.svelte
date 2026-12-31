<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';
import { localizeStoredMessage } from '../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { applyBlock, changesApi, plural } = $derived(
  createLocalizedChanges(shellT, shellI18n.locale),
);
const { importStages, importNote } = $derived(
  createLocalizedImport(shellT, shellI18n.locale),
);

import { Button, toaster } from '@happyvertical/smrt-ui';
import { onMount, untrack } from 'svelte';
import BusinessSettingsForm from '#lib/components/BusinessSettingsForm.svelte';
import ImportDecisions from '#lib/components/ImportDecisions.svelte';
import ImportProgress from '#lib/components/ImportProgress.svelte';
import ImportReview from '#lib/components/ImportReview.svelte';
import PackageImport from '#lib/components/PackageImport.svelte';
import { IMPORT_MAX_BYTES } from '#lib/import-limits.js';
import { ApiError, isLimitRefusal } from '#lib/ui/api.js';
import { createLocalizedChanges } from '#lib/ui/changes.js';
import { DEPENDS } from '#lib/ui/events.js';
import {
  createLocalizedImport,
  type ImportState,
  submitWorkbookRequest,
} from '#lib/ui/import.js';
import { goto, invalidate, invalidateAll } from '$app/navigation';
import type { BusinessSettingsPatch } from '../../engine/business-settings.js';
import type { WorkbookSaleHistoryDecision } from '../../engine/workbook-import-decisions.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const pageId = $props.id();
let current = $state<ImportState | null | undefined>(
  untrack(() => data.current),
);
const statusReadError =
  ShellM[
    'app_shell.page.the_import_status_could_not_be_read_check_your_connection_and_refresh'
  ];
const currentNote = $derived(current ? importNote(current) : undefined);
let error = $state('');
let pollFailed = $state(false);
let busy = $state(false);
let reading = $state(false);
let dragging = $state(false);
let revisionNote = $state('');
let currencyCode = $state('');
let salePair = $state('');
let saleBalance = $state('');
let saleCurrency = $state('');
let revising = $state(false);
let editingHistory = $state(false);
let pageTitle: HTMLHeadingElement;
let latestStatusRead = 0;
const active = $derived(
  current &&
    ['running', 'stopped'].includes(current.state) &&
    !['clarification', 'discarded', 'published', 'cancelled'].includes(
      current.status,
    ),
);
const review = $derived(current?.status === 'review');
const failed = $derived(current?.status === 'failed');
const planningFailure = $derived(current?.planningFailure);
const canSpecifyCurrency = $derived(
  (failed || current?.status === 'clarification') &&
    current?.revision &&
    planningFailure === 'currency-required' &&
    current.canSpecifyCurrency === true,
);
const canRevise = $derived(
  current?.revision &&
    (current.canRequestRevision || current.design) &&
    (review || failed || canSpecifyCurrency),
);
const canClarify = $derived(
  (failed || canSpecifyCurrency) &&
    canRevise &&
    planningFailure !== 'currency-conflict',
);
const saleHistory = $derived(
  review &&
    current?.revision &&
    current.proposal?.unifiedSales?.grouping !== 'receipts'
    ? current.importDecisions?.saleHistory
    : undefined,
);
const currencyValid = $derived(/^[A-Za-z]{3}$/.test(currencyCode.trim()));
const saleSetups = $derived(
  current?.revision && (review || failed || canSpecifyCurrency)
    ? (current.saleSetups ?? [])
    : [],
);
const selectedSale = $derived(
  saleSetups.length === 1
    ? saleSetups[0]
    : saleSetups.find(({ id }) => id === salePair),
);
const saleSetupValid = $derived(
  selectedSale?.balances.some(({ id }) => id === saleBalance) &&
    /^[A-Za-z]{3}$/.test(saleCurrency.trim()),
);
const failureDescription = $derived.by(() => {
  if (!failed || !current) return undefined;
  switch (planningFailure) {
    case 'invalid-format':
      return shellT(ShellM['app_shell.workbook_design.invalid_format']);
    case 'unsupported-source':
      return shellT(ShellM['app_shell.workbook_design.unsupported_source']);
    case 'unverified-design':
      return shellT(ShellM['app_shell.workbook_design.unverified_design']);
    case 'unverified-tasks':
      return shellT(ShellM['app_shell.workbook_design.unverified_tasks']);
    case 'unverified-binding':
      return shellT(ShellM['app_shell.workbook_design.unverified_binding']);
    case 'currency-required':
      return shellT(ShellM['app_shell.workbook_design.currency_missing']);
    case 'currency-conflict':
      return shellT(ShellM['app_shell.workbook_design.currency_conflict']);
    default:
      if (planningFailure !== undefined) return undefined;
      if (current.reason === 'plan' && current.plannerVersion === 2)
        return shellT(
          ShellM[
            'app_shell.page.the_assistant_could_not_work_out_a_plan_for_this_workbook_your_workbook_is_'
          ],
        );
      return currentNote;
  }
});
const operationChoices = $derived(
  current?.revision && (review || failed || canSpecifyCurrency)
    ? (current.operationChoices?.filter(
        ({ kind }) => kind === 'sale' || kind === 'related',
      ) ?? [])
    : [],
);
// The import's changes wait like any others: Apply is the same digest-pinned
// route as the Changes waiting page, using the one `changes` the layout loads.
const changes = $derived(data.changes ?? null);
const block = $derived(changes ? applyBlock(changes) : 'none');
const setupPending = $derived(Boolean(current?.businessSetup?.missing.length));

async function confirmBusinessSetup(patch: BusinessSettingsPatch) {
  if (!current?.revision || !current.businessSetup || busy) return;
  busy = true;
  error = '';
  try {
    const response = await fetch('/api/shell/import/confirm-business-setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: current.id,
        revision: current.revision,
        expectedRevision: current.businessSetup.settingsRevision,
        patch,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    await Promise.all([refresh(), invalidate(DEPENDS.changes)]);
  } catch (cause) {
    error =
      cause instanceof Error
        ? cause.message
        : ShellM['app_shell.business_settings.workbook_required'];
    await Promise.allSettled([refresh(), invalidate(DEPENDS.changes)]);
  } finally {
    busy = false;
  }
}
const waiting = $derived(
  !active && !review && changes && changes.count > 0 ? changes.count : 0,
);
async function apply() {
  if (
    !changes ||
    block ||
    busy ||
    setupPending ||
    (saleHistory && editingHistory)
  )
    return;
  busy = true;
  error = '';
  try {
    await changesApi.apply(changes.digest, { generation: changes.generation });
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 409) {
      error =
        isLimitRefusal(cause) || cause.message.startsWith("Can't apply yet")
          ? cause.message
          : ShellM[
              'app_shell.page.these_changes_were_different_when_you_last_looked_review_them_again_then_ap'
            ];
      await invalidate(DEPENDS.changes);
    } else
      error =
        cause instanceof ApiError
          ? cause.message
          : ShellM['app_shell.page.the_import_could_not_be_applied_try_again'];
    busy = false;
    return;
  }
  // Keep Apply disabled until the layout has loaded the post-apply state.
  try {
    await goto('/', { invalidateAll: true }).catch(() => invalidateAll());
  } finally {
    busy = false;
  }
  toaster.success(shellT(ShellM['app_shell.page.applied_your_app_is_live']), {
    duration: 8000,
    action: {
      label: shellT(ShellM['app_shell.page.see_history']),
      run: () => goto('/history'),
    },
  });
}
async function refresh() {
  const read = ++latestStatusRead;
  const response = await fetch('/api/shell/import');
  const body = await response.json();
  if (read !== latestStatusRead) return;
  if (!response.ok || body?.import === undefined)
    throw new Error(
      body?.error ??
        shellT(ShellM['app_shell.page.the_import_status_could_not_be_read']),
    );
  current = body.import;
  pollFailed = false;
}
async function revise(event: SubmitEvent) {
  event.preventDefault();
  const note = revisionNote.trim();
  if (!(review ? canRevise : canClarify) || !note || note.length > 2000) return;
  await requestRevision({ note });
}
async function specifyCurrency(event: SubmitEvent) {
  event.preventDefault();
  if (!canSpecifyCurrency || !currencyValid) return;
  await requestRevision({ currency: currencyCode.trim().toUpperCase() });
}
function clearSaleSelection() {
  saleBalance = '';
  saleCurrency = '';
}
async function setUpSale(event: SubmitEvent) {
  event.preventDefault();
  if (!saleSetupValid || !selectedSale) return;
  await requestRevision({
    saleSetup: {
      id: selectedSale.id,
      onHand: saleBalance,
      currency: saleCurrency.trim().toUpperCase(),
    },
  });
}
async function requestRevision(
  change:
    | { note: string }
    | { choice: string }
    | { currency: string }
    | { saleHistory: WorkbookSaleHistoryDecision }
    | { saleSetup: { id: string; onHand: string; currency: string } },
) {
  if (
    !current?.revision ||
    busy ||
    ('saleHistory' in change && !saleHistory) ||
    ('choice' in change &&
      (change.choice === 'keep-history-rows'
        ? !current.canKeepHistoryRows
        : !operationChoices.some(({ id }) => id === change.choice)))
  )
    return;
  if (!('note' in change)) pageTitle.focus();
  busy = true;
  revising = true;
  error = '';
  ++latestStatusRead;
  try {
    const response = await submitWorkbookRequest('/api/shell/import/revise', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: current.id,
        revision: current.revision,
        ...change,
      }),
    });
    if (!response) return;
    if (!response.ok) {
      const refusal = await response.json().catch(() => null);
      if (response.status === 409) current = undefined;
      error =
        response.status === 409 && refusal?.reason === 'changed'
          ? ShellM['app_shell.workbook_design.revision_changed']
          : ShellM['app_shell.workbook_design.revision_failed'];
    } else {
      current = undefined;
      if ('note' in change) revisionNote = '';
      if ('currency' in change) currencyCode = '';
      if ('saleSetup' in change) {
        salePair = '';
        clearSaleSelection();
      }
    }
    await Promise.all([refresh(), invalidate(DEPENDS.changes)]);
  } catch {
    error ||= ShellM['app_shell.workbook_design.revision_failed'];
  } finally {
    revising = false;
    busy = false;
  }
}
onMount(() => {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const poll = async () => {
    try {
      await refresh();
    } catch {
      if (!stopped) pollFailed = true;
    }
    if (!stopped) timer = setTimeout(poll, 1000);
  };
  timer = setTimeout(poll, 1000);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
});
async function upload(file: File | undefined) {
  if (!file || busy) return;
  error = '';
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    error = ShellM['app_shell.page.choose_an_excel_workbook_saved_as_xlsx'];
    return;
  }
  if (file.size > IMPORT_MAX_BYTES) {
    error =
      ShellM[
        'app_shell.page.this_workbook_is_larger_than_25_mb_save_a_smaller_workbook_and_try_again'
      ];
    return;
  }
  busy = true;
  reading = true;
  try {
    const response = await submitWorkbookRequest('/api/shell/import', {
      method: 'POST',
      headers: {
        'content-type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'x-file-name': encodeURIComponent(file.name),
      },
      body: file,
    });
    if (!response) return;
    const body = await response.json();
    if (!response.ok)
      throw new Error(
        body.error ??
          shellT(ShellM['app_shell.page.the_import_could_not_start']),
      );
    revisionNote = '';
    currencyCode = '';
    salePair = '';
    clearSaleSelection();
    await refresh();
  } catch (cause) {
    error =
      cause instanceof Error
        ? cause.message
        : ShellM['app_shell.page.the_import_could_not_start_please_try_again'];
  } finally {
    busy = false;
    reading = false;
  }
}
async function action(name: string) {
  busy = true;
  error = '';
  try {
    const response = await submitWorkbookRequest(`/api/shell/import/${name}`, {
      method: 'POST',
    });
    if (!response) return;
    const body = await response.json();
    if (!response.ok)
      throw new Error(
        body.error ??
          shellT(ShellM['app_shell.page.the_import_could_not_be_changed']),
      );
    await refresh();
  } catch (cause) {
    error =
      cause instanceof Error
        ? cause.message
        : ShellM['app_shell.page.the_import_could_not_be_changed'];
  } finally {
    busy = false;
  }
}
</script>
{#snippet keepHistoryRows()}
  {#if current?.canKeepHistoryRows && current.revision && !saleHistory}
    <button type="button" class="smrt-app-shell__btn" disabled={busy} onclick={() => requestRevision({ choice: 'keep-history-rows' })}>{shellT(ShellM['app_shell.workbook_design.keep_history_rows'])}</button>
  {/if}
{/snippet}
{#snippet revisionForm(clarification: boolean)}
  <form class="smrt-app-shell__card smrt-app-shell__workbook-form" onsubmit={revise}>
    <label class="smrt-app-shell__field" for="workbook-revision">{shellT(ShellM[clarification ? 'app_shell.workbook_design.clarification_label' : 'app_shell.workbook_design.revision_label'])}</label>
    <p id="workbook-revision-help">{shellT(ShellM[clarification ? 'app_shell.workbook_design.clarification_help' : 'app_shell.workbook_design.revision_help'])}</p>
    <textarea id="workbook-revision" aria-describedby="workbook-revision-help" bind:value={revisionNote} maxlength="2000" required disabled={busy} rows="3"></textarea>
    <Button type="submit" disabled={busy || !revisionNote.trim()}>{shellT(ShellM[clarification ? 'app_shell.workbook_design.clarification_submit' : 'app_shell.workbook_design.revision_submit'])}</Button>
  </form>
{/snippet}
{#snippet saleSetupForm()}
  <form class="smrt-app-shell__card smrt-app-shell__workbook-form" aria-labelledby="workbook-sales-setup" onsubmit={setUpSale}>
    <h2 id="workbook-sales-setup">{shellT(ShellM['app_shell.workbook_design.sale_setup_title'])}</h2>
    <p>{shellT(ShellM['app_shell.workbook_design.sale_setup_help'])}</p>
    {#if saleSetups.length > 1}
      <label for="workbook-sale-pair">{shellT(ShellM['app_shell.workbook_design.sale_setup_pair'])}</label>
      <select id="workbook-sale-pair" bind:value={salePair} onchange={clearSaleSelection} required disabled={busy}>
        <option value="" disabled>{shellT(ShellM['app_shell.workbook_design.sale_setup_pick_pair'])}</option>
        {#each saleSetups as option (option.id)}
          <option value={option.id}>{shellT(ShellM['app_shell.workbook_design.sale_setup_pair_name'], { source: option.sourceLabel, target: option.targetLabel })}</option>
        {/each}
      </select>
    {:else if selectedSale}
      <p>{shellT(ShellM['app_shell.workbook_design.sale_setup_pair_name'], { source: selectedSale.sourceLabel, target: selectedSale.targetLabel })}</p>
    {/if}
    <label for="workbook-sale-balance">{shellT(ShellM['app_shell.workbook_design.sale_setup_balance'])}</label>
    <select id="workbook-sale-balance" bind:value={saleBalance} required disabled={busy || !selectedSale}>
      <option value="" disabled>{shellT(ShellM['app_shell.workbook_design.sale_setup_pick_balance'])}</option>
      {#each selectedSale?.balances ?? [] as balance (balance.id)}
        <option value={balance.id}>{balance.label}</option>
      {/each}
    </select>
    <label for="workbook-sale-currency">{shellT(ShellM['app_shell.workbook_design.currency_label'])}</label>
    <p id="workbook-sale-currency-help">{shellT(ShellM['app_shell.workbook_design.currency_help'])}</p>
    <input id="workbook-sale-currency" aria-describedby="workbook-sale-currency-help" bind:value={saleCurrency} maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck={false} required disabled={busy || !selectedSale} />
    <Button type="submit" disabled={busy || !saleSetupValid}>{shellT(ShellM['app_shell.workbook_design.sale_setup_submit'])}</Button>
  </form>
{/snippet}
<svelte:head><title>{shellT(ShellM["app_shell.page.import_a_workbook"])}</title></svelte:head>
<div class="smrt-app-shell__page" data-smrt-component="AppShellImport">
  <header class="smrt-app-shell__head" data-smrt-part="header"><h1 bind:this={pageTitle} tabindex="-1">{shellT(ShellM["app_shell.page.import_a_workbook"])}</h1></header>
  {#if error}<p class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="alert" data-smrt-part="status">{localizeStoredMessage(error,shellT)}</p>{/if}
  {#if revising}<p role="status">{shellT(ShellM['app_shell.workbook_design.revising'])}</p>
  {:else if pollFailed || current === undefined}<p class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="alert" data-smrt-part="status">{localizeStoredMessage(statusReadError,shellT)}</p>{/if}
  {#if reading}<p role="status">{shellT(ShellM["app_shell.page.reading_the_workbook"])}</p>{/if}
  {#if current === undefined}
    {#if !revising}<a class="smrt-app-shell__btn" href="/import" data-sveltekit-reload>{shellT(ShellM["app_shell.page.try_again"])}</a>{/if}
  {:else if current && (active || review)}
    <ImportProgress {current}>
      {#snippet actions()}
        {#if review}
          {#if !revising}<a class="smrt-app-shell__btn smrt-app-shell__btn-primary" href="/changes" data-smrt-part="trigger">{shellT(ShellM["app_shell.page.review"])}</a>{/if}
          <Button disabled={busy || setupPending || block !== null || Boolean(saleHistory && editingHistory)} onclick={apply}>{shellT(ShellM["app_shell.page.apply"])} {changes ? plural(changes.count, 'change') : shellT(ShellM["app_shell.page.the_import"])}</Button>
          {@render keepHistoryRows()}
          <button class="smrt-app-shell__btn" disabled={busy} onclick={() => action('discard')}>{shellT(ShellM["app_shell.page.discard_import"])}</button>
        {:else}
          <button class="smrt-app-shell__btn" disabled={busy} onclick={() => action(current?.state === 'stopped' ? 'resume' : 'stop')}>{current?.state === 'stopped' ? shellT(ShellM["app_shell.page.resume_import"]) : shellT(ShellM["app_shell.page.pause_import"])}</button>
          <button class="smrt-app-shell__btn" disabled={busy} onclick={() => action('cancel')}>{shellT(ShellM["app_shell.page.cancel_import"])}</button>
        {/if}
      {/snippet}
    </ImportProgress>
    {#if current?.state === 'stopped'}<p>{current.reason === 'budget' || current.stopReason?.startsWith('max_') ? shellT(ShellM["app_shell.page.this_import_reached_its_time_or_work_limit_resume_to_give_it_more_time_and_"]) : shellT(ShellM["app_shell.page.your_progress_is_saved_resume_to_continue"])}</p>{/if}
    {#if review && changes && block}<p role="status" data-smrt-part="description">{block}</p>{/if}
  {:else}
    {#if waiting}
      <p role="status" data-smrt-part="status">{shellT(ShellM[waiting===1?'app_shell.import.waiting_one':'app_shell.import.waiting_other'],{count:new Intl.NumberFormat(shellI18n.locale).format(waiting)})} <a href="/changes">{shellT(ShellM["app_shell.page.review_them"])}</a></p>
    {/if}
    {#if current}
      {#if failed || canSpecifyCurrency}
        {#if !canSpecifyCurrency}<ImportProgress {current} {failureDescription} />{/if}
        {#key current.revision ?? current.id}
          {#if canSpecifyCurrency}
            <form class="smrt-app-shell__card smrt-app-shell__workbook-form" aria-labelledby="{pageId}-currency-question" onsubmit={specifyCurrency}>
              <h2 id="{pageId}-currency-question">{shellT(ShellM['app_shell.workbook_design.currency_question'])}</h2>
              <p id="workbook-currency-help">{shellT(ShellM['app_shell.workbook_design.currency_required'])}</p>
              <label for="workbook-currency">{shellT(ShellM['app_shell.workbook_design.currency_label'])}</label>
              <input id="workbook-currency" aria-describedby="workbook-currency-help" bind:value={currencyCode} maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck={false} required disabled={busy} />
              <Button type="submit" disabled={busy || !currencyValid}>{shellT(ShellM['app_shell.workbook_design.currency_submit'])}</Button>
            </form>
          {/if}
          {#if saleSetups.length}{@render saleSetupForm()}{/if}
          {#if canClarify}{@render revisionForm(true)}{/if}
        {/key}
        {#if canSpecifyCurrency || current.reason === 'engine' || current.reason === 'plan'}
          <div class="smrt-app-shell__actions">
            {#if current.noteReason === 'engine_auth' || current.noteReason === 'engine_setup' || current.noteReason === 'restart_failed'}<a class="smrt-app-shell__btn" href="/settings/assistant">{shellT(ShellM["app_shell.page.assistant_settings_label"])}</a>{/if}
            {#if !canSpecifyCurrency && planningFailure !== 'currency-conflict'}
              <button type="button" class="smrt-app-shell__btn" disabled={busy} onclick={() => action('retry')}>{shellT(ShellM["app_shell.page.try_again"])}</button>
              {@render keepHistoryRows()}
            {/if}
            <button type="button" class="smrt-app-shell__btn" disabled={busy} onclick={() => action('discard')}>{shellT(ShellM["app_shell.page.discard_import"])}</button>
          </div>
        {:else if current.findings?.length}<p>{shellT(ShellM["app_shell.page.correct_the_workbook_using_the_findings_below_then_choose_the_corrected_fil"])}</p>{/if}
      {:else}
        <p role="status">{importStages[current.status] ?? shellT(ShellM["app_shell.page.the_import_could_not_finish"])}</p>
        {#if currentNote !== undefined}<p role="status">{currentNote}</p>{/if}
      {/if}
    {/if}
    {#if data.packages && !waiting}<PackageImport />{/if}
    <section class="smrt-app-shell__card" data-smrt-part="panel" aria-label={shellT(ShellM["app_shell.page.workbook_drop_zone"])}
      ondragover={(event) => { event.preventDefault(); dragging = true; }} ondragleave={() => { dragging = false; }}
      ondrop={(event) => { event.preventDefault(); dragging = false; void upload(event.dataTransfer?.files[0]); }}>
      <p>{dragging ? shellT(ShellM["app_shell.page.drop_your_workbook_here"]) : shellT(ShellM["app_shell.page.drop_an_xlsx_workbook_here_or_choose_a_file"])}</p>
      <label>{shellT(ShellM["app_shell.page.choose_a_workbook"])} <input aria-label={shellT(ShellM["app_shell.page.choose_a_workbook"])} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy || waiting > 0} onchange={(event) => { void upload(event.currentTarget.files?.[0]); }} /></label>
      <p>{shellT(ShellM["app_shell.page.up_to_25_mb_change_the_cell_limit_in"])} <a href="/settings/import">{shellT(ShellM["app_shell.page.import_settings"])}</a>.</p>
    </section>
  {/if}
  {#if current}
    {#key current.revision ?? current.id}
      <ImportReview {current}>
        {#if saleHistory}
          <ImportDecisions options={saleHistory} applied={current.saleHistoryDecision} {busy}
            bind:dirty={editingHistory} onsubmit={(decision) => requestRevision({ saleHistory: decision })} />
        {/if}
        {#if review && saleSetups.length}{@render saleSetupForm()}{/if}
        {#if operationChoices.length}
          <section class="smrt-app-shell__card" aria-labelledby="{pageId}-operations" data-smrt-part="panel">
            <h2 id="{pageId}-operations">{shellT(ShellM['app_shell.workbook_design.operation_choices'])}</h2>
            <p>{shellT(ShellM['app_shell.workbook_design.operation_help'])}</p>
            <ul>
              {#each operationChoices as option, index (option.id)}
                {@const labels = { source: option.sourceLabel, target: option.targetLabel }}
                {@const sale = option.kind === 'sale'}
                {@const descriptionId = `${pageId}-operation-${index}`}
                <li>
                  <button type="button" class="smrt-app-shell__btn" aria-describedby={sale ? descriptionId : undefined} disabled={busy} onclick={() => requestRevision({ choice: option.id })}>
                    {sale ? shellT(ShellM['app_shell.workbook_design.operation_sale']) : shellT(ShellM['app_shell.workbook_design.operation_related'], labels)}
                  </button>
                  {#if sale}<p id={descriptionId}>{shellT(ShellM['app_shell.workbook_design.operation_sale_sources'], labels)}</p>{/if}
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if review && current.businessSetup}
          <section class="smrt-app-shell__card" aria-labelledby="{pageId}-business-setup">
            <h2 id="{pageId}-business-setup">{shellT(ShellM['app_shell.business_settings.workbook_title'])}</h2>
            {#if setupPending}
              <p>{shellT(ShellM['app_shell.business_settings.workbook_description'])}</p>
              <BusinessSettingsForm values={current.businessSetup.confirmed}
                required={current.businessSetup.required}
                suggestions={current.businessSetup.suggestions}
                busy={busy || editingHistory}
                onsubmit={confirmBusinessSetup} />
            {:else}
              <dl>
                {#each current.businessSetup.required as key (key)}
                  <dt>{shellT(ShellM[`app_shell.business_settings.${key}`])}</dt>
                  <dd>{current.businessSetup.confirmed[key]}</dd>
                {/each}
              </dl>
            {/if}
          </section>
        {/if}
        {#if review && canRevise}{@render revisionForm(false)}{/if}
      </ImportReview>
    {/key}
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-app-shell__workbook-form {
    display: grid;
    justify-items: start;
    gap: var(--smrt-spacing-2, 0.5rem);
    max-inline-size: 36rem;
    margin-block: var(--smrt-spacing-4, 1rem);
  }
  .smrt-app-shell__workbook-form h2,
  .smrt-app-shell__workbook-form p {
    margin: 0;
  }
  .smrt-app-shell__workbook-form textarea {
    inline-size: 100%;
  }
  .smrt-app-shell__workbook-form input {
    inline-size: 8rem;
    max-inline-size: 100%;
  }
  .smrt-app-shell__workbook-form select {
    max-inline-size: 100%;
  }
}
@layer smrt.theme {
  .smrt-app-shell__workbook-form label {
    font-weight: var(--smrt-typography-weight-bold, 700);
  }
}
</style>
