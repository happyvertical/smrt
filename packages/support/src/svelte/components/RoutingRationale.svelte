<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';

const i18n = useI18n();
const { t } = i18n;

import { enumLabel, L } from '../strings.js';
/**
 * RoutingRationale — the explainable routing ranking for a case (issue
 * #1929): each specialist's score, eligibility, and the factor signals
 * behind them, with an optional manual-reassign action per row.
 * Presentational: the host runs `SupportRoutingService.rankSpecialists`
 * (and gates reassignment with `support.reassign-case`).
 */

import { Button, StatusBadge } from '@happyvertical/smrt-ui';
import type { RankedSpecialistView } from '../types.js';

export interface RoutingRationaleProps {
  /** Array of ranked specialists with scores and eligibility factors. */
  ranking: RankedSpecialistView[];
  /** When provided, each row shows a reassign action. */
  onreassign?: (specialistId: string) => void;
  /** Message displayed when there are no specialists to rank. */
  emptyMessage?: string;
}

const {
  ranking,
  onreassign,
  emptyMessage = undefined,
}: RoutingRationaleProps = $props();

function factorChips(
  factors: Record<string, number | string | boolean>,
): { key: string; caption: string }[] {
  const labels: Record<string, string> = {
    status: 'support.routing.status',
    tenantMismatch: 'support.routing.tenantMismatch',
    excluded: 'support.routing.excluded',
    projectQualification: 'support.routing.projectQualification',
    openCases: 'support.routing.openCases',
    maxConcurrentCases: 'support.routing.maxConcurrentCases',
    workloadExceeded: 'support.routing.workloadExceeded',
    weeklyAvailable: 'support.routing.weeklyAvailable',
    onCall: 'support.routing.onCall',
    timeOff: 'support.routing.timeOff',
    preferred: 'support.routing.preferred',
    languageMatch: 'support.routing.languageMatch',
    onCallPriority: 'support.routing.onCallPriority',
  };
  return Object.entries(factors).map(([key, value]) => {
    const label = Object.hasOwn(labels, key) ? t(labels[key]) : key;
    const display =
      typeof value === 'boolean'
        ? t(L[value ? 'support.routing.yes' : 'support.routing.no'])
        : typeof value === 'number'
          ? value.toLocaleString(i18n.locale)
          : ['status', 'projectQualification'].includes(key)
            ? enumLabel(t, value)
            : value;
    const caption =
      value === true
        ? label
        : t(L['support.routing.factor'], { label, value: display });
    return { key, caption };
  });
}

const emptyMessageText = $derived(
  emptyMessage ?? t(L['support.ui.no_specialists_to_rank']),
);
</script>

{#if ranking.length === 0}
  <p class="smrt-routing-rationale__empty" data-smrt-component="RoutingRationale" >{emptyMessageText}</p>
{:else}
  <ul class="smrt-routing-rationale__root" data-smrt-component="RoutingRationale">
    {#each ranking as entry (entry.specialistId)}
      <li class="smrt-routing-rationale__row" data-smrt-part="row">
        <span class="smrt-routing-rationale__main" data-smrt-part="body">
          <span class="smrt-routing-rationale__head" data-smrt-part="header">
            <span class="smrt-routing-rationale__name" data-smrt-part="title">{entry.displayName}</span>
            <span class="smrt-routing-rationale__score" data-smrt-part="value">{t(L["support.ui.score"])} {entry.score.toLocaleString(i18n.locale)}</span>
            <StatusBadge
              status={entry.eligible ? 'success' : 'inactive'}
              label={entry.eligible ? t(L["support.ui.eligible"]) : t(L["support.ui.ineligible"])}
              size="sm"
            />
          </span>
          <span class="smrt-routing-rationale__factors" data-smrt-part="list">
            {#each factorChips(entry.factors) as chip (chip.key)}
              <span class="smrt-routing-rationale__factor" data-smrt-part="badge">{chip.caption}</span>
            {/each}
          </span>
        </span>
        {#if onreassign}
          <Button
            variant="secondary"
            size="sm"
            onclick={() => onreassign?.(entry.specialistId)}
            aria-label={t(L["support.ui.reassign_to"], { name: entry.displayName })}
          >
            {t(L["support.ui.reassign"])}
          </Button>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-routing-rationale__root {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .smrt-routing-rationale__row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.75rem;
  }
  .smrt-routing-rationale__main {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }
  .smrt-routing-rationale__head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .smrt-routing-rationale__factors {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
  }
  .smrt-routing-rationale__factor {
    padding: 0.0625rem 0.375rem;
  }
  .smrt-routing-rationale__empty {
    padding: 1rem 0;
  }
}

@layer smrt.theme {
  .smrt-routing-rationale__name {
    font-weight: 500;
  }
  .smrt-routing-rationale__score {
    font-size: 0.75rem;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-routing-rationale__factor {
    font-size: 0.6875rem;
    border-radius: 0.5rem;
    background: var(--smrt-color-surface-container-highest, transparent);
    color: var(--smrt-color-on-surface-variant, inherit);
    border: var(--smrt-hairline);
  }
  .smrt-routing-rationale__empty {
    color: var(--smrt-color-on-surface-variant, inherit);
  }
}

</style>
