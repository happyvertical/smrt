<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { ServiceEvidenceView } from './delivery-types.js';
import { M } from './i18n.js';
import { enumLabel } from './strings.js';

export interface Props {
  /** Service evidence entries showing participant charge and compensation details. */
  entries?: ServiceEvidenceView[];
}

let { entries = [] }: Props = $props();
const i18n = useI18n();
const { t } = i18n;

/**
 * Format a minor-units amount for display.
 *
 * Charge and compensation amounts are integer minor units (#2401), so the
 * scale has to be undone before `Intl.NumberFormat`, which expects major units.
 * The currency's own exponent is used rather than a hard-coded 100, so
 * zero-decimal currencies (JPY, KRW) are left alone. The margin below is a
 * subtraction of two integers, so it is exact and needs no tolerance.
 */
const money = (amount = 0, currency = 'USD') => {
  const format = new Intl.NumberFormat(i18n.locale, {
    style: 'currency',
    currency,
  });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amount / 10 ** digits);
};
/** Validate exact decimal text before passing it to Intl's decimal-string API. */
function isDecimal(value: string): value is Intl.StringNumericLiteral {
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value);
}

function duration(entry: ServiceEvidenceView): string {
  const hours =
    entry.durationSeconds == null
      ? entry.durationHours
      : entry.durationSeconds / 3600;
  if (
    hours == null ||
    hours === '' ||
    (typeof hours === 'number' && !Number.isFinite(hours))
  )
    return '—';
  let exact = String(hours);
  // Numeric seconds can stringify in exponent notation; expand its existing
  // decimal digits without adding precision or parsing decimal source text.
  const exponent = /^([+-]?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(exact);
  if (exponent && typeof hours === 'number') {
    const [, sign, whole, fraction = '', power] = exponent;
    const digits = whole + fraction;
    const point = whole.length + Number(power);
    exact =
      sign +
      (point <= 0
        ? `0.${'0'.repeat(-point)}${digits}`
        : point >= digits.length
          ? digits + '0'.repeat(point - digits.length)
          : `${digits.slice(0, point)}.${digits.slice(point)}`);
  }
  if (!isDecimal(exact)) return '—';
  const [whole, fraction = ''] = exact.split('.');
  const integer = BigInt(
    whole === '' || whole === '+' || whole === '-' ? `${whole}0` : whole,
  );
  const digits = new Intl.NumberFormat(i18n.locale, { useGrouping: false });
  const localizedFraction = [...fraction]
    .map((digit) => digits.format(Number(digit)))
    .join('');
  const decimal =
    new Intl.NumberFormat(i18n.locale)
      .formatToParts(1.1)
      .find((part) => part.type === 'decimal')?.value ?? '.';
  const number =
    new Intl.NumberFormat(i18n.locale).format(
      integer < 0n ? -integer : integer,
    ) + (fraction ? decimal + localizedFraction : '');
  // Intl supports at most 100 fraction digits for grammatical unit selection.
  // Numeric parts are replaced with the complete source text, so this never
  // caps displayed precision or converts the decimal string to a float.
  const parts = new Intl.NumberFormat(i18n.locale, {
    style: 'unit',
    unit: 'hour',
    maximumFractionDigits: Math.min(fraction.length, 100),
  }).formatToParts(exact);
  let inserted = false;
  return parts
    .map((part) => {
      if (['integer', 'group', 'decimal', 'fraction'].includes(part.type)) {
        if (inserted) return '';
        inserted = true;
        return number;
      }
      return part.value;
    })
    .join('');
}
</script>

<section
  class="smrt-service-evidence-list__root"
  aria-label={t(M['projects.service_evidence.aria'])} data-smrt-component="ServiceEvidenceList"
>
  {#each entries as entry (entry.id)}
    <article>
      <div>
        <strong>{entry.context}</strong>
        <small>
          {entry.participant} · {duration(entry)} · {enumLabel(t, entry.status)}
        </small>
      </div>
      <dl>
        <div>
          <dt>{t(M['projects.service_evidence.client'])}</dt>
          <dd>{money(entry.chargeAmount, entry.currency)}</dd>
        </div>
        <div>
          <dt>{t(M['projects.service_evidence.provider'])}</dt>
          <dd>{money(entry.compensationAmount, entry.currency)}</dd>
        </div>
        <div>
          <dt>{t(M['projects.service_evidence.margin'])}</dt>
          <dd>
            {money(
              (entry.chargeAmount ?? 0) - (entry.compensationAmount ?? 0),
              entry.currency,
            )}
          </dd>
        </div>
      </dl>
    </article>
  {/each}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-service-evidence-list__root article {
    align-items: center;
    display: grid;
    gap: var(--smrt-spacing-4);
    grid-template-columns: 1fr auto;
    padding: var(--smrt-spacing-4) var(--smrt-spacing-1);
  }
  .smrt-service-evidence-list__root article > div {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-service-evidence-list__root dl {
    display: flex;
    gap: var(--smrt-spacing-5);
    margin: 0;
  }
  .smrt-service-evidence-list__root dl div {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-service-evidence-list__root dd {
    margin: 0;
  }
  @media (max-width: 40rem) {
    .smrt-service-evidence-list__root article {
      grid-template-columns: 1fr;
    }
    .smrt-service-evidence-list__root dl {
      justify-content: space-between;
    }
  }
}

@layer smrt.theme {
  .smrt-service-evidence-list__root {
    border-top: var(--smrt-hairline);
  }
  .smrt-service-evidence-list__root article {
    border-bottom: var(--smrt-hairline);
  }
  .smrt-service-evidence-list__root small,
  .smrt-service-evidence-list__root dt {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-service-evidence-list__root dl div {
    text-align: right;
  }
  .smrt-service-evidence-list__root dt {
    font-size: var(--smrt-typography-label-medium-size);
  }
  .smrt-service-evidence-list__root dd {
    font-variant-numeric: tabular-nums;
  }
  @media (max-width: 40rem) {
    .smrt-service-evidence-list__root dl div {
      text-align: start;
    }
  }
}

</style>
