<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import {
  M as B,
  localizeStatus,
  localizeTerm,
} from '../../i18n/component-messages.js';

const i18n = useI18n();
const { t } = i18n;

/**
 * LeadDetail — callback-driven Lead follow-up and timeline surface.
 *
 * This component is deliberately presentational: host applications supply
 * plain view models and connect callbacks to `LeadWorkflowService` (or their
 * own authorization boundary). It performs no data fetching and imports no
 * CRM model classes.
 */
import {
  Form,
  FormGroup,
  Input,
  Select,
  Textarea,
} from '@happyvertical/smrt-ui/forms';
import { Badge, Button } from '@happyvertical/smrt-ui/ui';
import type { Snippet } from 'svelte';
import { formatDate } from '../format.js';
import type {
  LeadDetailView,
  LeadHumanActivityDraft,
  LeadLinkedOpportunityView,
  LeadNextActionDraft,
  SalesActivityView,
  SalesRepOptionView,
} from '../types.js';
import {
  isOverdue,
  leadStatusBadgeVariant,
  leadWorkflowActionsFor,
} from '../types.js';

export interface Props {
  /** Lead header and contact data. */
  lead: LeadDetailView;
  /** Complete chronological, merge-aware trail supplied by the host. */
  activities?: SalesActivityView[];
  /** Assignable sales representatives. */
  reps?: SalesRepOptionView[];
  /** Disable every mutation affordance while the host is busy. */
  busy?: boolean;
  /** BCP 47 locale for timeline dates. */
  locale?: string;
  /** Assign or reassign the Lead owner. */
  onAssign?: (leadId: string, repId: string) => void;
  /** Start a new Lead or reopen a disqualified Lead. */
  onStartWorking?: (leadId: string) => void;
  /** Disqualify with a required reason. */
  onDisqualify?: (leadId: string, reason: string) => void;
  /** Record a human note, call, email, or meeting. */
  onRecordActivity?: (leadId: string, draft: LeadHumanActivityDraft) => void;
  /** Schedule a dated next action. */
  onScheduleNextAction?: (leadId: string, draft: LeadNextActionDraft) => void;
  /** Complete one currently open next-action task. */
  onCompleteNextAction?: (leadId: string, taskId: string) => void;
  /** Delegate qualification to the host's existing LeadCollection lifecycle. */
  onQualify?: (leadId: string) => void;
  /** Linked opportunity supplied by the host for qualified leads. */
  opportunity?: LeadLinkedOpportunityView;
  /** Optional host-rendered linked-opportunity summary. */
  opportunitySummary?: Snippet<[LeadLinkedOpportunityView]>;
}

let {
  lead,
  activities = [],
  reps = [],
  busy = false,
  locale,
  onAssign,
  onStartWorking,
  onDisqualify,
  onRecordActivity,
  onScheduleNextAction,
  onCompleteNextAction,
  onQualify,
  opportunity,
  opportunitySummary,
}: Props = $props();

const actions = $derived(leadWorkflowActionsFor(lead.status));
const humanActivityKinds = ['note', 'call', 'email', 'meeting'] as const;

let selectedRepId = $state('');
let disqualificationReason = $state('');
let humanActivityKind = $state<(typeof humanActivityKinds)[number]>('note');
let humanActivitySummary = $state('');
let nextActionSummary = $state('');
let nextActionDueAt = $state('');

// Hosts can retain this component while selecting another Lead. Clear every
// draft in that case so no owner, reason, or activity for the old Lead can be
// submitted against the new one.
$effect(() => {
  lead.id;
  selectedRepId = '';
  disqualificationReason = '';
  humanActivityKind = 'note';
  humanActivitySummary = '';
  nextActionSummary = '';
  nextActionDueAt = '';
});

function submitAssignment() {
  if (selectedRepId) onAssign?.(lead.id, selectedRepId);
}

function submitDisqualification() {
  const reason = disqualificationReason.trim();
  if (!reason) return;
  onDisqualify?.(lead.id, reason);
  disqualificationReason = '';
}

function submitHumanActivity() {
  const summary = humanActivitySummary.trim();
  if (!summary) return;
  onRecordActivity?.(lead.id, { activityKind: humanActivityKind, summary });
  humanActivitySummary = '';
}

function submitNextAction() {
  const summary = nextActionSummary.trim();
  if (!summary || !nextActionDueAt) return;
  onScheduleNextAction?.(lead.id, { summary, dueAt: nextActionDueAt });
  nextActionSummary = '';
  nextActionDueAt = '';
}

function isOpenTask(activity: SalesActivityView): boolean {
  return (
    activity.activityKind === 'task' &&
    activity.dueAt != null &&
    activity.dueAt !== '' &&
    !activity.completedAt
  );
}
</script>

<article class="smrt-lead-detail__root" data-smrt-component="LeadDetail">
  <header class="smrt-lead-detail__header" data-smrt-part="header">
    <div>
      <h2 class="smrt-lead-detail__title" data-smrt-part="title">{lead.name}</h2>
      {#if lead.organizationName}
        <p class="smrt-lead-detail__organization" data-smrt-part="meta">{lead.organizationName}</p>
      {/if}
    </div>
    <Badge variant={leadStatusBadgeVariant(lead.status)} size="sm">
      {localizeStatus(lead.status, t)}
    </Badge>
  </header>

  <dl class="smrt-lead-detail__facts" data-smrt-part="meta">
    <div class="smrt-lead-detail__fact" data-smrt-part="item">
      <dt>{t(B["sales.lead_detail.contact"])}</dt>
      <dd>{lead.contactName ?? '—'}</dd>
    </div>
    <div class="smrt-lead-detail__fact" data-smrt-part="item">
      <dt>{t(B["sales.lead_detail.email"])}</dt>
      <dd>{lead.email ?? '—'}</dd>
    </div>
    <div class="smrt-lead-detail__fact" data-smrt-part="item">
      <dt>{t(B["sales.lead_detail.phone"])}</dt>
      <dd>{lead.phone ?? '—'}</dd>
    </div>
    <div class="smrt-lead-detail__fact" data-smrt-part="item">
      <dt>{t(B["sales.lead_detail.owner"])}</dt>
      <dd>{lead.ownerName ?? t(B["sales.lead_detail.unassigned"])}</dd>
    </div>
  </dl>

  {#if lead.status === 'merged' && lead.mergedIntoId}
    <p class="smrt-lead-detail__merged-note" data-smrt-part="meta">{t(B["sales.lead_detail.this_lead_was_merged_into"])} <code>{lead.mergedIntoId}</code>.</p>
  {/if}

  {#if opportunity}
    <section class="smrt-lead-detail__opportunity" data-smrt-part="panel" aria-label={t(B["sales.lead_detail.linked_opportunity"])}>
      {#if opportunitySummary}
        {@render opportunitySummary(opportunity)}
      {:else}
        <h3>{t(B["sales.lead_detail.opportunity"])}</h3>
        {#if opportunity.href}
          <a href={opportunity.href}>{opportunity.name}</a>
        {:else}
          <span>{opportunity.name}</span>
        {/if}
        <Badge variant={opportunity.status === 'won' ? 'success' : opportunity.status === 'lost' ? 'error' : 'default'} size="sm">{localizeStatus(opportunity.status, t)}</Badge>
        {#if opportunity.stageName}<span class="smrt-lead-detail__secondary" data-smrt-part="meta">{opportunity.stageName}</span>{/if}
      {/if}
    </section>
  {/if}

  {#if actions.canAssign || actions.canStartWorking || actions.canDisqualify || actions.canQualify}
    <section class="smrt-lead-detail__actions" data-smrt-part="actions" aria-label={t(B["sales.lead_detail.lead_workflow_actions"])}>
      {#if actions.canAssign && onAssign && reps.length > 0}
        <Form class="control-form" onsubmit={submitAssignment}>
          <FormGroup label={t(B["sales.lead_detail.owner"])}>
            <Select
              value={selectedRepId || lead.ownerRepId || ''}
              disabled={busy}
              aria-label={t(B["sales.lead_detail.assign_owner_for_name"], {name: lead.name})}
              onchange={(event) => {
                selectedRepId = (event.currentTarget as HTMLSelectElement).value;
              }}
            >
              <option value="" disabled>{t(B["sales.lead_detail.choose_an_owner"])}</option>
              {#each reps as rep (rep.id)}
                <option value={rep.id}>{rep.name}</option>
              {/each}
            </Select>
          </FormGroup>
          <Button type="submit" variant="secondary" size="sm" disabled={busy || !selectedRepId}>
            {t(B["sales.lead_detail.assign"])}
          </Button>
        </Form>
      {/if}

      {#if actions.canStartWorking && onStartWorking}
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onclick={() => onStartWorking?.(lead.id)}
        >
          {lead.status === 'disqualified' ? t(B["sales.lead_detail.reopen_follow_up"]) : t(B["sales.lead_detail.start_working"])}
        </Button>
      {/if}

      {#if actions.canQualify && onQualify}
        <Button variant="secondary" size="sm" disabled={busy} onclick={() => onQualify?.(lead.id)}>
          {t(B["sales.lead_detail.qualify"])}
        </Button>
      {/if}

      {#if actions.canDisqualify && onDisqualify}
        <Form class="control-form control-form--disqualify" onsubmit={submitDisqualification}>
          <FormGroup label={t(B["sales.lead_detail.disqualification_reason"])} required>
            <Textarea
              value={disqualificationReason}
              disabled={busy}
              required
              rows={2}
              oninput={(event) => {
                disqualificationReason = (event.currentTarget as HTMLTextAreaElement).value;
              }}
            />
          </FormGroup>
          <Button
            type="submit"
            variant="danger"
            size="sm"
            disabled={busy || disqualificationReason.trim() === ''}
          >
            {t(B["sales.lead_detail.disqualify"])}
          </Button>
        </Form>
      {/if}
    </section>
  {/if}

  <section class="smrt-lead-detail__timeline" data-smrt-part="list" aria-label={t(B["sales.lead_detail.lead_activity_timeline"])}>
    <h3>{t(B["sales.lead_detail.activity_timeline"])}</h3>
    {#if activities.length === 0}
      <p class="smrt-lead-detail__empty" data-smrt-part="empty">{t(B["sales.lead_detail.no_activity_recorded_yet"])}</p>
    {:else}
      <ol class="smrt-lead-detail__timeline-list" data-smrt-part="list">
        {#each activities as activity (activity.id)}
          {@const openTask = isOpenTask(activity)}
          <li class="smrt-lead-detail__timeline-item" class:smrt-lead-detail__next-action={openTask} data-smrt-part="item">
            <div class="smrt-lead-detail__timeline-content" data-smrt-part="body">
              <span class="smrt-lead-detail__timeline-kind" data-smrt-part="meta">{localizeTerm(activity.activityKind,t)}</span>
              <span class="smrt-lead-detail__timeline-summary" data-smrt-part="message">{activity.summary}</span>
            </div>
            <div class="smrt-lead-detail__timeline-meta" data-smrt-part="meta">
              {#if activity.createdAt}
                <span>{t(B["sales.lead_detail.recorded"])} {formatDate(activity.createdAt, locale ?? i18n.locale)}</span>
              {/if}
              {#if activity.dueAt}
                <span class:smrt-lead-detail__overdue={openTask && isOverdue(activity.dueAt)} data-smrt-part="meta">
                  {t(B["sales.lead_detail.due"])} {formatDate(activity.dueAt, locale ?? i18n.locale)}
                </span>
              {/if}
              {#if activity.completedAt}
                <span>{t(B["sales.lead_detail.completed"])} {formatDate(activity.completedAt, locale ?? i18n.locale)}</span>
              {/if}
              {#if activity.actorName}
                <span>{t(B["sales.lead_detail.by"])} {activity.actorName}</span>
              {/if}
            </div>
            {#if openTask && actions.canCompleteNextAction && onCompleteNextAction}
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onclick={() => onCompleteNextAction?.(lead.id, activity.id)}
              >
                {t(B["sales.lead_detail.complete_task"])}
              </Button>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
  </section>

  {#if actions.canRecordActivity && onRecordActivity}
    <section class="smrt-lead-detail__composer" data-smrt-part="panel" aria-label={t(B["sales.lead_detail.record_follow_up_activity"])}>
      <h3>{t(B["sales.lead_detail.record_follow_up"])}</h3>
      <Form class="composer__form" onsubmit={submitHumanActivity}>
        <FormGroup label={t(B["sales.lead_detail.kind"])}>
          <Select
            value={humanActivityKind}
            disabled={busy}
            onchange={(event) => {
              humanActivityKind = (event.currentTarget as HTMLSelectElement)
                .value as (typeof humanActivityKinds)[number];
            }}
          >
            {#each humanActivityKinds as kind (kind)}
              <option value={kind}>{localizeTerm(kind,t)}</option>
            {/each}
          </Select>
        </FormGroup>
        <FormGroup label={t(B["sales.lead_detail.summary"])} required>
          <Textarea
            value={humanActivitySummary}
            disabled={busy}
            required
            rows={2}
            oninput={(event) => {
              humanActivitySummary = (event.currentTarget as HTMLTextAreaElement).value;
            }}
          />
        </FormGroup>
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          disabled={busy || humanActivitySummary.trim() === ''}
        >
          {t(B["sales.lead_detail.record_activity"])}
        </Button>
      </Form>
    </section>
  {/if}

  {#if actions.canScheduleNextAction && onScheduleNextAction}
    <section class="smrt-lead-detail__composer" data-smrt-part="panel" aria-label={t(B["sales.lead_detail.schedule_next_action"])}>
      <h3>{t(B["sales.lead_detail.schedule_next_action"])}</h3>
      <Form class="composer__form" onsubmit={submitNextAction}>
        <FormGroup label={t(B["sales.lead_detail.summary"])} required>
          <Input
            value={nextActionSummary}
            disabled={busy}
            required
            oninput={(event) => {
              nextActionSummary = (event.currentTarget as HTMLInputElement).value;
            }}
          />
        </FormGroup>
        <FormGroup label={t(B["sales.lead_detail.due_date"])} required>
          <Input
            type="date"
            value={nextActionDueAt}
            disabled={busy}
            required
            oninput={(event) => {
              nextActionDueAt = (event.currentTarget as HTMLInputElement).value;
            }}
          />
        </FormGroup>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={busy || nextActionSummary.trim() === '' || nextActionDueAt === ''}
        >
          {t(B["sales.lead_detail.schedule_task"])}
        </Button>
      </Form>
    </section>
  {/if}
</article>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-lead-detail__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-4, 1rem);
  }
  .smrt-lead-detail__header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-lead-detail__title,
  h3 {
    margin: 0;
  }
  .smrt-lead-detail__organization,
  .smrt-lead-detail__empty,
  .smrt-lead-detail__merged-note {
    margin: var(--smrt-spacing-1, 0.25rem) 0 0;
  }
  .smrt-lead-detail__facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
    gap: var(--smrt-spacing-3, 0.75rem);
    margin: 0;
  }
  .smrt-lead-detail__fact dd {
    margin: var(--smrt-spacing-1, 0.25rem) 0 0;
    overflow-wrap: anywhere;
  }
  .smrt-lead-detail__opportunity {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2, 0.5rem);
    padding: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-lead-detail__opportunity h3 {
    flex-basis: 100%;
  }
  .smrt-lead-detail__actions,
  .smrt-lead-detail__root :global(.composer__form) {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--smrt-spacing-3, 0.75rem);
    padding: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-lead-detail__root :global(.control-form) {
    display: flex;
    flex: 1 1 16rem;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-lead-detail__root :global(.control-form--disqualify) {
    flex-basis: min(100%, 24rem);
  }
  .smrt-lead-detail__root :global([data-smrt-component="FormGroup"]) {
    flex: 1 1 10rem;
    margin-bottom: 0;
  }
  h3 {
    margin-bottom: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-lead-detail__timeline-list {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2, 0.5rem);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-lead-detail__timeline-item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2, 0.5rem);
    padding: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-lead-detail__timeline-content {
    display: grid;
    flex: 1 1 14rem;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  .smrt-lead-detail__timeline-summary {
    overflow-wrap: anywhere;
  }
  .smrt-lead-detail__timeline-meta {
    display: flex;
    flex: 1 1 12rem;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  @media (max-width: 40rem) {
    .smrt-lead-detail__root :global(.control-form),
    .smrt-lead-detail__root :global(.composer__form) {
      align-items: stretch;
      flex-direction: column;
    }
    .smrt-lead-detail__root :global([data-smrt-component="FormGroup"]),
    .smrt-lead-detail__root :global(.control-form),
    .smrt-lead-detail__root :global(.control-form--disqualify) {
      width: 100%;
    }
  }
}

@layer smrt.theme {
  .smrt-lead-detail__title {
    font-size: var(--smrt-typography-title-large-size, 1.25rem);
  }
  .smrt-lead-detail__organization,
  .smrt-lead-detail__empty,
  .smrt-lead-detail__merged-note {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-lead-detail__fact dt,
  .smrt-lead-detail__timeline-kind {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
  }
  .smrt-lead-detail__opportunity {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md, 0.5rem);
  }
  .smrt-lead-detail__opportunity h3 {
    font-size: var(--smrt-typography-title-small-size, 1rem);
  }
  .smrt-lead-detail__actions,
  .smrt-lead-detail__root :global(.composer__form) {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
  }
  h3 {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-title-small-size, 0.875rem);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .smrt-lead-detail__timeline-item {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-sm);
  }
  .smrt-lead-detail__timeline-item.smrt-lead-detail__next-action {
    border-color: var(--smrt-color-primary);
    background: var(--smrt-color-primary-container);
  }
  .smrt-lead-detail__timeline-kind {
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .smrt-lead-detail__timeline-meta {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
  }
  .smrt-lead-detail__timeline-meta .smrt-lead-detail__overdue {
    color: var(--smrt-color-error);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
}

</style>
