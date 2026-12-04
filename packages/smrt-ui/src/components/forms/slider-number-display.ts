import { formatLocalizedNumber } from '../../i18n/format.js';

/** Format the actual control value without rounding distinct steps together. */
export function formatSliderNumber(value: number, locale: string): string {
  return formatLocalizedNumber(value, {
    locale,
    options: {
      maximumSignificantDigits: 21,
      notation: String(value).includes('e') ? 'scientific' : 'standard',
    },
  });
}
