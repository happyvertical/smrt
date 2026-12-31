<script lang="ts">
import { CurrencyDisplay } from '@happyvertical/smrt-ui/display';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../lib/i18n/cookbook.js';
import type { ActionData } from './$types';

type Questions = NonNullable<NonNullable<ActionData>['questions']>;
type Option = Questions['products'][number]['options'][number];

let {
  questions,
  day,
}: { questions: Questions; day: (value: string) => string } = $props();
const { t, locale } = useI18n();
const number = $derived(
  new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }),
);
let picked = $state<string>();
const choice = $derived(picked ?? questions.repeatChoice);
const listed = $derived(questions.repeats.length === questions.repeatCount);

/** Everything that tells two products with one name apart. */
function optionLabel({ product, code, unit, stock }: Option) {
  const details = [
    code && t(M['cookbook.workbook.option_code'], { code }),
    unit,
    stock !== undefined &&
      t(M['cookbook.workbook.option_stock'], { stock: number.format(stock) }),
  ].filter(Boolean);
  return details.length ? `${product} · ${details.join(' · ')}` : product;
}
</script>

{#each questions.problems as problem (problem)}<p role="alert">{problem}</p>{/each}

{#each questions.products as question (question.id)}
  <fieldset>
    <legend>{t(M['cookbook.workbook.which_product'])}</legend>
    <p>{t(M[`cookbook.workbook.question_${question.reason}`], { product: question.product, unit: question.unit, code: question.code ?? '' })}</p>
    <p class="source">{t(M['cookbook.workbook.question_rows'], {
      role: t(M[question.role === 'stock' ? 'cookbook.workbook.opening' : 'cookbook.workbook.sales']),
      rows: question.rows.join(', ') + (question.rowCount > question.rows.length ? ' …' : ''),
    })}</p>
    {#each question.options as option (option.value)}
      {#if option.otherUnit}
        <p class="source">{t(M['cookbook.workbook.option_other_unit'], { label: optionLabel(option) })}</p>
      {:else}
        <label><input type="radio" name={'answer.product.' + question.id} value={option.value} checked={question.answer === option.value} /> {t(M['cookbook.workbook.option_link'], { label: optionLabel(option) })}</label>
      {/if}
    {/each}
    <label><input type="radio" name={'answer.product.' + question.id} value="new" checked={question.answer === 'new'} /> {t(M['cookbook.workbook.option_new'])}</label>
    <label><input type="radio" name={'answer.product.' + question.id} value="skip" checked={question.answer === 'skip'} /> {t(M['cookbook.workbook.option_skip'])}</label>
  </fieldset>
{/each}
{#if questions.productCount > 3}
  <fieldset>
    <legend>{t(M['cookbook.workbook.all_products'])}</legend>
    {#if questions.productCount > questions.products.length}<p>{t(M['cookbook.workbook.and_more'], { count: questions.productCount - questions.products.length })}</p>{/if}
    <label><input type="radio" name="answer.product.*" value="new" /> {t(M['cookbook.workbook.option_new'])}</label>
    <label><input type="radio" name="answer.product.*" value="skip" /> {t(M['cookbook.workbook.option_skip'])}</label>
  </fieldset>
{/if}

{#each questions.locations as question (question.name)}
  <fieldset>
    <legend>{t(M['cookbook.workbook.location'])}</legend>
    <p>{t(M['cookbook.workbook.location_name'], { name: question.name, products: question.products.join(', ') + (question.productCount > question.products.length ? ' …' : '') })}</p>
    {#each question.options as option (option.value)}
      <label><input type="radio" name={'answer.location.' + question.name} value={option.value} checked={question.answer === option.value} /> {t(M['cookbook.workbook.location_same'], { name: option.name })}</label>
    {/each}
    <label><input type="radio" name={'answer.location.' + question.name} value="new" checked={question.answer === 'new'} /> {t(M['cookbook.workbook.location_new'])}</label>
  </fieldset>
{/each}

{#if questions.repeatCount}
  <fieldset>
    <legend>{t(M['cookbook.workbook.repeats'], { count: questions.repeatCount })}</legend>
    <p>{t(M['cookbook.workbook.repeats_help'])}</p>
    <input type="hidden" name="answer.repeatsFor" value={questions.repeatsFor} />
    {#each ['leave', 'add', ...(listed ? ['choose'] : [])] as const as value (value)}
      <label><input type="radio" name="answer.repeats" {value} required checked={choice === value} onchange={() => (picked = value)} /> {t(M[`cookbook.workbook.repeats_${value}` as keyof typeof M])}</label>
    {/each}
    <div class="tablewrap"><table aria-label={t(M['cookbook.workbook.repeats'], { count: questions.repeatCount })}>
      <thead><tr>
        <th scope="col">{t(M['cookbook.designer.rows'])}</th><th scope="col">{t(M['cookbook.workbook.date'])}</th><th scope="col">{t(M['cookbook.workbook.product'])}</th><th scope="col">{t(M['cookbook.workbook.quantity'])}</th><th scope="col">{t(M['cookbook.workbook.line_total'])}</th><th scope="col">{t(M['cookbook.workbook.repeats_why'])}</th>
      </tr></thead>
      <tbody>{#each questions.repeats as sale (sale.row)}
        <tr>
          <td>{#if choice === 'choose'}<label><input type="checkbox" name="answer.repeat" value={sale.row} checked={questions.repeatRows.includes(sale.row)} aria-label={t(M['cookbook.workbook.repeats_add_row'], { row: sale.row })} /> {sale.row}</label>{:else}{sale.row}{/if}</td>
          <td>{day(sale.date)}</td><td>{sale.product}</td><td>{number.format(sale.quantity)}</td>
          <td><CurrencyDisplay amount={sale.amountMinor} currency={sale.currency} unit="cents" /></td>
          <td>{t(M[`cookbook.workbook.repeats_${sale.reason}`])}{sale.filename ? ', ' + t(M['cookbook.workbook.repeats_file'], { filename: sale.filename }) : ''}</td>
        </tr>
      {/each}</tbody>
    </table></div>
    {#if !listed}<p>{t(M['cookbook.workbook.and_more'], { count: questions.repeatCount - questions.repeats.length })}</p>{/if}
  </fieldset>
{/if}

<style>
  fieldset { display: grid; min-inline-size: 0; gap: var(--smrt-spacing-2); padding: var(--smrt-spacing-3); border: var(--smrt-card-border, var(--smrt-hairline)); border-radius: var(--smrt-panel-radius, var(--smrt-radius-medium)); }
  legend { font-weight: 600; padding-inline: var(--smrt-spacing-2); }
  p { margin: 0; overflow-wrap: anywhere; }
  .source { color: var(--smrt-color-on-surface-variant); }
  [role='alert'] { color: var(--smrt-color-error); }
  .tablewrap { max-inline-size: 100%; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: var(--smrt-table-cell-padding-block) var(--smrt-spacing-3); text-align: start; vertical-align: top; border-block-end: var(--smrt-hairline); }
</style>
