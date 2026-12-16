import type { TransactionMoney } from './transaction-document.js';

export const transactionPrintRoute = '/m/[model]/[id]/print';
export type TransactionPaper = 'a4' | 'letter';

export function transactionPaper(
  name: string | null,
  locale: string,
): TransactionPaper {
  if (name === 'a4' || name === 'letter') return name;
  const region = new Intl.Locale(locale).maximize().region;
  return region === 'US' || region === 'CA' || region === 'MX'
    ? 'letter'
    : 'a4';
}

/** Preserve every stored minor unit, including amounts at the safe-integer limit. */
export function formatTransactionMoney(
  money: TransactionMoney,
  locale: string,
  currencyDisplay: 'code' | 'symbol' = 'code',
): string {
  const { amountMinor, currency, scale } = money;
  const amount = BigInt(amountMinor);
  const factor = 10n ** BigInt(scale);
  const whole = amount / factor;
  const remainder = amount % factor;
  const fraction = remainder < 0n ? -remainder : remainder;
  const formattedFraction = scale
    ? new Intl.NumberFormat(locale, {
        useGrouping: false,
        minimumIntegerDigits: scale,
      }).format(fraction)
    : '';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay,
    minimumFractionDigits: scale,
    maximumFractionDigits: scale,
  })
    .formatToParts(whole === 0n && amount < 0n ? -0 : whole)
    .map((part) => (part.type === 'fraction' ? formattedFraction : part.value))
    .join('');
}
