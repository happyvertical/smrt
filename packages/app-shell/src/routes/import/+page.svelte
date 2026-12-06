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
import ImportReview from '#lib/components/ImportReview.svelte';
import { IMPORT_MAX_BYTES } from '#lib/import-limits.js';
import { ApiError, isLimitRefusal } from '#lib/ui/api.js';
import { createLocalizedChanges } from '#lib/ui/changes.js';
import { DEPENDS } from '#lib/ui/events.js';
import { createLocalizedImport, type ImportState } from '#lib/ui/import.js';
import { goto, invalidate, invalidateAll } from '$app/navigation';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
let current = $state<ImportState | null>(untrack(() => data.current));
const currentNote = $derived(current ? importNote(current) : undefined);
let error = $state('');
let busy = $state(false);
let reading = $state(false);
let dragging = $state(false);
let now = $state(Date.now());
const planningSince = $derived(
  current?.progress?.findLast((entry) => entry.stage === 'planning')?.at,
);
const visibleProgress = $derived(
  current?.progress?.filter((entry) =>
    ['reading', 'planning', 'checking', 'loading', 'proving'].includes(
      entry.stage,
    ),
  ) ?? [],
);
const elapsed = $derived(
  Math.max(0, Math.floor((now - (planningSince ?? now)) / 1000)),
);
const active = $derived(
  current &&
    ['running', 'stopped'].includes(current.state) &&
    !['discarded', 'published', 'cancelled'].includes(current.status),
);
const review = $derived(current?.status === 'review');
// The import's changes wait like any others: Apply is the same digest-pinned
// route as the Changes waiting page, using the one `changes` the layout loads.
const changes = $derived(data.changes ?? null);
const block = $derived(changes ? applyBlock(changes) : 'none');
const waiting = $derived(
  !active && !review && changes && changes.count > 0 ? changes.count : 0,
);
async function apply() {
  if (!changes || block || busy) return;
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
  busy = false;
  toaster.success(shellT(ShellM['app_shell.page.applied_your_app_is_live']), {
    duration: 8000,
    action: {
      label: shellT(ShellM['app_shell.page.see_history']),
      run: () => goto('/history'),
    },
  });
  await goto('/', { invalidateAll: true });
  await invalidateAll();
}
async function refresh() {
  const response = await fetch('/api/shell/import');
  const body = await response.json();
  if (!response.ok)
    throw new Error(
      body.error ??
        shellT(ShellM['app_shell.page.the_import_status_could_not_be_read']),
    );
  current = body.import;
}
onMount(() => {
  const clock = setInterval(() => {
    now = Date.now();
  }, 1000);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const poll = async () => {
    try {
      await refresh();
    } catch {
      if (!stopped)
        error =
          ShellM[
            'app_shell.page.the_import_status_could_not_be_read_check_your_connection_and_refresh'
          ];
    }
    if (!stopped) timer = setTimeout(poll, 1000);
  };
  timer = setTimeout(poll, 1000);
  return () => {
    stopped = true;
    clearTimeout(timer);
    clearInterval(clock);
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
    const response = await fetch('/api/shell/import', {
      method: 'POST',
      headers: {
        'content-type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
      body: file,
    });
    const body = await response.json();
    if (!response.ok)
      throw new Error(
        body.error ??
          shellT(ShellM['app_shell.page.the_import_could_not_start']),
      );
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
    const response = await fetch(`/api/shell/import/${name}`, {
      method: 'POST',
    });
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
<svelte:head><title>{shellT(ShellM["app_shell.page.import_a_workbook"])}</title></svelte:head>
<div class="smrt-app-shell__page" data-smrt-component="AppShellImport">
  <header class="smrt-app-shell__head" data-smrt-part="header"><h1>{shellT(ShellM["app_shell.page.import_a_workbook"])}</h1></header>
  <p>{shellT(ShellM["app_shell.page.load_an_excel_workbook_check_the_proof_then_review_and_apply_it_in_one_step"])}</p>
  <p>{shellT(ShellM["app_shell.page.a_large_workbook_can_take_about_a_minute_to_import_reviewing_and_applying_a"])}</p>
  {#if error}<p class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="alert" data-smrt-part="status">{localizeStoredMessage(error,shellT)}</p>{/if}
  {#if reading}<p role="status">{shellT(ShellM["app_shell.page.reading_the_workbook"])}</p>{/if}
  {#if active || review}
    <p role="status">{current?.state === 'stopped' ? shellT(ShellM["app_shell.page.import_paused"]) : importStages[current?.step ?? ''] ?? shellT(ShellM["app_shell.page.preparing_the_import"])}</p>
    {#if current?.state === 'running' && current.step === 'planning' && planningSince}<p>{shellT(ShellM[elapsed===1?'app_shell.import.elapsed_one':'app_shell.import.elapsed_other'],{count:new Intl.NumberFormat(shellI18n.locale).format(elapsed)})}</p>{/if}
    {#if visibleProgress.length}<ol data-smrt-part="list" aria-label={shellT(ShellM["app_shell.page.import_progress"])}>{#each visibleProgress as entry, index (index)}<li aria-current={index === visibleProgress.length - 1 && entry.stage === current?.step ? 'step' : undefined}>{importStages[entry.stage]}</li>{/each}</ol>{/if}
    {#if current?.state === 'stopped'}<p>{current.reason === 'budget' || current.stopReason?.startsWith('max_') ? shellT(ShellM["app_shell.page.this_import_reached_its_time_or_work_limit_resume_to_give_it_more_time_and_"]) : shellT(ShellM["app_shell.page.your_progress_is_saved_resume_to_continue"])}</p>{/if}
    {#if review}
      <p>{shellT(ShellM["app_shell.page.the_workbook_passed_its_proof_review_it_then_apply_it_in_one_step"])}</p>
      <a class="smrt-app-shell__btn" href="/changes" data-smrt-part="trigger">{shellT(ShellM["app_shell.page.review"])}</a>
      <Button disabled={busy || block !== null} onclick={apply}>{shellT(ShellM["app_shell.page.apply"])} {changes ? plural(changes.count, 'change') : shellT(ShellM["app_shell.page.the_import"])}</Button>
      {#if changes && block}<p role="status" data-smrt-part="description">{block}</p>{/if}
      <button class="smrt-app-shell__btn" disabled={busy} onclick={() => action('discard')}>{shellT(ShellM["app_shell.page.discard_import"])}</button>
    {:else}
      <button class="smrt-app-shell__btn" disabled={busy} onclick={() => action(current?.state === 'stopped' ? 'resume' : 'stop')}>{current?.state === 'stopped' ? shellT(ShellM["app_shell.page.resume_import"]) : shellT(ShellM["app_shell.page.pause_import"])}</button>
      <button class="smrt-app-shell__btn" disabled={busy} onclick={() => action('cancel')}>{shellT(ShellM["app_shell.page.cancel_import"])}</button>
    {/if}
  {:else}
    {#if waiting}
      <p role="status" data-smrt-part="status">{shellT(ShellM[waiting===1?'app_shell.import.waiting_one':'app_shell.import.waiting_other'],{count:new Intl.NumberFormat(shellI18n.locale).format(waiting)})} <a href="/changes">{shellT(ShellM["app_shell.page.review_them"])}</a></p>
    {/if}
    {#if current}
      <p role="status">{importStages[current.status] ?? shellT(ShellM["app_shell.page.the_import_could_not_finish"])}</p>
      {#if currentNote !== undefined}<p role="status">{currentNote}</p>{/if}
      {#if current.status === 'failed' && (current.reason === 'engine' || current.reason === 'plan')}
        {#if currentNote === undefined}<p>{current.reason === 'plan' ? shellT(ShellM["app_shell.page.the_assistant_could_not_work_out_a_plan_for_this_workbook_your_workbook_is_"]) : shellT(ShellM["app_shell.page.could_not_plan_this_import_your_workbook_is_saved_64e250"], { value1: current.engine ?? shellT(ShellM["app_shell.page.your_ai_engine"]) })}</p>{/if}
        {#if current.reason === 'engine'}<a href="/settings/assistant">{shellT(ShellM["app_shell.page.assistant_settings_label"])}</a>{/if}
        <button class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={busy} onclick={() => action('retry')}>{shellT(ShellM["app_shell.page.try_again"])}</button>
        <button class="smrt-app-shell__btn" disabled={busy} onclick={() => action('discard')}>{shellT(ShellM["app_shell.page.discard_import"])}</button>
      {:else if current.status === 'failed' && current.findings?.length}<p>{shellT(ShellM["app_shell.page.correct_the_workbook_using_the_findings_below_then_choose_the_corrected_fil"])}</p>{/if}
    {/if}
    <section class="smrt-app-shell__card" data-smrt-part="panel" aria-label={shellT(ShellM["app_shell.page.workbook_drop_zone"])}
      ondragover={(event) => { event.preventDefault(); dragging = true; }} ondragleave={() => { dragging = false; }}
      ondrop={(event) => { event.preventDefault(); dragging = false; void upload(event.dataTransfer?.files[0]); }}>
      <p>{dragging ? shellT(ShellM["app_shell.page.drop_your_workbook_here"]) : shellT(ShellM["app_shell.page.drop_an_xlsx_workbook_here_or_choose_a_file"])}</p>
      <label>{shellT(ShellM["app_shell.page.choose_a_workbook"])} <input aria-label={shellT(ShellM["app_shell.page.choose_a_workbook"])} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy || waiting > 0} onchange={(event) => { void upload(event.currentTarget.files?.[0]); }} /></label>
      <p>{shellT(ShellM["app_shell.page.up_to_25_mb_change_the_cell_limit_in"])} <a href="/settings/import">{shellT(ShellM["app_shell.page.import_settings"])}</a>.</p>
    </section>
  {/if}
  {#if current}<ImportReview {current} />{/if}
</div>
