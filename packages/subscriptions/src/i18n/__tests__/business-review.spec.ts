import { flushSync, mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import PlanPickerI18n from '../../svelte/__tests__/PlanPickerI18n.svelte';
import Harness from './BusinessReviewHarness.svelte';

const values = Object.freeze([
  0.0004,
  1.2345,
  99.9996,
  12345.6789012345,
  1.2345678901234567,
  1e-12,
  Number.MIN_VALUE,
]);
const parse = (text: string, locale: string) =>
  Number(
    text
      .trim()
      .replaceAll(locale === 'es' ? '.' : ',', '')
      .replace(',', '.'),
  );
it('retains full Number precision and locale grouping through en/es/en without rewriting quantities', async () => {
  const before = JSON.stringify(values);
  const app = mount(Harness, { target: document.body, props: { values } });
  try {
    flushSync();
    for (const locale of ['en', 'es', 'en']) {
      const rows = [
        ...document.querySelectorAll(
          '[data-smrt-component="CommercialOverview"] article',
        ),
      ];
      rows.forEach((row, i) => {
        [...row.querySelectorAll('dd')].slice(0, 3).forEach((dd) => {
          expect(parse(dd.textContent ?? '', locale)).toBe(values[i]);
        });
      });
      expect(rows[3].querySelector('dd')?.textContent).toContain(
        locale === 'en' ? '12,345.' : '12.345,',
      );
      expect(rows[0].querySelectorAll('dd')[3].textContent).toContain(
        locale === 'en' ? '19.99' : '19,99',
      );
      [
        ...document.querySelectorAll(
          '[data-smrt-component="UsageThresholds"] article',
        ),
      ].forEach((row, i) => {
        const pair = row.querySelector('span')?.textContent?.split(' / ') ?? [];
        expect(pair).toHaveLength(2);
        pair.forEach((value) => {
          expect(parse(value, locale)).toBe(values[i]);
        });
      });
      expect(JSON.stringify(values)).toBe(before);
      document.querySelector<HTMLButtonElement>('[data-switch]')?.click();
      await tick();
    }
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

it('changes only canonical billing interval captions across locale switches', async () => {
  const intervals = ['day', 'week', 'month', 'year', 'hour', 'host cycle'];
  const plans = intervals.map((billingInterval) => ({
    planKey: billingInterval,
    name: billingInterval,
    priceAmount: 1999,
    currency: 'USD',
    billingInterval,
    featureKeys: [],
  }));
  const flexible = {
    ...plans[4],
    planKey: 'flexible',
    pricingMode: 'pay_what_you_can' as const,
    minimumAmount: 500,
    suggestedAmount: 1200,
  };
  const selected: unknown[] = [];
  const app = mount(Harness, {
    target: document.body,
    props: {
      values: [],
      plans: [...plans, flexible],
      onSelect: (plan) => selected.push(plan),
    },
  });
  try {
    flushSync();
    const cards = [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[data-smrt-component="PlanPicker"] button',
      ),
    ];
    for (const locale of ['en', 'es', 'en']) {
      const expected =
        locale === 'es'
          ? ['día', 'semana', 'mes', 'año', 'hour', 'host cycle']
          : intervals;
      expect(
        cards
          .slice(0, plans.length)
          .map((card) =>
            card
              .querySelector('[data-smrt-part="value"] small')
              ?.textContent?.trim(),
          ),
      ).toEqual(expected.map((interval) => `/ ${interval}`));
      const format = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'USD',
      });
      const flexibleCaptions = [...cards[6].querySelectorAll('small')].map(
        (node) => node.textContent?.trim(),
      );
      expect(flexibleCaptions).toEqual(
        locale === 'es'
          ? [
              `Mínimo ${format.format(5)} / hour`,
              `Sugerido ${format.format(12)} / hour`,
            ]
          : [
              `Minimum ${format.format(5)} / hour`,
              `Suggested ${format.format(12)} / hour`,
            ],
      );
      expect(
        cards[4].querySelector('[data-smrt-part="value"]')?.textContent,
      ).toContain(format.format(19.99));
      cards[4].click();
      await tick();
      expect(selected.at(-1)).toBe(plans[4]);
      expect(cards[4].getAttribute('aria-pressed')).toBe('true');
      document.querySelector<HTMLButtonElement>('[data-switch]')?.click();
      await tick();
    }
    expect(
      plans.map(({ billingInterval, priceAmount }) => [
        billingInterval,
        priceAmount,
      ]),
    ).toEqual(intervals.map((interval) => [interval, 1999]));
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

it('uses active host overrides for each distinct rendered status and feature caption', async () => {
  const app = mount(Harness, {
    target: document.body,
    props: {
      values: [1],
      plans: [1, 2].map((count) => ({
        planKey: String(count),
        name: `Host plan ${count}`,
        priceAmount: 0,
        currency: 'USD',
        billingInterval: 'month',
        featureKeys: ['one', 'two'].slice(0, count),
      })),
      messages: {
        'subscriptions.status.ok': 'Host threshold OK',
        'subscriptions.status.none': 'Host summary none',
        'subscriptions.picker.features_one': '{count} host singular',
        'subscriptions.picker.features_other': '{count} host plural',
      },
    },
  });
  try {
    document.querySelector<HTMLButtonElement>('[data-switch]')?.click();
    await tick();
    expect(
      document
        .querySelector(
          '[data-smrt-component="CommercialOverview"] [data-smrt-part="indicator"]',
        )
        ?.textContent?.trim(),
    ).toBe('Host threshold OK');
    expect(
      document
        .querySelector(
          '[data-smrt-component="SubscriptionSummary"] dl > div:first-child dd',
        )
        ?.textContent?.trim(),
    ).toBe('Host summary none');
    expect(
      [
        ...document.querySelectorAll(
          '[data-smrt-component="PlanPicker"] [data-smrt-part="group"]',
        ),
      ].map((node) => node.textContent?.trim()),
    ).toEqual(['1 host singular', '2 host plural']);
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

it.each([
  'Host free',
  'Free',
  '',
])('preserves host %j at the mounted free plan value', async (label) => {
  const app = mount(PlanPickerI18n, {
    target: document.body,
    props: {
      locale: 'fr',
      messages: { 'subscriptions.picker.free': label },
      plans: [
        {
          planKey: 'free',
          name: 'Literal host name',
          description: 'Literal description',
          pricingMode: 'free',
          priceAmount: 0,
          currency: 'USD',
          billingInterval: 'custom interval',
        },
      ],
    },
  });
  try {
    flushSync();
    const card = document.querySelector(
      '[data-smrt-component="PlanPicker"] button',
    );
    expect(card?.querySelector('[data-smrt-part="title"]')?.textContent).toBe(
      'Literal host name',
    );
    expect(
      card?.querySelector('[data-smrt-part="description"]')?.textContent,
    ).toBe('Literal description');
    expect(
      card?.querySelector('[data-smrt-part="value"]')?.textContent?.trim(),
    ).toBe(label);
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});
