<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';

const i18n = useI18n();
const { t } = i18n;

import { enumLabel, L } from '../strings.js';
/**
 * CaseQueue — reusable Support Case queue list (issue #1926): priority,
 * status, assignment, and channel at a glance. Presentational: the host
 * fetches `SupportCaseView[]` (see `toSupportCaseView`) and wires `onselect`.
 */

import { Button, StatusBadge } from '@happyvertical/smrt-ui';
import {
  caseStatusBadgeKey,
  priorityBadgeKey,
  type SupportCaseView,
} from '../types.js';

export interface CaseQueueProps {
  /** Time zone used for display; defaults to UTC for stable SSR. */
  timeZone?: string;
  /** Array of support cases to display in the queue. */
  cases: SupportCaseView[];
  /** Callback invoked with the case ID when a case is selected. */
  onselect?: (caseId: string) => void;
  /** Message displayed when the case queue is empty. */
  emptyMessage?: string;
  /** Show the assigned-specialist column (default true). */
  showAssignee?: boolean;
}

const {
  timeZone = 'UTC',
  cases,
  onselect,
  emptyMessage = undefined,
  showAssignee = true,
}: CaseQueueProps = $props();

function formatUpdated(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(i18n.locale, {
    timeZone,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const emptyMessageText = $derived(
  emptyMessage ?? t(L['support.ui.no_support_cases']),
);
</script>

{#if cases.length === 0}
  <p class="smrt-case-queue__empty" data-smrt-component="CaseQueue" >{emptyMessageText}</p>
{:else}
  <ul class="smrt-case-queue__root" data-smrt-component="CaseQueue">
    {#each cases as item (item.id)}
      <li class="smrt-case-queue__row" data-smrt-part="row">
        <Button
          variant="ghost"
          fullWidth
          onclick={() => onselect?.(item.id)}
          aria-label={t(L["support.ui.open_case"], { number: item.caseNumber, subject: item.subject })}
        >
          <span class="smrt-case-queue__line" data-smrt-part="body">
            <span class="smrt-case-queue__main" data-smrt-part="title">
              <span class="smrt-case-queue__number" data-smrt-part="value">{item.caseNumber}</span>
              <span class="smrt-case-queue__subject" data-smrt-part="title">{item.subject}</span>
            </span>
            <span class="smrt-case-queue__meta" data-smrt-part="meta">
              <StatusBadge
                status={priorityBadgeKey(item.priority)}
                label={enumLabel(t, item.priority)}
                size="sm"
              />
              <StatusBadge
                status={caseStatusBadgeKey(item.status)}
                label={enumLabel(t, item.status)}
                size="sm"
              />
              {#if item.channelKind}
                <span class="smrt-case-queue__channel" data-smrt-part="meta">{enumLabel(t, item.channelKind)}</span>
              {/if}
              {#if showAssignee}
                <span class="smrt-case-queue__assignee" data-smrt-part="meta">
                  {item.assignedSpecialistName ??
                    (item.assignedSpecialistId ? t(L["support.ui.assigned_18"]) : t(L["support.ui.unassigned"]))}
                </span>
              {/if}
              <span class="smrt-case-queue__updated" data-smrt-part="meta">
                {formatUpdated(item.updatedAt)}
              </span>
            </span>
          </span>
        </Button>
      </li>
    {/each}
  </ul>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-case-queue__root {
    min-inline-size: 0;
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .smrt-case-queue__line {
    display: flex;
    width: 100%;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }
  .smrt-case-queue__main {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
  }
  .smrt-case-queue__subject {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .smrt-case-queue__meta {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 1;
    flex-wrap: wrap;
  }
  .smrt-case-queue__empty {
    padding: 1rem 0;
  }
}

@layer smrt.theme {
  .smrt-case-queue__line {
    text-align: start;
  }
  .smrt-case-queue__number {
    font-size: 0.75rem;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-case-queue__subject {
    font-weight: 500;
  }
  .smrt-case-queue__channel,
  .smrt-case-queue__assignee,
  .smrt-case-queue__updated {
    font-size: 0.75rem;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-case-queue__empty {
    color: var(--smrt-color-on-surface-variant, inherit);
  }
}

</style>
