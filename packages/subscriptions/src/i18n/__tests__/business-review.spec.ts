import { flushSync, mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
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
