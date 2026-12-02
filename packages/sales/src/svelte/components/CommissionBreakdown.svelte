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
 * CommissionBreakdown — the explainable-amount surface (#1933).
 *
 * Table of commission rows (event, basis, base, rate, share, amount, status,
 * clearing date). Each row expands to the snapshotted calculation trace —
 * plan key@version, component, and the `base × rate × share = amount` formula
 * line — plus the append-only adjustments recorded against it.
 */
import { Badge, Button } from '@happyvertical/smrt-ui/ui';
import { formatCents, formatDate, formatPercent } from '../format.js';
import type { CommissionRowView } from '../types.js';
import {
  commissionStatusBadgeVariant,
  formatCommissionFormula,
  formatPlanRef,
} from '../types.js';

export interface Props {
  /** Commission rows for one earner (or one earning source). */
  commissions?: CommissionRowView[];
  /** BCP 47 locale for money/date formatting. */
  locale?: string;
}

let { commissions = [], locale }: Props = $props();

const uid = $props.id();

let expanded = $state<Record<string, boolean>>({});

function toggle(id: string) {
  expanded = { ...expanded, [id]: !expanded[id] };
}

function detailsId(id: string): string {
  return `${uid}-commission-details-${id}`;
}
</script>

<div class="smrt-commission-breakdown__root" data-smrt-component="CommissionBreakdown">
  {#if commissions.length === 0}
    <p class="smrt-commission-breakdown__empty" data-smrt-part="empty">{t(B["sales.commission_breakdown.no_commissions_yet"])}</p>
  {:else}
    <table data-smrt-part="table">
      <thead data-smrt-part="header">
        <tr>
          <th scope="col">{t(B["sales.commission_breakdown.event"])}</th>
          <th scope="col">{t(B["sales.commission_breakdown.basis"])}</th>
          <th scope="col" class="smrt-commission-breakdown__number" data-smrt-part="cell">{t(B["sales.commission_breakdown.base"])}</th>
          <th scope="col" class="smrt-commission-breakdown__number" data-smrt-part="cell">{t(B["sales.commission_breakdown.rate"])}</th>
          <th scope="col" class="smrt-commission-breakdown__number" data-smrt-part="cell">{t(B["sales.commission_breakdown.share"])}</th>
          <th scope="col" class="smrt-commission-breakdown__number" data-smrt-part="cell">{t(B["sales.commission_breakdown.amount"])}</th>
          <th scope="col">{t(B["sales.commission_breakdown.status"])}</th>
          <th scope="col">{t(B["sales.commission_breakdown.clears"])}</th>
          <th scope="col"><span class="smrt-commission-breakdown__visually-hidden" data-smrt-part="label">{t(B["sales.commission_breakdown.explanation"])}</span></th>
        </tr>
      </thead>
      <tbody data-smrt-part="body">
        {#each commissions as row (row.id)}
          {@const isExpanded = !!expanded[row.id]}
          <tr data-smrt-part="row">
            <td>
              <span class="smrt-commission-breakdown__event-kind" data-smrt-part="meta">{localizeTerm(row.eventKind,t)}</span>
              {#if row.sourceLabel}
                <span class="smrt-commission-breakdown__secondary" data-smrt-part="meta">{row.sourceLabel}</span>
              {/if}
            </td>
            <td>{localizeTerm(row.basis,t)}</td>
            <td class="smrt-commission-breakdown__number" data-smrt-part="cell">{formatCents(row.baseAmountCents, row.currency, locale ?? i18n.locale)}</td>
            <td class="smrt-commission-breakdown__number" data-smrt-part="cell">
              {row.basis === 'fixed' ? '—' : formatPercent(row.rate, locale ?? i18n.locale)}
            </td>
            <td class="smrt-commission-breakdown__number" data-smrt-part="cell">{formatPercent(row.shareFraction, locale ?? i18n.locale)}</td>
            <td class="smrt-commission-breakdown__number smrt-commission-breakdown__amount" class:smrt-commission-breakdown__negative={row.amountCents < 0} data-smrt-part="cell">
              {formatCents(row.amountCents, row.currency, locale ?? i18n.locale)}
            </td>
            <td>
              <Badge variant={commissionStatusBadgeVariant(row.status)} size="sm">
                {localizeStatus(row.status, t)}
              </Badge>
            </td>
            <td>{formatDate(row.clearingEndsAt, locale ?? i18n.locale)}</td>
            <td class="smrt-commission-breakdown__actions" data-smrt-part="actions">
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={isExpanded}
                aria-controls={detailsId(row.id)}
                onclick={() => toggle(row.id)}
              >
                {isExpanded ? t(B["sales.commission_breakdown.hide"]) : t(B["sales.commission_breakdown.explain"])}
              </Button>
            </td>
          </tr>
          {#if isExpanded}
            <tr class="smrt-commission-breakdown__details-row" data-smrt-part="row">
              <td colspan="9" id={detailsId(row.id)}>
                <div class="smrt-commission-breakdown__details" data-smrt-part="panel">
                  {#if row.trace}
                    <p class="smrt-commission-breakdown__details-ref" data-smrt-part="meta">
                      {t(B["sales.commission_breakdown.plan"])} <code>{formatPlanRef(row.trace.planKey, row.trace.planVersion)}</code>
                      {t(B["sales.commission_breakdown.component"])} <code>{row.trace.componentKey}</code>
                    </p>
                  {/if}
                  <p class="smrt-commission-breakdown__details-formula" data-smrt-part="description">
                    <code>
                      {formatCommissionFormula(
                        {
                          basis: row.basis,
                          baseAmountCents: row.baseAmountCents,
                          rate: row.rate,
                          shareFraction: row.shareFraction,
                          amountCents: row.amountCents,
                          currency: row.currency,
                        },
                        locale ?? i18n.locale,
                        localizeTerm('fixed',t),
                      )}
                    </code>
                  </p>
                  {#if row.adjustments && row.adjustments.length > 0}
                    <table class="smrt-commission-breakdown__adjustments" data-smrt-part="table">
                      <caption class="smrt-commission-breakdown__visually-hidden" data-smrt-part="caption">
                        {t(B["sales.commission_breakdown.adjustments_against_this_commission"])}
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">{t(B["sales.commission_breakdown.kind"])}</th>
                          <th scope="col" class="smrt-commission-breakdown__number" data-smrt-part="cell">{t(B["sales.commission_breakdown.amount"])}</th>
                          <th scope="col">{t(B["sales.commission_breakdown.reason"])}</th>
                          <th scope="col">{t(B["sales.commission_breakdown.recorded"])}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {#each row.adjustments as adjustment (adjustment.id)}
                          <tr>
                            <td>{localizeTerm(adjustment.adjustmentKind,t)}</td>
                            <td class="smrt-commission-breakdown__number" class:smrt-commission-breakdown__negative={adjustment.amountCents < 0} data-smrt-part="cell">
                              {formatCents(adjustment.amountCents, adjustment.currency, locale ?? i18n.locale)}
                            </td>
                            <td>{adjustment.reason}</td>
                            <td>{formatDate(adjustment.createdAt, locale ?? i18n.locale)}</td>
                          </tr>
                        {/each}
                      </tbody>
                    </table>
                  {:else}
                    <p class="smrt-commission-breakdown__details-none" data-smrt-part="empty">{t(B["sales.commission_breakdown.no_adjustments"])}</p>
                  {/if}
                </div>
              </td>
            </tr>
          {/if}
        {/each}
      </tbody>
    </table>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-commission-breakdown__root {
    width: 100%;
    overflow-x: auto;
  }
  .smrt-commission-breakdown__empty {
    margin: 0;
  }
  table {
    width: 100%;
  }
  th {
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-3, 0.75rem);
    white-space: nowrap;
  }
  td {
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-commission-breakdown__number {
    white-space: nowrap;
  }
  .smrt-commission-breakdown__event-kind {
    display: block;
  }
  .smrt-commission-breakdown__secondary {
    display: block;
  }
  .smrt-commission-breakdown__actions {
    white-space: nowrap;
  }
  .smrt-commission-breakdown__details {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-commission-breakdown__details-ref,
  .smrt-commission-breakdown__details-formula,
  .smrt-commission-breakdown__details-none {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-commission-breakdown__empty {
    color: var(--smrt-color-on-surface-variant);
    font-style: italic;
  }
  table {
    border-collapse: collapse;
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
  }
  th {
    text-align: left;
    font-weight: var(--smrt-typography-weight-semibold, 600);
    background: var(--smrt-color-surface-container);
    border-bottom: var(--smrt-hairline);
  }
  td {
    border-bottom: var(--smrt-hairline);
    vertical-align: top;
  }
  .smrt-commission-breakdown__number {
    text-align: right;
  }
  .smrt-commission-breakdown__amount {
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-commission-breakdown__negative {
    color: var(--smrt-color-error);
  }
  .smrt-commission-breakdown__event-kind {
    font-weight: var(--smrt-typography-weight-medium, 500);
  }
  .smrt-commission-breakdown__secondary {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
  }
  .smrt-commission-breakdown__actions {
    text-align: right;
  }
  .smrt-commission-breakdown__details-row td {
    background: var(--smrt-color-surface-container-low);
  }
  .smrt-commission-breakdown__details-none {
    color: var(--smrt-color-on-surface-variant);
    font-style: italic;
  }
  code {
    font-family: var(--smrt-font-family-mono, ui-monospace, monospace);
    font-size: var(--smrt-typography-body-small-size, 0.8125rem);
  }
  .smrt-commission-breakdown__adjustments th {
    background: transparent;
  }
}

</style>
