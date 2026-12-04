import { type ComponentProps, flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import { formatAnalyticsTimestamp } from '../../svelte/format.js';
import { messageCatalog } from '../catalog.js';
import Harness from './Round17Harness.svelte';

const stats = Object.freeze({
  todayPageviews: 12_345,
  todayUsers: 31,
  yesterdayPageviews: 11_111,
  yesterdayUsers: 23,
  trend: 'up' as const,
  trendPercent: 12.5,
});

function snapshot(locale: 'en' | 'es') {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map(({ key, template }) => [key, template]),
    ),
  };
}

let app: ReturnType<typeof mount> | undefined;
function render(props: ComponentProps<typeof Harness>) {
  app = mount(Harness, { target: document.body, props });
  flushSync();
}
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  document.body.replaceChildren();
});

function text(selector: string) {
  return document.querySelector(selector)?.textContent?.trim();
}

const eventDate = '.smrt-events-table__event-time';
const syncDate = '.smrt-property-info__row:last-child dd';

it('keeps each populated view usable when the context locale is malformed', () => {
  render({
    initial: { ...snapshot('es'), locale: 'es_ES' },
    timestamp: '2026-03-18T23:30:00Z',
    stats,
  });
  expect(text('[data-smrt-component="AnalyticsSummary"]')).toContain(
    'Visitas a páginas hoy',
  );
  expect(text('.smrt-stat-card__value')).toBe('—');
  expect(text(eventDate)).toBe('2026-03-18T23:30:00Z');
  expect(text(syncDate)).toBe('Nunca');
  expect(text('.smrt-events-table__event-name')).toBe('host_event');
  expect(text('.smrt-events-table__event-page')).toBe('/host?raw=value');
  expect(
    document
      .querySelector('.smrt-events-table__event-client')
      ?.getAttribute('title'),
  ).toBe('host-client-opaque');
  expect(document.body.textContent).toContain('provider-custom');
  expect(document.body.textContent).toContain('G-RAW');
  expect(document.body.textContent).toContain('example.test');
  expect(document.body.textContent).not.toMatch(/NaN|∞/);
});

it('preserves raw event and localized sync fallbacks on an invalid display zone', () => {
  render({
    initial: snapshot('es'),
    timestamp: '2026-03-18T23:30:00Z',
    timeZone: 'Invalid/Zone',
  });
  expect(text(eventDate)).toBe('2026-03-18T23:30:00Z');
  expect(text(syncDate)).toBe('Nunca');
  expect(text('.smrt-events-table__status-pill')).toBe('Desconocido');
});

it.each([
  ['2026-03-18T23:30:00', 'UTC', '2026-03-18T23:30:00Z'],
  ['2026-03-18 23:30:00', 'UTC', '2026-03-18T23:30:00Z'],
  ['2026-03-18T23:30:00-04:00', 'UTC', '2026-03-19T03:30:00Z'],
  ['2026-03-18T23:30:00Z', 'Asia/Tokyo', '2026-03-18T23:30:00Z'],
])('formats %s in %s without using the runtime zone', (timestamp, timeZone, utc) => {
  render({ initial: snapshot('en'), timestamp, timeZone, stats });
  const expected = new Date(utc).toLocaleString('en', { timeZone });
  expect(text(eventDate)).toBe(expected);
  expect(text(syncDate)).toBe(expected);
  expect(text('.smrt-stat-card__value')).toBe('12,345');
});

it('preserves invalid event timestamp text and the localized missing sync state', () => {
  render({ initial: snapshot('es'), timestamp: 'host/unparsed-value' });
  expect(text(eventDate)).toBe('host/unparsed-value');
  expect(text(syncDate)).toBe('Nunca');
});

it('names equal up and down values differently and localizes flat and new activity', async () => {
  render({ initial: snapshot('en'), next: snapshot('es'), showTrends: true });

  function names() {
    return [
      ...document.querySelectorAll(
        '[data-smrt-component="TrendBadge"][role="img"]',
      ),
    ].map((badge) => badge.getAttribute('aria-label'));
  }

  expect(names()).toEqual([
    'Increased by 12.5%',
    'Decreased by 12.5%',
    'Stable (0%)',
    'New activity',
  ]);
  expect(
    [...document.querySelectorAll('.smrt-trend-badge__percent')].map(
      (label) => label.textContent,
    ),
  ).toEqual(['12.5%', '12.5%', '0%', 'new']);
  document.querySelector('button')?.click();
  await tick();
  const percent = new Intl.NumberFormat('es', { style: 'percent' });
  expect(names()).toEqual([
    `Aumentó un ${new Intl.NumberFormat('es', { style: 'percent', maximumFractionDigits: 2 }).format(0.125)}`,
    `Disminuyó un ${new Intl.NumberFormat('es', { style: 'percent', maximumFractionDigits: 2 }).format(0.125)}`,
    `Estable (${percent.format(0)})`,
    'Nueva actividad',
  ]);
});

it('preserves valid Date and epoch values in the report time zone', () => {
  const values = [
    new Date('2026-03-18T23:30:00Z'),
    Date.parse('2026-03-18T23:30:00Z'),
    0,
  ];
  for (const value of values) {
    expect(formatAnalyticsTimestamp(value, 'en', 'Asia/Tokyo', 'missing')).toBe(
      new Date(value).toLocaleString('en', { timeZone: 'Asia/Tokyo' }),
    );
  }
});

it('guards nonfinite metrics for an otherwise valid formatting locale', () => {
  render({
    initial: snapshot('en'),
    stats: {
      ...stats,
      todayPageviews: Number.NaN,
      trendPercent: Number.POSITIVE_INFINITY,
    },
  });
  expect(text('.smrt-stat-card__value')).toBe('—');
  expect(text('.smrt-trend-badge__percent')).toBe('—');
  expect(document.body.textContent).not.toMatch(/NaN|∞/);
});
