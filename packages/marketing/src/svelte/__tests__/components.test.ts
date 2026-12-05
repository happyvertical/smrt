import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../i18n/catalog.js';
import BudgetPacing from '../components/BudgetPacing.svelte';
import CampaignDetail from '../components/CampaignDetail.svelte';
import CampaignList from '../components/CampaignList.svelte';
import ChannelMix from '../components/ChannelMix.svelte';
import MarketingDashboard from '../components/MarketingDashboard.svelte';
import type {
  BudgetPacingView,
  CampaignChannelView,
  CampaignDetailView,
  CampaignSummaryView,
} from '../types.js';

import LocalizationHarness from './LocalizationHarness.svelte';

const campaign: CampaignSummaryView = {
  id: 'campaign-1',
  campaignKey: 'summer-launch',
  name: 'Summer launch',
  objective: 'lead_generation',
  status: 'active',
  startAt: '2026-07-01T00:00:00.000Z',
  endAt: '2026-07-31T00:00:00.000Z',
  budgetCents: 10_000,
  currency: 'USD',
  spendCents: 2_500,
  impressions: 4_000,
  clicks: 80,
  conversions: 4,
  leads: 12,
  channelCount: 2,
};

const socialChannel: CampaignChannelView = {
  id: 'channel-social',
  channelKind: 'social',
  channelRef: 'social:post-1',
  label: 'Social post',
  status: 'active',
  allocatedBudgetCents: 7_500,
  spendCents: 2_000,
  impressions: 3_000,
  clicks: 60,
  leads: 10,
};

const channels: CampaignChannelView[] = [
  socialChannel,
  {
    id: 'channel-ad',
    channelKind: 'ads',
    channelRef: 'ads:campaign-1',
    label: 'Paid campaign',
    status: 'scheduled',
    allocatedBudgetCents: 2_500,
    spendCents: 500,
    impressions: 1_000,
    clicks: 20,
    leads: 2,
  },
];

describe('marketing Svelte surfaces', () => {
  it('renders dashboard totals from public campaign props', () => {
    render(MarketingDashboard, {
      props: { campaigns: [campaign], locale: 'en-US' },
    });

    expect(screen.getByText('1 active')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('$25.00 spent')).toBeInTheDocument();
    expect(screen.getByText('of $100.00 budget')).toBeInTheDocument();
  });

  it('renders campaign rows and reports selection through its callback', async () => {
    const onSelect = vi.fn();
    render(CampaignList, {
      props: { campaigns: [campaign], locale: 'en-US', onSelect },
    });

    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Summer launch')).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    expect(onSelect).toHaveBeenCalledWith('campaign-1');
  });

  it('renders campaign details and generic channel references', () => {
    const detail: CampaignDetailView = {
      ...campaign,
      description: 'A cross-channel launch.',
    };
    render(CampaignDetail, {
      props: { campaign: detail, channels, locale: 'en-US' },
    });

    expect(
      screen.getByRole('heading', { name: 'Summer launch' }),
    ).toBeInTheDocument();
    expect(screen.getByText('A cross-channel launch.')).toBeInTheDocument();
    expect(screen.getByText('Social post')).toBeInTheDocument();
    expect(screen.getByText('social:post-1')).toBeInTheDocument();
  });

  it('renders channel mix percentages and cent-based spend', () => {
    render(ChannelMix, {
      props: { channels, currency: 'USD', locale: 'en-US' },
    });

    expect(
      screen.getByRole('heading', { name: 'Channel mix' }),
    ).toBeInTheDocument();
    expect(screen.getByText('$20.00 spent')).toBeInTheDocument();
    expect(screen.getByText('80% of mix')).toBeInTheDocument();
    expect(screen.getByText('$5.00 spent')).toBeInTheDocument();
    expect(screen.getByText('20% of mix')).toBeInTheDocument();
  });

  it('renders budget pacing state and formatted evidence', () => {
    const pacing: BudgetPacingView = {
      campaignId: campaign.id,
      currency: 'USD',
      budgetCents: 10_000,
      spendCents: 4_000,
      remainingCents: 6_000,
      expectedSpendCents: 3_500,
      varianceCents: 500,
      budgetFraction: 0.4,
      elapsedFraction: 0.35,
      status: 'on_track',
    };
    render(BudgetPacing, { props: { pacing, locale: 'en-US' } });

    expect(
      screen.getByRole('heading', { name: 'Budget pacing' }),
    ).toBeInTheDocument();
    expect(screen.getByText('On track')).toBeInTheDocument();
    expect(screen.getByText('$40.00 spent')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(screen.getByText('$60.00')).toBeInTheDocument();
  });
});

function snapshot(locale: 'en' | 'es', overrides: Record<string, string> = {}) {
  const messages = Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map(({ key, template }) => [key, template]),
  );
  return { locale, messages: { ...messages, ...overrides } };
}

const pacingFixture: BudgetPacingView = {
  campaignId: campaign.id,
  currency: 'USD',
  budgetCents: 10_000,
  spendCents: 4_000,
  remainingCents: 6_000,
  expectedSpendCents: 3_500,
  varianceCents: 500,
  budgetFraction: 0.4,
  elapsedFraction: 0.35,
  status: 'on_track',
};

describe('marketing localization contracts', () => {
  it('selects zero plurals from the live interface locale and formats numbers using the override', async () => {
    const dashboardCampaigns = [
      {
        ...campaign,
        status: 'draft',
        clicks: 0,
        conversions: 0,
        leads: 12_345,
      },
    ];
    const frenchNumber = new Intl.NumberFormat('fr-FR').format(12_345);
    const { container } = render(LocalizationHarness, {
      props: {
        initial: snapshot('en'),
        next: snapshot('es', {
          'marketing.count.clicks_one': 'Un clic ({count})',
          'marketing.count.clicks_other': '{count} clics',
        }),
        dashboardCampaigns,
        locale: 'fr-FR',
      },
    });

    const toggle = screen.getByRole('button', { name: 'Change locale' });
    for (const [active, conversions, clicks] of [
      ['0 active', '0 conversions', '0 clicks'],
      ['0 activas', '0 conversiones', '0 clics'],
      ['0 active', '0 conversions', '0 clicks'],
    ]) {
      for (const text of [active, conversions, clicks]) {
        expect(screen.getByText(text)).toBeInTheDocument();
      }
      const tiles = container.querySelectorAll(
        '.smrt-marketing-dashboard__tile',
      );
      expect(tiles[2]?.querySelector('dd')?.textContent).toBe(frenchNumber);
      await fireEvent.click(toggle);
    }
  });

  it('renders fallbacks for malformed locale settings and nonfinite metrics', () => {
    const invalid = {
      ...campaign,
      startAt: '2026-07-01T00:00:00.000Z',
      endAt: new Date(Number.NaN),
      impressions: 12_345,
      clicks: Number.NaN,
      conversions: Number.POSITIVE_INFINITY,
      leads: Number.POSITIVE_INFINITY,
      channelCount: Number.NaN,
    };
    const { container } = render(LocalizationHarness, {
      props: {
        initial: { ...snapshot('en'), locale: 'en_US' },
        campaign: invalid,
        dashboardCampaigns: [invalid],
        pacing: { ...pacingFixture, budgetFraction: Number.NaN },
      },
    });

    const row = screen.getByRole('row', { name: /Summer launch/ });
    const cells = within(row).getAllByRole('cell');
    expect(cells[2]?.textContent?.trim()).toBe('— – —');
    expect(cells[4]?.textContent?.trim()).toBe('—');
    const tiles = container.querySelectorAll('.smrt-marketing-dashboard__tile');
    expect(tiles[2]?.querySelector('dd')?.textContent).toBe('—');
    expect(tiles[3]?.querySelector('dd')?.textContent).toBe('—');
    const label = container.querySelector(
      '.smrt-budget-pacing__progress-label',
    );
    expect(label?.lastElementChild?.textContent?.trim()).toBe('—');
    expect(
      screen.getByRole('progressbar').getAttribute('aria-valuenow'),
    ).not.toBe('NaN');
    expect(container.textContent).not.toMatch(/NaN|∞/);
  });

  it('keeps empty schedules in the interface locale and respects context overrides', async () => {
    const unscheduled = { ...campaign, startAt: null, endAt: null };
    const view = render(LocalizationHarness, {
      props: {
        initial: snapshot('en'),
        next: snapshot('es'),
        campaign: unscheduled,
        locale: 'fr-CA',
      },
    });
    expect(screen.getAllByText('No fixed schedule')).toHaveLength(2);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Change locale' }),
    );
    expect(screen.getAllByText('Sin calendario fijo')).toHaveLength(2);
    view.unmount();

    render(LocalizationHarness, {
      props: {
        initial: snapshot('es', {
          'marketing.schedule.no_fixed_schedule': 'Sin fechas definidas',
        }),
        campaign: unscheduled,
        locale: 'en-US',
      },
    });
    expect(screen.getAllByText('Sin fechas definidas')).toHaveLength(2);
  });

  it.each([
    '2026-03-18T23:30:00',
    '+002026-03-18',
  ])('renders a UTC schedule for %s with the same output in every client time zone', (startAt) => {
    render(LocalizationHarness, {
      props: {
        initial: snapshot('en'),
        campaign: {
          ...campaign,
          startAt,
          endAt: '2026-02-30',
        },
      },
    });
    expect(screen.getAllByText('Mar 18, 2026 – —')).toHaveLength(2);
  });

  it('uses the localized stock channel term for its visible and accessible names', () => {
    render(LocalizationHarness, {
      props: {
        initial: snapshot('es'),
        channels: [
          {
            ...socialChannel,
            id: 'stock',
            channelKind: 'social_post',
            label: undefined,
          },
          {
            ...socialChannel,
            id: 'override',
            channelKind: 'social_post',
            label: 'Cliente / anuncio',
          },
          {
            ...socialChannel,
            id: 'custom',
            channelKind: 'Social_CUSTOM',
            label: undefined,
          },
        ],
      },
    });
    for (const label of [
      'Publicación social',
      'Cliente / anuncio',
      'Social_CUSTOM',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(
        screen.getByRole('progressbar', {
          name: `Proporción de gasto de ${label}`,
        }),
      ).toBeInTheDocument();
    }
  });

  it('allows hosts to reorder complete spend, budget and mix messages', () => {
    const { container } = render(LocalizationHarness, {
      props: {
        initial: snapshot('es', {
          'marketing.budget_pacing.spend_amount': 'Gasto del período: {amount}',
          'marketing.campaign_list.spend_of_budget':
            'Presupuesto {budget} frente a gasto {spent}',
          'marketing.channel_mix.spend_amount': 'Gasto del canal: {amount}',
          'marketing.channel_mix.mix_percentage':
            'Parte del canal: {percentage}',
          'marketing.marketing_dashboard.spend_amount': 'Gasto total: {amount}',
          'marketing.marketing_dashboard.budget_amount':
            'Presupuesto total: {amount}',
        }),
        campaign,
        dashboardCampaigns: [campaign],
        channels,
        pacing: pacingFixture,
        locale: 'en-US',
      },
    });

    for (const text of [
      'Gasto del período: $40.00',
      'Presupuesto $100.00 frente a gasto $25.00',
      'Gasto del canal: $20.00',
      'Parte del canal: 80%',
      'Gasto total: $25.00',
      'Presupuesto total: $100.00',
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(container.textContent).not.toContain('{amount}');
  });

  it('formats campaign totals and channel counts in their exact cells and tiles', () => {
    const withChannels = Object.freeze({ ...campaign, channelCount: 12_345 });
    const dashboardCampaigns = Array.from({ length: 12_345 }, (_, index) => ({
      ...campaign,
      id: String(index),
      status: 'draft',
      channelCount: index === 0 ? 12_345 : 0,
    }));
    const { container } = render(LocalizationHarness, {
      props: {
        initial: snapshot('en'),
        campaign: withChannels,
        dashboardCampaigns,
        locale: 'de-DE',
      },
    });
    const row = screen.getByRole('row', { name: /Summer launch/ });
    expect(within(row).getAllByRole('cell')[4]?.textContent?.trim()).toBe(
      '12.345',
    );
    const tiles = container.querySelectorAll('.smrt-marketing-dashboard__tile');
    expect(tiles[0]?.querySelectorAll('dd')[1]?.textContent?.trim()).toBe(
      '12.345 total',
    );
    expect(tiles[1]?.querySelector('dd')?.textContent?.trim()).toBe('12.345');
    expect(withChannels.channelCount).toBe(12_345);
  });
});
