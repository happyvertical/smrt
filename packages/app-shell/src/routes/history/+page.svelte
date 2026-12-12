<script lang="ts">
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState } from '@happyvertical/smrt-ui/layout';
import { Badge } from '@happyvertical/smrt-ui/ui';
import { M as ShellM } from '../../i18n/messages.js';
import { localizeStoredMessage } from '../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const {
  CHANGES_WAITING_NAME,
  batchUndoConfirmation,
  changesApi,
  plural,
  undoBlockedNote,
} = $derived(createLocalizedChanges(shellT, shellI18n.locale));
const { groupHistory, historyEntries } = $derived(
  createLocalizedPublish(shellT, shellI18n.locale),
);
const { authorName, fullTime, timeAgo } = $derived(
  createLocalizedFormat(shellT, shellI18n.locale),
);

import { Button, Card } from '@happyvertical/smrt-ui';
import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
import {
  ApiError,
  isPendingApproval,
  undoLast,
  undoPublish,
} from '#lib/ui/api.js';
import { createLocalizedChanges } from '#lib/ui/changes.js';
import { DEPENDS } from '#lib/ui/events.js';
import { createLocalizedFormat } from '#lib/ui/format.js';
import {
  createLocalizedPublish,
  type HistoryEntry,
  type HistoryGroup,
} from '#lib/ui/publish.js';
import { invalidate } from '$app/navigation';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const entries = $derived(historyEntries(groupHistory(data.versions)));
let selected = $state<HistoryGroup | null>(null);
const current = $derived(data.versions.find((v) => v.current));
const canUndo = $derived(!!current && current.parent !== null);
const waiting = $derived(data.changes?.count ?? 0);
const applied = $derived(data.changes?.lastApplied ?? null);
/** The entry of the newest applied set of changes, the only one with its own Undo. */
const isApplied = (entry: HistoryEntry) =>
  !!applied &&
  !applied.undone &&
  entry.current &&
  entry.group.versions.length > 0 &&
  entry.group.versions.every((v) => applied.versions.includes(v.version));
const titleOf = (entry: HistoryEntry) =>
  entry.group.name === CHANGES_WAITING_NAME
    ? entry.changes.length
      ? shellT(ShellM['app_shell.page.applied_2c6dab'], {
          value1: plural(entry.changes.length, 'change'),
        })
      : shellT(ShellM['app_shell.page.applied_changes'])
    : entry.title;
let batchUndo = $state(false);
let confirming = $state(false);
let busy = $state(false);
let error = $state('');
let status = $state('');
/** Set when the undo is waiting for the owner's approval instead of applied. */
let awaitingApproval = $state(false);

async function undo() {
  busy = true;
  error = '';
  try {
    const target = data.description?.mode ?? 'live';
    if (batchUndo && applied) {
      await changesApi.undo(applied.batchId, applied.undoDigest);
      confirming = false;
      awaitingApproval = false;
      status =
        ShellM[
          'app_shell.page.undone_records_you_added_since_are_kept_and_anything_the_changes_set_aside_'
        ];
      await Promise.all([
        invalidate(DEPENDS.history),
        invalidate(DEPENDS.changes),
        invalidate(DEPENDS.shell),
        invalidate(DEPENDS.records),
      ]);
      return;
    }
    const { data: out } =
      selected?.before !== null && selected?.before !== undefined
        ? await undoPublish(selected.before, target)
        : await undoLast(target);
    confirming = false;
    if (isPendingApproval(out)) {
      // Going back would overwrite newer values: nothing has changed yet.
      awaitingApproval = true;
      status =
        ShellM[
          'app_shell.page.waiting_for_your_approval_before_this_is_undone'
        ];
      return;
    }
    awaitingApproval = false;
    status = shellT(ShellM['app_shell.page.undone_08e472'], {
      value1:
        out.humanSummary ??
        shellT(ShellM['app_shell.page.the_selected_change']),
    });
    await Promise.all([
      invalidate(DEPENDS.history),
      invalidate(DEPENDS.shell),
      invalidate(DEPENDS.records),
    ]);
  } catch (e) {
    error =
      e instanceof ApiError
        ? e.message
        : ShellM['app_shell.page.could_not_undo'];
  } finally {
    busy = false;
  }
}
</script>

<svelte:head><title>{shellT(ShellM["app_shell.page.history"])}</title></svelte:head>

<div class="smrt-app-shell__page" data-smrt-component="AppShellHistory">
  <header class="smrt-app-shell__head" data-smrt-part="header">
    <div>
      <h1>{shellT(ShellM["app_shell.page.history"])}</h1>
      <p class="smrt-app-shell__sub" data-smrt-part="description">{shellT(ShellM["app_shell.page.every_change_to_your_app_newest_first"])}</p>
    </div>
  </header>

  <p class="smrt-app-shell-history__sr-only" role="status" aria-live="polite" data-smrt-part="label">{localizeStoredMessage(status,shellT)}</p>
  {#if status}
    <Alert variant="success" role={null} class="smrt-app-shell__notice">
      <span data-smrt-part="status">
        {localizeStoredMessage(status,shellT)}
        {#if awaitingApproval}<a href="/approvals">{shellT(ShellM["app_shell.page.review_it_on_the_approvals_page"])}</a>.{/if}
      </span>
    </Alert>
  {/if}

  {#if waiting > 0}
    <Alert variant="info" role={null} class="smrt-app-shell__notice" id="history-undo-note">
      <span data-smrt-part="status">
        {undoBlockedNote(waiting)} <a href="/changes">{shellT(ShellM["app_shell.page.see_the_waiting_changes"])}</a>.
      </span>
    </Alert>
  {/if}

  {#if data.versions.length === 0}
    <div data-smrt-part="empty">
      <EmptyState
        title={shellT(ShellM["app_shell.page.no_changes_yet"])}
        titleElement="p"
        description={shellT(ShellM["app_shell.page.changes_to_your_app_will_be_listed_here_and_you_can_undo_the_latest_one"])}
        icon={null}
        size="sm"
      />
    </div>
  {:else}
    <ol class="smrt-app-shell__list">
      {#each entries as entry (entry.group.id)}
        {@const group = entry.group}
        <li>
          <Card as="article" padding="sm" class="smrt-app-shell-history__entry" aria-current={entry.current ? 'true' : undefined}>
            <div class="smrt-app-shell-history__row">
              <h2>{titleOf(entry)}</h2>
              <div class="smrt-app-shell-history__badges" data-smrt-part="badges">
                {#if entry.current}<Badge variant="success" size="sm" data-smrt-part="badge">{shellT(ShellM["app_shell.page.current"])}</Badge>{/if}
                {#if entry.purged}<Badge variant="warning" size="sm" data-smrt-part="badge">{shellT(ShellM["app_shell.page.cannot_be_undone"])}</Badge>{/if}
              </div>
            </div>
            <p class="smrt-app-shell__muted" data-smrt-part="description">
              {#if entry.newest.author}{authorName(entry.newest.author, data.session?.user)}
                {' · '}{/if}<time datetime={entry.newest.createdAt} title={fullTime(entry.newest.createdAt)}
                >{timeAgo(entry.newest.createdAt)}</time
              >
            </p>
            {#if group.name && entry.changes.length}
              <details class="smrt-app-shell-history__changes" data-smrt-part="changes">
                <summary>{plural(entry.changes.length, 'change')}</summary>
                <ul>
                  {#each entry.changes as change}<li>{change}</li>{/each}
                </ul>
              </details>
            {/if}
            {#if entry.purged}
              <p class="smrt-app-shell__muted" data-smrt-part="description">
                {shellT(ShellM["app_shell.page.its_saved_data_was_cleaned_up_so_going_back_past_this_change_is_no_longer_p"])}
              </p>
            {/if}
            {#if isApplied(entry)}
              <Button variant="secondary" disabled={waiting > 0} aria-describedby={waiting > 0 ? 'history-undo-note' : undefined} onclick={() => { selected = group; batchUndo = true; error = ''; confirming = true; }}>{shellT(ShellM["app_shell.page.undo_these_changes_label"])}</Button>
            {:else if group.name && group.canUndo && group.name !== CHANGES_WAITING_NAME}
              <Button variant="secondary" disabled={waiting > 0} aria-describedby={waiting > 0 ? 'history-undo-note' : undefined} onclick={() => { selected = group; batchUndo = false; error = ''; confirming = true; }}>{shellT(ShellM["app_shell.page.undo_these_changes_label"])}</Button>
            {:else if !group.name && entry.current && canUndo}
              <Button
                type="button" variant="secondary"
                disabled={waiting > 0}
                aria-describedby={waiting > 0 ? 'history-undo-note' : undefined}
                onclick={() => {
                  selected = null;
                  batchUndo = false;
                  error = '';
                  confirming = true;
                }} data-smrt-part="trigger"
              >
                {shellT(ShellM["app_shell.page.undo_this_change_label"])}
              </Button>
            {/if}
          </Card>
        </li>
      {/each}
    </ol>
  {/if}
</div>

<ConfirmDialog
  open={confirming}
  title={selected ? shellT(ShellM["app_shell.page.undo_these_changes"]) : shellT(ShellM["app_shell.page.undo_this_change"])}
  confirmLabel={shellT(ShellM["app_shell.page.undo"])}
  {busy}
  error={localizeStoredMessage(error,shellT)}
  onconfirm={undo}
  oncancel={() => (confirming = false)}
>
  {#if batchUndo}
    <p>
      {batchUndoConfirmation(applied?.count ?? 0)}
    </p>
  {:else}
    <p>
      <strong>{selected?.name ?? current?.humanSummary ?? shellT(ShellM["app_shell.page.change_to_your_app"])}</strong> {shellT(ShellM["app_shell.page.will_be_taken_back_and_your_app_returns_to_the_version_before_it_later_chan"])}
    </p>
  {/if}
</ConfirmDialog>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-history__row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--smrt-spacing-sm, 0.5rem);
  }
  h2 {
    margin: 0;
  }
  .smrt-app-shell-history__badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-sm);
  }
  .smrt-app-shell-history__badges :global([data-smrt-part='badge']) {
    white-space: normal;
  }
  .smrt-app-shell-history__changes ul {
    margin: var(--smrt-spacing-sm, 0.5rem) 0 0;
    padding-inline-start: var(--smrt-spacing-lg, 1.25rem);
  }
  .smrt-app-shell__list :global(.smrt-app-shell-history__entry p) {
    margin: var(--smrt-spacing-sm, 0.5rem) 0;
  }
  .smrt-app-shell-history__sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}

@layer smrt.theme {
  h2 {
    font-size: 1.0625rem;
  }
}
</style>
