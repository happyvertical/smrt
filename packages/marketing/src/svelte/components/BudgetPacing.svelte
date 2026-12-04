<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B, localizeStatus } from '../../i18n/component-messages.js';

const i18n = useI18n();
const { t } = i18n;

import { Progress } from '@happyvertical/smrt-ui/feedback';
import { Badge, Card } from '@happyvertical/smrt-ui/ui';
import { formatCents, formatPercent } from '../format.js';
import type { BudgetPacingView } from '../types.js';
import { cappedBudgetProgress, pacingStatusBadgeVariant } from '../types.js';

export interface Props {
  /** Budget pacing data to display. */
  pacing?: BudgetPacingView | null;
  /** Locale for formatting currency and percentages. */
  locale?: string;
  /** Heading text displayed above the progress bar. */
  label?: string;
}

let { pacing = null, locale, label }: Props = $props();
const progress = $derived(pacing ? cappedBudgetProgress(pacing) : 0);
</script>

{#if !pacing}
  <p class="smrt-budget-pacing__empty" data-smrt-component="BudgetPacing" >{t(B["marketing.budget_pacing.no_budget_pacing_is_available"])}</p>
{:else}
  <Card padding="sm" variant="outlined">
    <section class="smrt-budget-pacing__root" data-smrt-part="body">
      <header data-smrt-part="header">
        <h3 data-smrt-part="title">{label ?? t(B["marketing.defaults.budget_pacing"])}</h3>
        <Badge variant={pacingStatusBadgeVariant(pacing.status)} size="sm">
          {localizeStatus(pacing.status, t)}
        </Badge>
      </header>

      <div class="smrt-budget-pacing__progress-label" data-smrt-part="label">
        <span>{t(B["marketing.budget_pacing.spend_amount"], {
          amount: formatCents(pacing.spendCents, pacing.currency, locale ?? i18n.locale),
        })}</span>
        <span>
          {pacing.budgetFraction === null
            ? t(B["marketing.budget_pacing.no_budget"])
            : formatPercent(pacing.budgetFraction, locale ?? i18n.locale)}
        </span>
      </div>
      <Progress value={progress} max={1} label={label ?? t(B["marketing.defaults.budget_pacing"])} />

      <dl class="smrt-budget-pacing__facts" data-smrt-part="meta">
        <div>
          <dt>{t(B["marketing.budget_pacing.budget"])}</dt>
          <dd>{formatCents(pacing.budgetCents, pacing.currency, locale ?? i18n.locale)}</dd>
        </div>
        <div>
          <dt>{t(B["marketing.budget_pacing.remaining"])}</dt>
          <dd class:smrt-budget-pacing__negative={pacing.remainingCents < 0} data-smrt-part="value">
            {formatCents(pacing.remainingCents, pacing.currency, locale ?? i18n.locale)}
          </dd>
        </div>
        <div>
          <dt>{t(B["marketing.budget_pacing.expected_by_now"])}</dt>
          <dd>
            {pacing.expectedSpendCents === null
              ? '—'
              : formatCents(pacing.expectedSpendCents, pacing.currency, locale ?? i18n.locale)}
          </dd>
        </div>
        <div>
          <dt>{t(B["marketing.budget_pacing.variance"])}</dt>
          <dd class:smrt-budget-pacing__negative={(pacing.varianceCents ?? 0) > 0} data-smrt-part="value">
            {pacing.varianceCents === null
              ? '—'
              : formatCents(pacing.varianceCents, pacing.currency, locale ?? i18n.locale)}
          </dd>
        </div>
      </dl>
    </section>
  </Card>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-budget-pacing__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2);
  }
  header,
  .smrt-budget-pacing__progress-label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-3);
  }
  h3,
  .smrt-budget-pacing__empty {
    margin: 0;
  }
  .smrt-budget-pacing__facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    gap: var(--smrt-spacing-3);
    margin: var(--smrt-spacing-3) 0 0;
  }
  .smrt-budget-pacing__facts dd {
    margin: var(--smrt-spacing-1) 0 0;
  }
}

@layer smrt.theme {
  h3 {
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-title-medium-font);
  }
  .smrt-budget-pacing__empty,
  .smrt-budget-pacing__progress-label,
  dt {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-budget-pacing__empty {
    font: var(--smrt-typography-body-medium-font);
  }
  .smrt-budget-pacing__progress-label,
  dt {
    font: var(--smrt-typography-body-small-font);
  }
  .smrt-budget-pacing__facts dd {
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-body-medium-font);
    font-weight: var(--smrt-typography-weight-medium);
  }
  .smrt-budget-pacing__facts dd.smrt-budget-pacing__negative {
    color: var(--smrt-color-error);
  }
}

</style>
