<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';
import { localizeStoredMessage } from '../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { approvalHeading, splitApprovals } = $derived(
  createLocalizedApprovals(shellT, shellI18n.locale),
);

import ApprovalCard from '#lib/components/ApprovalCard.svelte';
import { ApiError, decideApproval } from '#lib/ui/api.js';
import { createLocalizedApprovals } from '#lib/ui/approvals.js';
import { DEPENDS } from '#lib/ui/events.js';
import { invalidate } from '$app/navigation';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const groups = $derived(splitApprovals(data.approvals));
let busyId = $state('');
let messages: Record<string, string> = $state({});
let status = $state('');

async function decide(id: string, summary: string, approve: boolean) {
  busyId = id;
  messages = { ...messages, [id]: '' };
  status = '';
  try {
    const { data: out } = await decideApproval(id, approve);
    if (out.status === 'unknown') {
      messages = {
        ...messages,
        [id]:
          out.error ||
          shellT(
            ShellM[
              'app_shell.page.whether_the_change_was_applied_is_not_known_yet_reopen_the_app_and_check'
            ],
          ),
      };
      status = shellT(
        ShellM['app_shell.page.approved_but_the_outcome_is_unknown_3cd558'],
        { summary: summary },
      );
    } else if (out.status === 'failed') {
      messages = {
        ...messages,
        [id]:
          out.error ||
          shellT(
            ShellM[
              'app_shell.page.the_change_was_approved_but_could_not_be_applied'
            ],
          ),
      };
      status = shellT(ShellM['app_shell.page.approved_but_it_failed_3dc51b'], {
        summary: summary,
      });
    } else {
      status = `${shellT(approve ? ShellM['app_shell.page.approved'] : ShellM['app_shell.page.denied'])}: ${summary}`;
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      messages = {
        ...messages,
        [id]: shellT(ShellM['app_shell.page.this_request_no_longer_exists']),
      };
    } else if (e instanceof ApiError && e.status === 409) {
      messages = {
        ...messages,
        [id]: shellT(
          ShellM['app_shell.page.the_list_has_been_refreshed_eb6c9d'],
          { value1: e.message },
        ),
      };
    } else {
      messages = {
        ...messages,
        [id]:
          e instanceof ApiError
            ? e.message
            : shellT(ShellM['app_shell.page.could_not_send_your_decision']),
      };
    }
    status = messages[id];
  } finally {
    busyId = '';
    await Promise.all([
      invalidate(DEPENDS.approvals),
      invalidate(DEPENDS.shell),
    ]);
  }
}
</script>

<svelte:head><title>{shellT(ShellM["app_shell.page.approvals"])}</title></svelte:head>

<div class="smrt-app-shell__page" data-smrt-component="AppShellApprovals">
  <header class="smrt-app-shell__head" data-smrt-part="header">
    <div>
      <h1>{shellT(ShellM["app_shell.page.approvals"])}</h1>
      <p class="smrt-app-shell__sub" data-smrt-part="description">{shellT(ShellM["app_shell.page.risky_changes_wait_here_until_you_decide"])}</p>
    </div>
  </header>

  <p class="smrt-app-shell-approvals__sr-only" role="status" aria-live="polite" data-smrt-part="label">{localizeStoredMessage(status,shellT)}</p>

  <section aria-labelledby="pending-h">
    <h2 id="pending-h">
      {shellT(ShellM["app_shell.page.waiting_for_you"])}{#if groups.pending.length} ({groups.pending.length}){/if}
    </h2>
    {#if groups.pending.length === 0}
      <div class="smrt-app-shell__empty" data-smrt-part="empty"><p class="smrt-app-shell__muted" data-smrt-part="description">{shellT(ShellM["app_shell.page.nothing_is_waiting_for_a_decision"])}</p></div>
    {:else}
      <div aria-live="polite">
        {#each groups.pending as approval (approval.id)}
          <ApprovalCard owner={data.session?.user}
            {approval}
            busy={busyId === approval.id}
            message={messages[approval.id]}
            ondecide={(approve) => decide(approval.id, approvalHeading(approval), approve)}
          />
        {/each}
      </div>
    {/if}
  </section>

  {#if groups.decided.length}
    <section aria-labelledby="decided-h" class="smrt-app-shell-approvals__decided" data-smrt-part="section">
      <h2 id="decided-h">{shellT(ShellM["app_shell.page.decided"])}</h2>
      {#each groups.decided as approval (approval.id)}
        <ApprovalCard owner={data.session?.user} {approval} />
      {/each}
    </section>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-approvals__decided {
    margin-block-start: var(--smrt-spacing-2xl, 2rem);
  }
  .smrt-app-shell-approvals__sr-only {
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
    font-size: 1.125rem;
  }
}
</style>
