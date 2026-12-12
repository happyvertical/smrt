<script lang="ts">
import { Button, Card } from '@happyvertical/smrt-ui';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState } from '@happyvertical/smrt-ui/layout';
import {
  type Feedback,
  feedbackText,
  literalFeedback,
  ownedFeedback,
} from '../../i18n/feedback.js';
import { M as ShellM } from '../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { reportApi, reportHref } = $derived(
  createLocalizedReports(shellT, shellI18n.locale),
);

import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
import { ApiError, api, isPendingApproval } from '#lib/ui/api.js';
import { DEPENDS } from '#lib/ui/events.js';
import { createLocalizedReports } from '#lib/ui/reports.js';
import { invalidate } from '$app/navigation';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
let selected = $state<string | null>(null);
let renaming = $state<string | null>(null);
let to = $state('');
let busy = $state(false);
let problem = $state<Feedback | null>(null);
let waiting = $state(false);
async function change(name: string, action: 'rename' | 'remove') {
  busy = true;
  problem = null;
  waiting = false;
  try {
    const { data: out } = await api(reportApi(name), {
      method: 'POST',
      body: { action, ...(action === 'rename' ? { label: to } : {}) },
      target: data.target,
    });
    waiting = isPendingApproval(out);
    selected = null;
    renaming = null;
    await Promise.all([invalidate(DEPENDS.shell), invalidate(DEPENDS.history)]);
  } catch (e) {
    problem =
      e instanceof ApiError
        ? literalFeedback(e.message)
        : ownedFeedback(ShellM['app_shell.page.could_not_change_this_report']);
  } finally {
    busy = false;
  }
}
</script>
<svelte:head><title>{shellT(ShellM["app_shell.page.reports"])}</title></svelte:head>
<div class="smrt-app-shell__page">
  <header class="smrt-app-shell__head"><h1>{shellT(ShellM["app_shell.page.reports"])}</h1></header>
  <p class="smrt-app-shell__sub">{shellT(ShellM["app_shell.page.ask_the_assistant_to_make_or_change_a_report_run_a_report_here_to_see_the_l"])}</p>
  {#if problem}<Alert variant="error" class="smrt-app-shell__notice">{feedbackText(problem,shellT)}</Alert>{/if}
  {#if waiting}<Alert class="smrt-app-shell__notice">{shellT(ShellM["app_shell.page.waiting_for_your_approval"])} <a href="/approvals">{shellT(ShellM["app_shell.page.review_the_change"])}</a>.</Alert>{/if}
  {#if Object.keys(data.description?.reports ?? {}).length === 0}
    <EmptyState
      description={shellT(ShellM['app_shell.page.no_reports_yet_ask_the_assistant_for_a_total_or_a_breakdown'])}
      icon={null}
      size="sm"
    />
  {/if}
  <ul class="smrt-app-shell__list">
    {#each Object.entries(data.description?.reports ?? {}) as [name, report] (name)}
      <Card as="li" padding="sm">
        <h2 class="smrt-app-shell-reports__name"><a href={reportHref(name)}>{report.label ?? report.spec.title}</a></h2><p class="smrt-app-shell-reports__summary">{report.description ?? report.spec.description ?? ''}</p><p class="smrt-app-shell__muted">{shellT(ShellM["app_shell.page.source"])} {data.description?.models[report.spec.source]?.label ?? shellT(ShellM["app_shell.page.removed_model"])}</p>
        <div class="smrt-app-shell__actions"><Button variant="secondary" href={reportHref(name)}>{shellT(ShellM["app_shell.page.run_report"])}</Button><Button variant="secondary" aria-label={shellT(ShellM["app_shell.page.rename_6cb4f3"], { value1: report.label ?? report.spec.title })} onclick={() => { renaming = name; to = report.label ?? report.spec.title; problem = null; }}>{shellT(ShellM["app_shell.page.rename"])}</Button><Button variant="danger" aria-label={shellT(ShellM["app_shell.page.remove_0ab4d0"], { value1: report.label ?? report.spec.title })} onclick={() => { selected = name; problem = null; }}>{shellT(ShellM["app_shell.page.remove"])}</Button></div>
        {#if renaming === name}<form onsubmit={(e) => { e.preventDefault(); void change(name, 'rename'); }}><label class="smrt-app-shell__label">{shellT(ShellM["app_shell.page.report_label"])}<input class="smrt-app-shell__input" bind:value={to} required /></label><div class="smrt-app-shell__actions"><Button type="submit" variant="secondary" disabled={busy}>{shellT(ShellM["app_shell.page.save_label"])}</Button><Button type="button" variant="secondary" onclick={() => (renaming = null)}>{shellT(ShellM["app_shell.page.cancel"])}</Button></div></form>{/if}
      </Card>
    {/each}
  </ul>
</div>
<ConfirmDialog open={selected !== null} title={shellT(ShellM["app_shell.page.remove_this_report"])} confirmLabel={shellT(ShellM["app_shell.page.remove_report"])} danger {busy} onconfirm={() => selected && change(selected, 'remove')} oncancel={() => (selected = null)}><p>{shellT(ShellM["app_shell.page.remove_the_saved_report_definition_the_source_records_stay_in_your_app"])}</p></ConfirmDialog>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-reports__name {
    margin: 0 0 var(--smrt-spacing-sm, 0.5rem);
  }
  .smrt-app-shell-reports__summary {
    margin: 0 0 var(--smrt-spacing-sm, 0.5rem);
  }
}

@layer smrt.theme {
  .smrt-app-shell-reports__name {
    font-size: 1.0625rem;
  }
  .smrt-app-shell-reports__name a {
    color: var(--smrt-color-on-surface);
    text-decoration: none;
  }
  .smrt-app-shell-reports__name a:hover,
  .smrt-app-shell-reports__name a:focus-visible {
    color: var(--smrt-color-primary);
    text-decoration: underline;
  }
}
</style>
