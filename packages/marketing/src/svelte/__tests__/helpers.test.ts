import { describe, expect, it } from 'vitest';
import { formatCents, formatDate, formatDateRange } from '../format.js';
import {
  calculateChannelMix,
  campaignStatusBadgeVariant,
  cappedBudgetProgress,
  pacingStatusBadgeVariant,
  summarizeMarketingDashboard,
} from '../types.js';

describe('marketing Svelte helpers', () => {
  it('keeps currency formatting render-safe for invalid inputs', () => {
    expect(formatCents(12_345, 'NOT_A_CODE', 'en-US')).toBe(
      '123.45 NOT_A_CODE',
    );
    expect(formatCents(Number.NaN, 'USD', 'en-US')).toBe('—');
  });

  it.each([
    ['2026-03-18T23:30:00', 'Mar 18, 2026'],
    ['2026-03-18T23:30:00Z', 'Mar 18, 2026'],
    ['2026-03-18T23:30:00-04:00', 'Mar 19, 2026'],
    ['+002026-03-18', 'Mar 18, 2026'],
    ['+002026-03-18T23:30:00-04:00', 'Mar 19, 2026'],
    ['+002024-02-29', 'Feb 29, 2024'],
    ['+002026-02-30', '—'],
    ['2026-02-28', 'Feb 28, 2026'],
    ['2024-02-29', 'Feb 29, 2024'],
    ['2026-02-30', '—'],
    ['2026-02-30T10:00:00', '—'],
    ['2026-02-30T10:00:00Z', '—'],
    ['bad date', '—'],
    [new Date('2026-03-18T23:30:00Z'), 'Mar 18, 2026'],
    [Date.parse('2026-03-18T23:30:00Z'), 'Mar 18, 2026'],
    [new Date(Number.NaN), '—'],
    [null, '—'],
  ])('formats %s deterministically in UTC', (value, expected) => {
    expect(formatDate(value, 'en-US')).toBe(expected);
  });

  it('uses the owning locale for an empty range outside Svelte context', () => {
    expect(formatDateRange(null, null)).toBe('No fixed schedule');
    expect(formatDateRange(null, null, 'es-419')).toBe('Sin calendario fijo');
    expect(formatDateRange(undefined, null, 'ES')).toBe('Sin calendario fijo');
    expect(formatDateRange(null, null, 'es_MX')).toBe('No fixed schedule');
    expect(formatDateRange(null, null, 'fr')).toBe('No fixed schedule');
    expect(formatDateRange('malformed', null, 'es')).toBe('— – —');
  });

  it('summarizes campaign metrics without mixing currencies', () => {
    const summary = summarizeMarketingDashboard([
      {
        id: 'campaign-1',
        campaignKey: 'one',
        name: 'One',
        status: 'active',
        budgetCents: 100_000,
        spendCents: 40_000,
        currency: 'CAD',
        channelCount: 2,
        impressions: 10_000,
        clicks: 500,
        conversions: 20,
        leads: 12,
      },
      {
        id: 'campaign-2',
        campaignKey: 'two',
        name: 'Two',
        status: 'completed',
        budgetCents: 50_000,
        spendCents: 45_000,
        currency: 'CAD',
        channelCount: 1,
        leads: 5,
      },
      {
        id: 'campaign-3',
        campaignKey: 'three',
        name: 'Three',
        status: 'draft',
        budgetCents: 80_000,
        spendCents: 0,
        currency: 'USD',
      },
    ]);

    expect(summary.activeCampaignCount).toBe(1);
    expect(summary.channelCount).toBe(3);
    expect(summary.leads).toBe(17);
    expect(summary.currencyTotals).toEqual([
      { currency: 'CAD', budgetCents: 150_000, spendCents: 85_000 },
      { currency: 'USD', budgetCents: 80_000, spendCents: 0 },
    ]);
  });

  it('calculates channel spend and allocation fractions independently', () => {
    const mix = calculateChannelMix([
      {
        id: 'ads',
        channelKind: 'ad_group',
        channelRef: 'ag-1',
        status: 'active',
        allocatedBudgetCents: 75_000,
        spendCents: 30_000,
      },
      {
        id: 'social',
        channelKind: 'social_post',
        channelRef: 'post-1',
        status: 'active',
        allocatedBudgetCents: 25_000,
        spendCents: 10_000,
      },
    ]);
    expect(mix[0]?.spendFraction).toBe(0.75);
    expect(mix[0]?.allocationFraction).toBe(0.75);
    expect(mix[1]?.spendFraction).toBe(0.25);
  });

  it('caps visual progress while preserving status semantics', () => {
    expect(
      cappedBudgetProgress({
        campaignId: 'campaign-1',
        currency: 'CAD',
        budgetCents: 100,
        spendCents: 125,
        remainingCents: -25,
        expectedSpendCents: 50,
        varianceCents: 75,
        budgetFraction: 1.25,
        elapsedFraction: 0.5,
        status: 'over_budget',
      }),
    ).toBe(1);
    expect(pacingStatusBadgeVariant('over_budget')).toBe('error');
    expect(pacingStatusBadgeVariant('on_track')).toBe('success');
    expect(campaignStatusBadgeVariant('paused')).toBe('warning');
  });
});
