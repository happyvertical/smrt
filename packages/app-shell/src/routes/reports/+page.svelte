<script lang="ts">
import { ShellSectionIcon } from '@happyvertical/smrt-svelte/workspace';
import { Button, Popover } from '@happyvertical/smrt-ui';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { tick } from 'svelte';
import ContextHelpButton from '#lib/components/ContextHelpButton.svelte';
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
let actionsFor = $state<string | null>(null);
const reportIcons = {
  table: 'fileText',
  stat: 'tag',
  bar: 'chart',
  line: 'trend',
  pie: 'pie',
} as const;
let to = $state('');
let renameInput: HTMLInputElement | undefined = $state();
let busy = $state(false);
let problem = $state<Feedback | null>(null);
let waiting = $state(false);
async function startRename(name: string, title: string) {
  actionsFor = null;
  renaming = name;
  to = title;
  problem = null;
  await tick();
  renameInput?.focus();
}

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
  <header class="smrt-app-shell__head"><div class="smrt-app-shell__heading-label"><h1>{shellT(ShellM["app_shell.page.reports"])}</h1><ContextHelpButton /></div></header>
  {#if problem}<p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert">{feedbackText(problem,shellT)}</p>{/if}
  {#if waiting}<p class="smrt-app-shell__alert" role="status">{shellT(ShellM["app_shell.page.waiting_for_your_approval"])} <a href="/approvals">{shellT(ShellM["app_shell.page.review_the_change"])}</a>.</p>{/if}
  {#if Object.keys(data.description?.reports ?? {}).length === 0}<p class="smrt-app-shell__empty">{shellT(ShellM["app_shell.page.no_reports_yet_ask_the_assistant_for_a_total_or_a_breakdown"])}</p>{/if}
  <ul class="smrt-app-shell__list">
    {#each Object.entries(data.description?.reports ?? {}) as [name, report] (name)}
      {@const title = report.label ?? report.spec.title}
      {@const summary = report.description ?? report.spec.description}
      <li class="smrt-app-shell-reports__item">
        <div class="smrt-app-shell-reports__row">
          <a class="smrt-app-shell-reports__link" href={reportHref(name)}>
            <ShellSectionIcon name={reportIcons[report.spec.chart?.type ?? 'table'] ?? 'fileText'} size={20} />
            <span>
              <strong>{title}</strong>
              {#if summary}<span class="smrt-app-shell-reports__summary">{summary}</span>{/if}
              <span class="smrt-app-shell-reports__summary">{shellT(ShellM['app_shell.page.source'])} {data.description?.models[report.spec.source]?.label ?? shellT(ShellM['app_shell.page.removed_model'])}</span>
            </span>
          </a>
          {#if !data.description?.staff}
            <Popover
              label={shellT(ShellM['app_shell.recordlist.actions_for_90b2bf'], { value1: title })}
              placement="bottom-end"
              variant="icon"
              open={actionsFor === name}
              onopenchange={(open) => (actionsFor = open ? name : null)}
            >
              {#snippet trigger()}<ShellSectionIcon name="more" size={20} />{/snippet}
              <div class="smrt-app-shell-reports__actions">
                <Button variant="ghost" size="sm" aria-label={shellT(ShellM['app_shell.page.rename_6cb4f3'], { value1: title })} onclick={() => void startRename(name, title)}>
                  {shellT(ShellM['app_shell.page.rename'])}
                </Button>
                <Button variant="ghost" size="sm" aria-label={shellT(ShellM['app_shell.page.remove_0ab4d0'], { value1: title })} onclick={() => { actionsFor = null; selected = name; problem = null; }}>
                  {shellT(ShellM['app_shell.page.remove'])}
                </Button>
              </div>
            </Popover>
          {/if}
        </div>
        {#if renaming === name}<form onsubmit={(e) => { e.preventDefault(); void change(name, 'rename'); }}><label class="smrt-app-shell__label">{shellT(ShellM["app_shell.page.report_label"])}<input class="smrt-app-shell__input" bind:this={renameInput} bind:value={to} required /></label><div class="smrt-app-shell__actions"><button class="smrt-app-shell__btn" disabled={busy}>{shellT(ShellM["app_shell.page.save_label"])}</button><button type="button" class="smrt-app-shell__btn" onclick={() => (renaming = null)}>{shellT(ShellM["app_shell.page.cancel"])}</button></div></form>{/if}
      </li>
    {/each}
  </ul>
</div>
<ConfirmDialog open={selected !== null} title={shellT(ShellM["app_shell.page.remove_this_report"])} confirmLabel={shellT(ShellM["app_shell.page.remove_report"])} danger {busy} onconfirm={() => selected && change(selected, 'remove')} oncancel={() => (selected = null)}><p>{shellT(ShellM["app_shell.page.remove_the_saved_report_definition_the_source_records_stay_in_your_app"])}</p></ConfirmDialog>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-reports__row,
  .smrt-app-shell-reports__link {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-sm);
  }

  .smrt-app-shell-reports__row {
    justify-content: space-between;
  }

  .smrt-app-shell-reports__link {
    flex: 1 1 auto;
    min-block-size: max(var(--smrt-touch-target-min), 3.5rem);
    padding-block: var(--smrt-spacing-sm);
  }

  .smrt-app-shell-reports__summary {
    display: block;
  }

  .smrt-app-shell-reports__actions {
    display: grid;
    gap: var(--smrt-spacing-xs);
  }
}

@layer smrt.theme {
  .smrt-app-shell-reports__item {
    border-block-end: var(--smrt-hairline);
  }

  .smrt-app-shell-reports__link {
    color: var(--smrt-color-on-surface);
    text-decoration: none;
  }

  .smrt-app-shell-reports__summary {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }

  .smrt-app-shell-reports__link:hover strong,
  .smrt-app-shell-reports__link:focus-visible strong {
    color: var(--smrt-color-primary);
    text-decoration: underline;
  }
}
</style>
