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
        ...document.querySelectorAll<HTMLTableRowElement>(
          '[data-smrt-component="StockLevels"] tbody tr',
        ),
      ];
      rows.forEach((row, i) => {
        expect(parse(row.cells[3].textContent ?? '', locale)).toBe(values[i]);
        expect(parse(row.cells[4].textContent ?? '', locale)).toBe(
          values[i] === 99.9996 ? 100 : values[i],
        );
        expect(parse(row.cells[5].textContent ?? '', locale)).toBe(values[i]);
      });
      expect(rows[2].cells[6].textContent).not.toBe('—');
      expect(rows[3].cells[3].textContent).toContain(
        locale === 'en' ? '12,345.' : '12.345,',
      );
      [
        ...document.querySelectorAll<HTMLTableRowElement>(
          '[data-smrt-component="MovementHistory"] tbody tr',
        ),
      ].forEach((row, i) => {
        expect(parse(row.cells[5].textContent ?? '', locale)).toBe(values[i]);
      });
      expect(document.body.textContent).toContain('caller_reason');
      expect(JSON.stringify(values)).toBe(before);
      document.querySelector<HTMLButtonElement>('[data-switch]')?.click();
      await tick();
    }
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});
