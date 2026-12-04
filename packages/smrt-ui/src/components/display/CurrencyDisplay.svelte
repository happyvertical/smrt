<script module lang="ts">
import { ISO_4217_MINOR_UNITS } from './currency-metadata.js';

interface NormalizedCurrency {
  code: string;
  minorUnitDigits: number | null;
}

function normalizeCurrencyCode(value: unknown): NormalizedCurrency | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^[A-Za-z]{3}$/.test(trimmed)) return null;
  const code = trimmed.toUpperCase();

  const minorUnitDigits = ISO_4217_MINOR_UNITS.get(code);
  return minorUnitDigits === undefined ? null : { code, minorUnitDigits };
}

function invalidCurrencyCode(value: string): string {
  const characters = Array.from(value.trim());

  let diagnostic = '';
  let consumed = 0;
  for (const character of characters) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) continue;
    const visibleCharacter =
      codePoint >= 0x20 && codePoint <= 0x7e
        ? character.replace(/[a-z]/g, (ascii) => ascii.toUpperCase())
        : `\\u{${codePoint.toString(16).toUpperCase()}}`;
    if (diagnostic.length + visibleCharacter.length > 12) break;
    diagnostic += visibleCharacter;
    consumed += 1;
  }

  return consumed < characters.length ? `${diagnostic}…` : diagnostic;
}

function isStringNumericLiteral(
  value: string,
): value is Intl.StringNumericLiteral {
  return /^(?:0|[1-9]\d*)\.\d+$/.test(value);
}

function exactMajorUnitValue(
  amount: number,
  minorUnitDigits: number,
): bigint | Intl.StringNumericLiteral | null {
  const absoluteAmount = Math.abs(amount);
  if (!Number.isSafeInteger(absoluteAmount)) return null;

  const minorUnits = BigInt(absoluteAmount);
  if (minorUnitDigits === 0) return minorUnits;

  const scale = 10n ** BigInt(minorUnitDigits);
  const exactValue = `${minorUnits / scale}.${(minorUnits % scale)
    .toString()
    .padStart(minorUnitDigits, '0')}`;
  return isStringNumericLiteral(exactValue) ? exactValue : null;
}
</script>

<script lang="ts">
import { M } from '../../i18n/strings.js';
import { useI18n } from '../../i18n/use-i18n.js';

/**
 * CurrencyDisplay - Formats and displays monetary values
 *
 * Displays formatted currency with configurable unit.
 * Use `unit="cents"` (default) when amount is in the currency's minor units,
 * or `unit="dollars"` when it is already in major units.
 * Accepts ISO 4217 currency codes, normalized by trimming whitespace and
 * uppercasing before locale formatting. Unsupported codes render an accessible
 * inline error instead of throwing during a collection render.
 */

/** Props for CurrencyDisplay component */
export interface Props {
  /** Amount value */
  amount: number;
  /** ISO 4217 currency code. Whitespace is trimmed and letters are uppercased. */
  currency?: string;
  /** Explicit formatting locale; otherwise follows the interface locale. */
  locale?: string;
  /** Whether amount is a safe integer of ISO minor units or a major-unit number */
  unit?: 'cents' | 'dollars';
  /** Show +/- sign for non-zero values */
  showSign?: boolean;
  /** Display size */
  size?: 'sm' | 'md' | 'lg';
  /** Highlight negative values in red */
  highlightNegative?: boolean;
  /** Highlight positive values in green */
  highlightPositive?: boolean;
  /** Optional CSS class */
  class?: string;
}

const {
  amount,
  currency = 'CAD',
  locale,
  unit = 'cents',
  showSign = false,
  size = 'md',
  highlightNegative = false,
  highlightPositive = false,
  class: className = '',
}: Props = $props();

const i18n = useI18n();
const { t } = i18n;

interface FormattedCurrency {
  text: string;
  invalid: boolean;
}

// Format amount using the platform's canonical currency formatter.
const formatted = $derived.by((): FormattedCurrency => {
  const normalizedCurrency = normalizeCurrencyCode(currency);
  if (!normalizedCurrency) {
    if (typeof currency !== 'string')
      return { text: t(M['ui.currency_display.non_string_code']), invalid: true };
    if (!currency.trim())
      return { text: t(M['ui.currency_display.empty_code']), invalid: true };
    return {
      text: t(M['ui.currency_display.invalid_code'], {
        code: invalidCurrencyCode(currency),
      }),
      invalid: true,
    };
  }

  const formatOptions: Intl.NumberFormatOptions = {
    style: 'currency',
    currency: normalizedCurrency.code,
    // CAD and USD retain their historical symbol display. Using the ISO code
    // for every other currency avoids ICU-dependent narrow-symbol differences
    // between server and browser runtimes.
    currencyDisplay:
      normalizedCurrency.code === 'CAD' || normalizedCurrency.code === 'USD'
        ? 'symbol'
        : 'code',
  };
  const displayDigits = normalizedCurrency.minorUnitDigits ?? 2;
  formatOptions.minimumFractionDigits = displayDigits;
  formatOptions.maximumFractionDigits = displayDigits;

  let formatter: Intl.NumberFormat;
  try {
    formatter = new Intl.NumberFormat(locale ?? i18n.locale, formatOptions);
  } catch {
    // Locale/settings errors must not misreport a valid currency as invalid.
    return { text: '–', invalid: false };
  }

  let majorAmount: number | bigint | Intl.StringNumericLiteral =
    Math.abs(amount);
  if (unit === 'cents') {
    if (normalizedCurrency.minorUnitDigits == null) {
      return {
        text: t(M['ui.currency_display.no_minor_unit'], {
          code: normalizedCurrency.code,
        }),
        invalid: true,
      };
    }
    const exactAmount = exactMajorUnitValue(
      amount,
      normalizedCurrency.minorUnitDigits,
    );
    if (exactAmount === null) {
      return {
        text: t(M['ui.currency_display.invalid_minor_unit_amount']),
        invalid: true,
      };
    }
    majorAmount = exactAmount;
  }
  let display = formatter.format(majorAmount);

  // Add sign if requested
  if (showSign && amount !== 0) {
    const sign = amount > 0 ? '+' : '-';
    display = sign + display;
  } else if (amount < 0) {
    display = `-${display}`;
  }

  return { text: display, invalid: false };
});

// Determine color class
const colorClass = $derived.by(() => {
  if (highlightNegative && amount < 0) return 'negative';
  if (highlightPositive && amount > 0) return 'positive';
  return '';
});
</script>

<span
  class="smrt-currency-display__root {className}"
  class:smrt-currency-display__sm={size === 'sm'}
  class:smrt-currency-display__lg={size === 'lg'}
  class:smrt-currency-display__negative={colorClass === 'negative'}
  class:smrt-currency-display__positive={colorClass === 'positive'}
  class:smrt-currency-display__invalid={formatted.invalid} data-smrt-component="CurrencyDisplay"
>
  {formatted.text}
</span>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-currency-display__root {
    white-space: nowrap;
  }
}

@layer smrt.theme {
  .smrt-currency-display__root {
    font-variant-numeric: tabular-nums;
  }
  .smrt-currency-display__root.smrt-currency-display__sm {
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
  }
  .smrt-currency-display__root.smrt-currency-display__lg {
    font-size: var(--smrt-typography-title-large-size, 1.25rem);
    font-weight: var(--smrt-typography-title-large-weight, 600);
  }
  .smrt-currency-display__root.smrt-currency-display__negative {
    color: var(--smrt-color-error);
  }
  .smrt-currency-display__root.smrt-currency-display__positive {
    color: var(--smrt-color-tertiary);
  }
  .smrt-currency-display__root.smrt-currency-display__invalid {
    color: var(--smrt-color-error);
  }
}

</style>
