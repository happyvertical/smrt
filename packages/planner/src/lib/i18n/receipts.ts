import { formatCommandReceipt } from '@happyvertical/smrt-core/cookbook/engine';
import type { PlannerTranslate } from './translate.js';

/** Presentation alone formats typed count/rate variables; canonical receipts stay intact. */
export function formatPlannerReceipt(
  receipt: { summary: string; summaryPresentation?: unknown },
  t: PlannerTranslate,
  locale: string,
): string {
  return formatCommandReceipt(receipt, (key, variables) => {
    const values = { ...variables };
    if (typeof values.count === 'number')
      values.count = new Intl.NumberFormat(locale).format(values.count);
    if (
      key === 'cookbook.receipts.settings.taxRate' &&
      typeof values.value === 'string' &&
      /^-?\d+(?:\.\d+)?%$/.test(values.value)
    ) {
      values.value = new Intl.NumberFormat(locale, {
        style: 'percent',
        maximumFractionDigits: 6,
      }).format(Number.parseFloat(values.value) / 100);
    }
    return t(key, values);
  });
}
