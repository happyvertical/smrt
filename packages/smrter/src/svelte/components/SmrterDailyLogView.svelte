<script lang="ts">
import {
  ProjectQuestionCard,
  type ProjectQuestionOperationName,
  type ProjectQuestionRecord,
  type ProjectQuestionsHost,
} from '@happyvertical/smrt-projects/svelte/questions';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Badge, Card, Disclosure } from '@happyvertical/smrt-ui/ui';
import { M } from '../i18n.js';
import {
  dailyLogBadgeVariant,
  type RenderedDailyLogView,
  triageRungBadgeVariant,
} from '../types.js';

export interface Props {
  /** Viewer-scoped rendered Daily Log projection to display. */
  log: RenderedDailyLogView;
  /** Optional host adapter passed down to embedded `ProjectQuestionCard` instances. */
  questionsHost?: ProjectQuestionsHost;
  /** Whether the Daily Log disclosure starts expanded. */
  open?: boolean;
  /** Notified whenever an inline `ProjectQuestionCard` writes or reloads a question. */
  onquestionchange?: (
    question: ProjectQuestionRecord,
    operation: ProjectQuestionOperationName,
  ) => void;
}

let { log, questionsHost, open = false, onquestionchange }: Props = $props();

const i18n = useI18n();
const { t } = i18n;

const statusLabel = $derived(
  log.status === 'green'
    ? t(M['smrter.interface.status_green'])
    : log.status === 'attention'
      ? t(M['smrter.interface.status_attention'])
      : t(M['smrter.interface.status_degraded']),
);

function isSafeHref(href: string): boolean {
  if (href.startsWith('/') && !href.startsWith('//')) return true;
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
</script>

<section
  class="smrt-daily-log-view__root"
  data-smrt-component="SmrterDailyLogView"
  data-window-key={log.windowKey}
  data-status={log.status}
>
  <Card variant="outlined">
    <div class="smrt-daily-log-view__header" data-smrt-part="header">
      <div class="smrt-daily-log-view__title-row" data-smrt-part="title">
        <span class="smrt-daily-log-view__heading">
          {t(M['smrter.interface.daily_log_heading'], { windowKey: log.windowKey })}
        </span>
        <Badge variant={dailyLogBadgeVariant(log.status)} size="sm">
          {statusLabel}
        </Badge>
      </div>
      <p class="smrt-daily-log-view__metrics" data-smrt-part="meta">
        {t(M['smrter.interface.metrics_summary'], {
          runs: String(log.runCount),
          calls: String(log.callCount),
          tokens: String(log.totalTokens),
          outcomes: String(log.outcomeCount),
        })}
      </p>
      {#if log.waitingApprovalCount > 0 || log.openQuestionCount > 0 || (log.triage?.openCount ?? 0) > 0}
        <div class="smrt-daily-log-view__pills" data-smrt-part="meta">
          {#if log.waitingApprovalCount > 0}
            <Badge variant="warning" size="sm">
              {t(M['smrter.interface.waiting_approvals'], {
                count: String(log.waitingApprovalCount),
              })}
            </Badge>
          {/if}
          {#if log.openQuestionCount > 0}
            <Badge variant="info" size="sm">
              {t(M['smrter.interface.open_questions'], {
                count: String(log.openQuestionCount),
              })}
            </Badge>
          {/if}
          {#if (log.triage?.openCount ?? 0) > 0}
            <Badge variant="warning" size="sm">
              {t(M['smrter.interface.open_triage_items'], {
                count: String(log.triage?.openCount ?? 0),
              })}
            </Badge>
          {/if}
        </div>
      {/if}
    </div>

    <Disclosure
      title={t(M['smrter.interface.evidence_section'])}
      bind:open
    >
      <div class="smrt-daily-log-view__body" data-smrt-part="body">
        {#if log.narrativeSummary}
          <p class="smrt-daily-log-view__narrative">{log.narrativeSummary}</p>
        {/if}

        {#if log.retrievalGaps.length > 0}
          <Alert variant="warning">
            <div class="smrt-daily-log-view__gaps">
              <strong>{t(M['smrter.interface.retrieval_gaps_heading'])}</strong>
              <ul>
                {#each log.retrievalGaps as gap, index (index)}
                  <li>
                    <span>{gap.source}: {gap.code}</span>
                  </li>
                {/each}
              </ul>
            </div>
          </Alert>
        {/if}

        {#if log.evidence.length === 0}
          <p class="smrt-daily-log-view__empty" data-smrt-part="empty">
            {t(M['smrter.interface.no_permitted_evidence'])}
          </p>
        {:else}
          <ul class="smrt-daily-log-view__evidence-list">
            {#each log.evidence as item (`${item.reference.sourceType}:${item.reference.sourceId}`)}
              <li class="smrt-daily-log-view__evidence-item">
                <span>{item.summary}</span>
                {#if item.stale}
                  <Badge variant="warning" size="sm">
                    {t(M['smrter.interface.stale_reference'])}
                  </Badge>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        {#if (log.triage?.items.length ?? 0) > 0}
          <div class="smrt-daily-log-view__triage" data-smrt-part="group">
            <h4 class="smrt-daily-log-view__subheading">
              {t(M['smrter.interface.triage_section'])}
            </h4>
            <ul class="smrt-daily-log-view__evidence-list">
              {#each log.triage?.items ?? [] as item (item.fingerprint)}
                <li class="smrt-daily-log-view__evidence-item">
                  <span>{item.summary}</span>
                  <div class="smrt-daily-log-view__pills">
                    <Badge variant={triageRungBadgeVariant(item.rung)} size="sm">
                      {t(M['smrter.interface.triage_rung_badge'], {
                        rung: String(item.rung),
                        category: item.category,
                      })}
                    </Badge>
                    <Badge variant="neutral" size="sm">
                      {t(M['smrter.interface.triage_occurrences'], {
                        count: String(item.occurrences),
                      })}
                    </Badge>
                  </div>
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        {#if log.questions.length > 0}
          <div class="smrt-daily-log-view__questions" data-smrt-part="group">
            <h4 class="smrt-daily-log-view__subheading">
              {t(M['smrter.interface.questions_section'])}
            </h4>
            {#each log.questions as entry (entry.questionId)}
              {#if entry.mode === 'inline-card'}
                <ProjectQuestionCard
                  question={entry.question}
                  host={questionsHost}
                  headingLevel={4}
                  onchange={onquestionchange}
                />
              {:else}
                <div
                  class="smrt-daily-log-view__attention-link"
                  data-attention-id={entry.attentionItem.id}
                >
                  <span class="smrt-daily-log-view__attention-title">
                    {entry.attentionItem.title}
                  </span>
                  {#if isSafeHref(entry.attentionItem.href)}
                    <a
                      href={entry.attentionItem.href}
                      rel="noopener noreferrer"
                    >
                      {t(M['smrter.interface.open_in_attention'])}
                    </a>
                  {/if}
                </div>
              {/if}
            {/each}
          </div>
        {/if}
      </div>
    </Disclosure>
  </Card>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-daily-log-view__root {
    display: grid;
    gap: var(--smrt-spacing-3);
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
  .smrt-daily-log-view__header {
    display: grid;
    gap: var(--smrt-spacing-2);
    margin-block-end: var(--smrt-spacing-3);
  }
  .smrt-daily-log-view__title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2);
  }
  .smrt-daily-log-view__pills {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
  .smrt-daily-log-view__body {
    display: grid;
    gap: var(--smrt-spacing-3);
    padding-block-start: var(--smrt-spacing-2);
  }
  .smrt-daily-log-view__metrics,
  .smrt-daily-log-view__narrative,
  .smrt-daily-log-view__empty,
  .smrt-daily-log-view__subheading {
    margin: 0;
  }
  .smrt-daily-log-view__evidence-list,
  .smrt-daily-log-view__gaps ul {
    display: grid;
    gap: var(--smrt-spacing-2);
    margin: 0;
    padding-inline-start: var(--smrt-spacing-5);
  }
  .smrt-daily-log-view__evidence-item,
  .smrt-daily-log-view__attention-link {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2);
  }
  .smrt-daily-log-view__questions,
  .smrt-daily-log-view__triage {
    display: grid;
    gap: var(--smrt-spacing-3);
  }
}
@layer smrt.theme {
  .smrt-daily-log-view__heading {
    font: var(--smrt-typography-title-medium-font);
  }
  .smrt-daily-log-view__subheading {
    font: var(--smrt-typography-title-small-font);
  }
  .smrt-daily-log-view__metrics,
  .smrt-daily-log-view__empty {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
}
</style>
