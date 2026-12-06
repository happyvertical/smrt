<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';

const i18n = useI18n();
const { t } = i18n;

import { enumLabel, L } from '../strings.js';
/**
 * CaseDetail — reusable Support Case detail surface (issue #1926): header
 * with priority/status/assignment, resolution, linked work, and the merged
 * interaction + audit timeline. Presentational: the host loads the case view
 * and timeline (see `toSupportCaseView` / `toCaseTimelineItemView`).
 */

import { StatusBadge } from '@happyvertical/smrt-ui';
import {
  type CaseTimelineItemView,
  caseStatusBadgeKey,
  priorityBadgeKey,
  type SupportCaseView,
  type SupportWorkLinkView,
} from '../types.js';

export interface CaseDetailProps {
  /** Time zone used for display; defaults to UTC for stable SSR. */
  timeZone?: string;
  /** Case details including status, priority, assignment, and metadata. */
  caseView: SupportCaseView;
  /** Array of timeline events including interactions and status changes. */
  timeline?: CaseTimelineItemView[];
  /** Array of linked work items associated with the case. */
  workLinks?: SupportWorkLinkView[];
}

const {
  timeZone = 'UTC',
  caseView,
  timeline = [],
  workLinks = [],
}: CaseDetailProps = $props();

const severityText = $derived(
  caseView.severityCaption?.kind === 'literal'
    ? caseView.severityCaption.caption
    : caseView.severityCaption?.kind === 'stock'
      ? enumLabel(t, caseView.severity, true)
      : caseView.severity,
);

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(i18n.locale, {
    timeZone,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
</script>

<article class="smrt-case-detail__root" data-smrt-component="CaseDetail">
  <header class="smrt-case-detail__header" data-smrt-part="header">
    <p class="smrt-case-detail__number" data-smrt-part="value">{caseView.caseNumber}</p>
    <h2 class="smrt-case-detail__subject" data-smrt-part="title">{caseView.subject}</h2>
    <div class="smrt-case-detail__badges" data-smrt-part="meta">
      <StatusBadge
        status={priorityBadgeKey(caseView.priority)}
        label={enumLabel(t, caseView.priority)}
        size="sm"
      />
      <StatusBadge
        status={caseStatusBadgeKey(caseView.status)}
        label={enumLabel(t, caseView.status)}
        size="sm"
      />
      {#if caseView.severity}
        <span class="smrt-case-detail__severity" data-smrt-part="meta">{severityText}</span>
      {/if}
      {#if caseView.reopenCount > 0}
        <span class="smrt-case-detail__reopens" data-smrt-part="meta">
          {t(new Intl.PluralRules(i18n.locale).select(caseView.reopenCount) === "one" ? L["support.ui.reopened_count_one"] : L["support.ui.reopened_count"], { count: caseView.reopenCount.toLocaleString(i18n.locale) })}
        </span>
      {/if}
    </div>
  </header>

  <dl class="smrt-case-detail__meta" data-smrt-part="meta">
    <div>
      <dt>{t(L["support.ui.assigned"])}</dt>
      <dd>
        {caseView.assignedSpecialistName ??
          (caseView.assignedSpecialistId ? t(L["support.ui.assigned_14"]) : t(L["support.ui.unassigned"]))}
      </dd>
    </div>
    {#if caseView.channelKind}
      <div>
        <dt>{t(L["support.ui.channel"])}</dt>
        <dd>{enumLabel(t, caseView.channelKind)}</dd>
      </div>
    {/if}
    {#if caseView.projectId}
      <div>
        <dt>{t(L["support.ui.project"])}</dt>
        <dd>{caseView.projectId}</dd>
      </div>
    {/if}
  </dl>

  {#if caseView.resolutionSummary}
    <section class="smrt-case-detail__resolution" data-smrt-part="description" aria-label={t(L["support.ui.resolution"])}>
      <h3>{t(L["support.ui.resolution"])}</h3>
      <p>{caseView.resolutionSummary}</p>
    </section>
  {/if}

  {#if workLinks.length > 0}
    <section class="smrt-case-detail__work" data-smrt-part="group" aria-label={t(L["support.ui.linked_work"])}>
      <h3>{t(L["support.ui.linked_work"])}</h3>
      <ul>
        {#each workLinks as link (link.id)}
          <li>
            <span class="smrt-case-detail__work-kind" data-smrt-part="meta">
              {link.linkKind === 'development_work_item'
                ? t(L["support.ui.delivery"])
                : t(L["support.ui.support"])}
            </span>
            {#if link.externalUrl}
              <a href={link.externalUrl} target="_blank" rel="noreferrer">
                {link.targetLabel || link.externalUrl}
              </a>
            {:else}
              <span>{link.targetLabel}</span>
            {/if}
            <StatusBadge status="pending" label={link.status} case="as-is" size="sm" />
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section class="smrt-case-detail__timeline" data-smrt-part="list" aria-label={t(L["support.ui.case_history"])}>
    <h3>{t(L["support.ui.history"])}</h3>
    {#if timeline.length === 0}
      <p class="smrt-case-detail__empty" data-smrt-part="empty">{t(L["support.ui.no_activity_yet"])}</p>
    {:else}
      <ol>
        {#each timeline as item, index (index)}
          <li class="smrt-case-detail__timeline-item" data-kind={item.kind} data-smrt-part="row">
            <div class="smrt-case-detail__timeline-item-head" data-smrt-part="header">
              <span class="smrt-case-detail__timeline-actor" data-smrt-part="author">{enumLabel(t, item.actorKind)}</span>
              <span class="smrt-case-detail__timeline-summary" data-smrt-part="summary">
                {item.kind === 'interaction' && item.stockInteractionSummary
                  ? t(L['support.ui.interaction_summary'], {
                    direction: enumLabel(t, item.direction),
                    channel: enumLabel(t, item.channelKind),
                  })
                  : item.summary}
              </span>
              <time datetime={item.occurredAt}>
                {formatWhen(item.occurredAt)}
              </time>
            </div>
            {#if item.body}
              <p class="smrt-case-detail__timeline-body" data-smrt-part="body">{item.body}</p>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
  </section>
</article>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-case-detail__root {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .smrt-case-detail__number {
    margin: 0;
  }
  .smrt-case-detail__subject {
    margin: 0.125rem 0 0.5rem;
  }
  .smrt-case-detail__badges {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .smrt-case-detail__meta {
    display: flex;
    gap: 1.5rem;
    margin: 0;
    flex-wrap: wrap;
  }
  .smrt-case-detail__meta dd {
    margin: 0;
  }
  .smrt-case-detail__resolution h3,
  .smrt-case-detail__work h3,
  .smrt-case-detail__timeline h3 {
    margin: 0 0 0.5rem;
  }
  .smrt-case-detail__work ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  .smrt-case-detail__work li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .smrt-case-detail__timeline ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }
  .smrt-case-detail__timeline-item {
    padding-inline-start: 0.75rem;
  }
  .smrt-case-detail__timeline-item-head {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .smrt-case-detail__timeline-item time {
    margin-inline-start: auto;
  }
  .smrt-case-detail__timeline-body {
    margin: 0.25rem 0 0;
    white-space: pre-wrap;
  }
}

@layer smrt.theme {
  .smrt-case-detail__number {
    font-size: 0.75rem;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-case-detail__subject {
    font-size: 1.25rem;
  }
  .smrt-case-detail__severity,
  .smrt-case-detail__reopens {
    font-size: 0.75rem;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-case-detail__meta dt {
    font-size: 0.6875rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-case-detail__resolution h3,
  .smrt-case-detail__work h3,
  .smrt-case-detail__timeline h3 {
    font-size: 0.875rem;
  }
  .smrt-case-detail__work-kind {
    font-size: 0.6875rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-case-detail__timeline-item {
    border-left: 2px solid var(--smrt-color-outline-variant, currentColor);
  }
  .smrt-case-detail__timeline-item[data-kind='interaction'] {
    border-left-color: var(--smrt-color-primary, currentColor);
  }
  .smrt-case-detail__timeline-actor {
    font-size: 0.6875rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-case-detail__timeline-summary {
    font-weight: 500;
  }
  .smrt-case-detail__timeline-item time {
    font-size: 0.75rem;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-case-detail__empty {
    color: var(--smrt-color-on-surface-variant, inherit);
  }
}

</style>
