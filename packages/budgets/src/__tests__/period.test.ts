import { describe, expect, it } from 'vitest';
import { canonicalRevision, computeRevisionHash } from '../hash.js';
import { assertPeriod, isCalendarDate, windowFor } from '../period.js';

const recurring = (interval: string, startsOn: string) =>
  ({ periodKind: 'recurring', interval, startsOn, endsOn: '' }) as never;

describe('windowFor', () => {
  it('bounds a one-off window and leaves open ends open', () => {
    const terms = {
      periodKind: 'one_off',
      interval: '',
      startsOn: '2026-01-10',
      endsOn: '2026-01-20',
    } as never;
    expect(windowFor(terms, '2026-01-09').inPeriod).toBe(false);
    expect(windowFor(terms, '2026-01-10').inPeriod).toBe(true);
    expect(windowFor(terms, '2026-01-20').inPeriod).toBe(true);
    expect(windowFor(terms, '2026-01-21').inPeriod).toBe(false);
    const open = windowFor(
      {
        periodKind: 'one_off',
        interval: '',
        startsOn: '',
        endsOn: '',
      } as never,
      '2030-01-01',
    );
    expect(open).toEqual({ inPeriod: true, from: '', to: '' });
  });

  it('counts monthly windows from the start date, clamping short months', () => {
    expect(windowFor(recurring('month', '2026-01-31'), '2026-03-15')).toEqual({
      inPeriod: true,
      from: '2026-02-28',
      to: '2026-03-30',
    });
    expect(windowFor(recurring('month', '2026-10-01'), '2026-11-05')).toEqual({
      inPeriod: true,
      from: '2026-11-01',
      to: '2026-11-30',
    });
  });

  it('handles day, week, quarter and year', () => {
    expect(
      windowFor(recurring('day', '2026-10-01'), '2026-10-04'),
    ).toMatchObject({
      from: '2026-10-04',
      to: '2026-10-04',
    });
    expect(
      windowFor(recurring('week', '2026-10-01'), '2026-10-09'),
    ).toMatchObject({
      from: '2026-10-08',
      to: '2026-10-14',
    });
    expect(
      windowFor(recurring('quarter', '2026-01-01'), '2026-08-01'),
    ).toMatchObject({
      from: '2026-07-01',
      to: '2026-09-30',
    });
    expect(
      windowFor(recurring('year', '2026-03-01'), '2028-02-28'),
    ).toMatchObject({
      from: '2027-03-01',
      to: '2028-02-29',
    });
  });

  it('is out of period before a recurring start', () => {
    expect(
      windowFor(recurring('month', '2026-10-01'), '2026-09-30').inPeriod,
    ).toBe(false);
  });
});

describe('assertPeriod', () => {
  it('accepts valid shapes and refuses inconsistent ones', () => {
    expect(() => assertPeriod(recurring('month', '2026-10-01'))).not.toThrow();
    expect(() =>
      assertPeriod({
        periodKind: 'one_off',
        interval: '',
        startsOn: '',
        endsOn: '',
      }),
    ).not.toThrow();
    expect(() => assertPeriod(recurring('', '2026-10-01'))).toThrow();
    expect(() => assertPeriod(recurring('month', ''))).toThrow();
    expect(() =>
      assertPeriod({
        periodKind: 'one_off',
        interval: 'month',
        startsOn: '',
        endsOn: '',
      } as never),
    ).toThrow();
    expect(() =>
      assertPeriod({
        periodKind: 'one_off',
        interval: '',
        startsOn: '2026-02-30',
        endsOn: '',
      }),
    ).toThrow();
    expect(isCalendarDate('2026-02-28')).toBe(true);
    expect(isCalendarDate('2026-2-8')).toBe(false);
  });
});

describe('revision hash', () => {
  const base = {
    tenantId: 't',
    budgetId: 'b',
    revision: 1,
    metaType: '@x:Y',
    metaId: 'y1',
    currency: 'USD',
    plannedMinor: 100,
    capMinor: 0,
    periodKind: 'one_off',
    interval: '',
    startsOn: '',
    endsOn: '',
  };

  it('is stable and changes with every term', async () => {
    const hash = await computeRevisionHash(base);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await computeRevisionHash({ ...base })).toBe(hash);
    for (const change of [
      { plannedMinor: 101 },
      { capMinor: 200 },
      { currency: 'CAD' },
      { revision: 2 },
      { metaId: 'y2' },
      { tenantId: 'u' },
      { startsOn: '2026-01-01' },
      { budgetId: 'c' },
    ]) {
      expect(await computeRevisionHash({ ...base, ...change })).not.toBe(hash);
    }
  });

  it('cannot be forged by moving a delimiter between fields', () => {
    expect(
      canonicalRevision({ ...base, metaType: 'a|b', metaId: 'c' }),
    ).not.toBe(canonicalRevision({ ...base, metaType: 'a', metaId: 'b|c' }));
  });
});
