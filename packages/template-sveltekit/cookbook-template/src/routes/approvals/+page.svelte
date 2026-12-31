<script lang="ts">
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState, PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { invalidateAll } from '$app/navigation';
import { M } from '../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const { t } = useI18n();

let busy = $state('');
let choice = $state<'approve' | 'reject'>('approve');
let notice = $state<{ id: string; text: string; tone: 'ok' | 'warn' } | null>(
  null,
);

const risky = /(?:remove|delete|disable|destroy|purge|clear)/i;

function detail(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function requester(approval: PageProps['data']['approvals'][number]) {
  if (approval.requester.kind === 'assistant')
    return t(M['cookbook.approvals.requester_assistant']);
  if (approval.requester.kind === 'client')
    return t(M['cookbook.approvals.requester_client'], {
      name: approval.requester.name ?? '',
    });
  return t(M['cookbook.approvals.requester_tool']);
}

async function decide(
  approval: PageProps['data']['approvals'][number],
  approve: boolean,
) {
  if (busy) return;
  busy = approval.id;
  choice = approve ? 'approve' : 'reject';
  notice = null;
  try {
    // The one decide path: the same-origin assistant route, bound to the id
    // and the revision this page showed.
    const response = await fetch(
      `/api/assistant/approvals/${encodeURIComponent(approval.id)}/decide`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ approve, expectedRevision: approval.revision }),
      },
    );
    if (response.status === 409) {
      notice = {
        id: approval.id,
        text: t(M['cookbook.approvals.stale']),
        tone: 'warn',
      };
    } else if (!response.ok) {
      notice = {
        id: approval.id,
        text: t(M['cookbook.approvals.send_failed']),
        tone: 'warn',
      };
    } else {
      const status = (await response.json())?.approval?.status;
      notice = {
        id: approval.id,
        text:
          status === 'denied'
            ? t(M['cookbook.approvals.rejected_done'])
            : status === 'failed'
              ? t(M['cookbook.approvals.approved_failed'])
              : t(M['cookbook.approvals.approved_done']),
        tone: status === 'failed' ? 'warn' : 'ok',
      };
    }
  } catch {
    notice = {
      id: approval.id,
      text: t(M['cookbook.approvals.send_failed']),
      tone: 'warn',
    };
  } finally {
    busy = '';
    await invalidateAll();
  }
}
</script>

{#snippet exact(args: Record<string, unknown>)}
  {#if Object.keys(args).length === 0}
    <span class="cookbook-approvals__muted">{t(M['cookbook.approvals.no_details'])}</span>
  {:else}
    <dl class="cookbook-approvals__args">
      {#each Object.entries(args) as [name, value] (name)}
        <dt>{name}</dt>
        <dd><pre>{detail(value)}</pre></dd>
      {/each}
    </dl>
  {/if}
{/snippet}

<svelte:head><title>{t(M['cookbook.approvals.title'])}</title></svelte:head>

<main class="cookbook-approvals" data-testid="approvals-page">
  <PageHeader title={t(M['cookbook.approvals.title'])} subtitle={t(M['cookbook.approvals.intro'])} />

  <p class="cookbook-approvals__status" role="status" aria-live="polite" data-testid="approvals-status">{notice && !data.approvals.some((a) => a.id === notice?.id) ? notice.text : ''}</p>

  {#if data.unavailable}
    <div data-testid="approvals-unavailable">
      <Alert variant="warning">{t(M['cookbook.approvals.unavailable'])}</Alert>
    </div>
  {:else if data.approvals.length === 0}
    <div data-testid="approvals-empty">
      <Card padding="none">
        <EmptyState size="sm" title={t(M['cookbook.approvals.empty'])} description={t(M['cookbook.approvals.empty_hint'])} />
      </Card>
    </div>
  {:else}
    <ul class="cookbook-approvals__list" aria-label={t(M['cookbook.approvals.list_label'])}>
      {#each data.approvals as approval (approval.id)}
        <li class="cookbook-approvals__card" data-testid="approval" data-approval-id={approval.id}>
          <h2>{approval.summary || approval.tool}</h2>
          <dl>
            <dt>{t(M['cookbook.approvals.asked_by'])}</dt>
            <dd>{requester(approval)}</dd>
            <dt>{t(M['cookbook.approvals.details'])}</dt>
            <dd>
              {#if approval.details?.length}
                <dl class="cookbook-approvals__args">
                  {#each approval.details as row, index (index)}
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                  {/each}
                </dl>
              {:else}
                {@render exact(approval.args)}
              {/if}
            </dd>
            <dt>{t(M['cookbook.approvals.action'])}</dt>
            <dd>
              {#if approval.details?.length}
                <!-- The request itself stays readable, in full. -->
                <details>
                  <summary><code>{approval.tool}</code></summary>
                  {@render exact(approval.args)}
                </details>
              {:else}
                <code>{approval.tool}</code>
              {/if}
            </dd>
          </dl>
          <p class="cookbook-approvals__consequence">
            {t(M['cookbook.approvals.if_approved'])}
            {#if risky.test(approval.tool)}<strong>{t(M['cookbook.approvals.risky'])}</strong>{/if}
            {t(M['cookbook.approvals.if_rejected'])}
          </p>
          <div class="cookbook-approvals__actions">
            <Button variant="primary" loading={busy === approval.id && choice === 'approve'} disabled={busy !== ''} onclick={() => decide(approval, true)}>{t(M['cookbook.approvals.approve'])}</Button>
            <Button variant="secondary" loading={busy === approval.id && choice === 'reject'} disabled={busy !== ''} onclick={() => decide(approval, false)}>{t(M['cookbook.approvals.reject'])}</Button>
            {#if busy === approval.id}<span class="cookbook-approvals__muted">{t(M['cookbook.approvals.working'])}</span>{/if}
          </div>
          {#if notice && notice.id === approval.id}
            <Alert variant={notice.tone === 'warn' ? 'error' : 'success'}>{notice.text}</Alert>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .cookbook-approvals {
      display: grid;
      align-content: start;
      gap: var(--smrt-spacing-md, 1rem);
      max-inline-size: 48rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .cookbook-approvals > :global([data-smrt-component='PageHeader']) {
      margin-block-end: 0;
    }
    .cookbook-approvals h2,
    .cookbook-approvals__status {
      margin: 0;
    }
    .cookbook-approvals__list {
      display: grid;
      gap: var(--smrt-spacing-md, 1rem);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .cookbook-approvals__card {
      display: grid;
      gap: var(--smrt-spacing-sm, 0.75rem);
      margin: 0;
      padding: var(--smrt-spacing-md, 1rem);
      min-inline-size: 0;
    }
    .cookbook-approvals dl {
      display: grid;
      grid-template-columns: 6rem minmax(0, 1fr);
      gap: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-md, 1rem);
      margin: 0;
    }
    .cookbook-approvals__args {
      padding: var(--smrt-spacing-sm, 0.75rem);
    }
    .cookbook-approvals dd {
      margin: 0;
      min-inline-size: 0;
    }
    .cookbook-approvals pre {
      margin: 0;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      font: inherit;
    }
    .cookbook-approvals__status:empty {
      /* Stays in the tree, so a later outcome is announced. */
      position: absolute;
    }
    .cookbook-approvals__consequence {
      margin: 0;
    }
    .cookbook-approvals__actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--smrt-spacing-sm, 0.75rem);
    }
    @media (max-width: 30rem) {
      .cookbook-approvals {
        padding: var(--smrt-spacing-md, 1rem);
      }
      .cookbook-approvals dl {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  }

  @layer smrt.theme {
    .cookbook-approvals__muted {
      color: var(--smrt-color-on-surface-variant);
    }
    .cookbook-approvals__card {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-lg);
      background: var(--smrt-color-surface-container-low);
    }
    .cookbook-approvals__args {
      border-radius: var(--smrt-radius-md);
      background: var(--smrt-color-surface-container-high);
    }
    .cookbook-approvals dt {
      color: var(--smrt-color-on-surface-variant);
      font-size: var(--smrt-typography-body-medium-size);
    }
    .cookbook-approvals h2 {
      font-size: var(--smrt-typography-title-medium-size);
      font-weight: 600;
    }
  }
</style>
