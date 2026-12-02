import { describe, expect, it } from 'vitest';
import {
  formatLocalizedDate,
  formatLocalizedMoney,
  formatLocalizedNumber,
} from '../format.js';

describe('request-local Intl formatting', () => {
  it('uses the active locale and honors a separate explicit formatting locale', () => {
    expect(formatLocalizedNumber(1234.5, { locale: 'es-ES' })).toBe('1234,5');
    expect(
      formatLocalizedNumber(1234.5, { locale: 'es-ES', formatLocale: 'en-US' }),
    ).toBe('1,234.5');
    expect(
      formatLocalizedNumber(0.25, {
        locale: 'es-ES',
        options: { style: 'percent' },
      }),
    ).toContain('25');
  });
  it('respects explicit date zone, locale and format options at a day boundary', () => {
    const instant = '2026-10-01T04:00:00Z';
    const options = {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    } as const;
    expect(
      formatLocalizedDate(instant, {
        locale: 'es-ES',
        timeZone: 'America/Edmonton',
        options,
      }),
    ).toBe('30/09/2026');
    expect(
      formatLocalizedDate(instant, {
        locale: 'es-ES',
        formatLocale: 'en-US',
        timeZone: 'Asia/Tokyo',
        options,
      }),
    ).toBe('10/01/2026');
  });
  it('formats integer ISO minor units with the explicit currency and exact decimal precision', () => {
    expect(
      formatLocalizedMoney(12345, { locale: 'es-ES', currency: 'EUR' }),
    ).toBe('123,45\u00a0€');
    expect(
      formatLocalizedMoney(12345, {
        locale: 'es-ES',
        formatLocale: 'en-US',
        currency: 'USD',
      }),
    ).toBe('$123.45');
    expect(
      formatLocalizedMoney(123, { locale: 'en-US', currency: 'JPY' }),
    ).toBe('¥123');
    expect(
      formatLocalizedMoney(12345, { locale: 'en-US', currency: 'KWD' }),
    ).toBe('KWD\u00a012.345');
    expect(
      formatLocalizedMoney(Number.MAX_SAFE_INTEGER, {
        locale: 'en-US',
        currency: 'USD',
      }),
    ).toBe('$90,071,992,547,409.91');
    expect(formatLocalizedMoney(-1, { locale: 'en-US', currency: 'USD' })).toBe(
      '-$0.01',
    );
  });
  it('returns the selected fallback for malformed values/settings without coercing input', () => {
    for (const value of [null, undefined, NaN, Infinity, '12', {}]) {
      expect(
        formatLocalizedNumber(value, { locale: 'es', fallback: 'missing' }),
      ).toBe('missing');
    }
    expect(formatLocalizedDate('not a date', { locale: 'es' })).toBe('–');
    expect(formatLocalizedDate('2026-02-30', { locale: 'es' })).toBe('–');
    expect(formatLocalizedDate(null, { locale: 'es' })).toBe('–');
    expect(
      formatLocalizedDate(0, { locale: 'es', timeZone: 'not/a-zone' }),
    ).toBe('–');
    expect(formatLocalizedNumber(1, { locale: 'bad_locale' })).toBe('–');
    for (const [value, currency] of [
      [1.5, 'CAD'],
      [Number.MAX_SAFE_INTEGER + 1, 'CAD'],
      [1, 'ZZZ'],
      [1, 'XAU'],
    ] as const) {
      expect(formatLocalizedMoney(value, { locale: 'es', currency })).toBe('–');
    }
  });
});
