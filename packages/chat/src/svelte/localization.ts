import { formatLocalizedNumber } from '@happyvertical/smrt-ui/i18n';

/** Whole-message CLDR plural selection; unknown/missing categories use other. */
export function pluralKey(base: string, count: number, locale: string): string {
  const category = new Intl.PluralRules(locale).select(count);
  return `${base}_${category === 'one' ? 'one' : 'other'}`;
}

/** Display binary-scaled attachment sizes with locale-aware unit placement. */
export function formatAttachmentSize(bytes: number, locale: string): string {
  const unit =
    bytes < 1024 ? 'byte' : bytes < 1024 * 1024 ? 'kilobyte' : 'megabyte';
  const divisor =
    unit === 'byte' ? 1 : unit === 'kilobyte' ? 1024 : 1024 * 1024;
  return formatLocalizedNumber(bytes / divisor, {
    locale,
    options: {
      style: 'unit',
      unit,
      unitDisplay: 'short',
      ...(unit === 'byte'
        ? { maximumSignificantDigits: 17 }
        : { maximumFractionDigits: 1 }),
    },
  });
}
