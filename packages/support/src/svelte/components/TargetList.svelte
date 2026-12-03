<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';

const i18n = useI18n();
const { t } = i18n;

import { enumLabel, L } from '../strings.js';
/**
 * TargetList — Service Target clocks on a case at a glance (issue #1929):
 * target type, due time, clock status, and a paused indicator per row.
 * Presentational: the host loads targets and adapts them with
 * `toServiceTargetView`.
 */

import { StatusBadge } from '@happyvertical/smrt-ui';
import { type ServiceTargetView, targetStatusBadgeKey } from '../types.js';

export interface TargetListProps {
  /** Time zone used for display; defaults to UTC for stable SSR. */
  timeZone?: string;
  /** Array of service targets showing status and due times. */
  targets: ServiceTargetView[];
  /** Message displayed when the target list is empty. */
  emptyMessage?: string;
}

const {
  timeZone = 'UTC',
  targets,
  emptyMessage = undefined,
}: TargetListProps = $props();

function formatDue(iso: string | null): string {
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
  emptyMessage ?? t(L['support.ui.no_service_targets']),
);
</script>

{#if targets.length === 0}
  <p class="smrt-target-list__empty" data-smrt-component="TargetList" >{emptyMessageText}</p>
{:else}
  <ul class="smrt-target-list__root" data-smrt-component="TargetList">
    {#each targets as target (target.id)}
      <li class="smrt-target-list__row" data-smrt-part="row">
        <span class="smrt-target-list__main" data-smrt-part="body">
          <span class="smrt-target-list__type" data-smrt-part="title">
            {enumLabel(t, target.targetType)}
            {#if target.cycle > 0}
              <span class="smrt-target-list__cycle" data-smrt-part="meta">{t(L["support.ui.cycle_number"], { count: target.cycle.toLocaleString(i18n.locale) })}</span>
            {/if}
          </span>
          {#if target.dueAt}
            <span class="smrt-target-list__due" data-smrt-part="meta">{t(L["support.ui.due_at"], { time: formatDue(target.dueAt) })}</span>
          {/if}
        </span>
        <span class="smrt-target-list__meta" data-smrt-part="meta">
          {#if target.paused}
            <span class="smrt-target-list__paused" data-smrt-part="meta">{t(L["support.ui.paused"])}</span>
          {/if}
          <StatusBadge
            status={targetStatusBadgeKey(target.status)}
            label={enumLabel(t, target.status)}
            size="sm"
          />
        </span>
      </li>
    {/each}
  </ul>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-target-list__root {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  .smrt-target-list__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }
  .smrt-target-list__main {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
  }
  .smrt-target-list__cycle {
    margin-inline-start: 0.375rem;
  }
  .smrt-target-list__meta {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 1;
    flex-wrap: wrap;
  }
  .smrt-target-list__empty {
    padding: 1rem 0;
  }
}

@layer smrt.theme {
  .smrt-target-list__type {
    font-weight: 500;
    text-transform: capitalize;
  }
  .smrt-target-list__cycle {
    font-size: 0.75rem;
    font-weight: 400;
    text-transform: none;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-target-list__due,
  .smrt-target-list__paused {
    font-size: 0.75rem;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-target-list__paused {
    font-style: italic;
  }
  .smrt-target-list__empty {
    color: var(--smrt-color-on-surface-variant, inherit);
  }
}

</style>
