<script lang="ts">
import { CurrencyDisplay } from '@happyvertical/smrt-ui/display';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { FormGroup, Input } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { onMount, tick } from 'svelte';
import { applyAction, enhance, type SubmitFunction } from '$app/forms';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import WorkbookDesignerProgress from '../../lib/components/WorkbookDesignerProgress.svelte';
import { M } from '../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';
import WorkbookFields from './workbook-fields.svelte';
import WorkbookQuestions from './workbook-questions.svelte';

let { data, form }: PageProps = $props();
const i18n = useI18n();
const { t } = i18n;
type Work = 'inspect' | 'preview' | 'buyers' | 'features' | 'import';
let working = $state<Work | null>(null);
let mappingForm = $state<HTMLFormElement>();
let applyForm = $state<HTMLFormElement>();
let reviewCard = $state<HTMLElement>();
let problem = $state<HTMLElement>();
let stopped = $state(false);
let importPercent = $state<number | null>(null);
const applying = $derived(working === 'import');
const values = $derived(form?.values ?? data.values);
const review = $derived(
  form?.review ??
    (!data.upload && !data.refreshing ? data.saved?.review : undefined),
);
const openingOn = $derived(form?.values?.openingOn ?? data.saved?.openingOn);
const reviewingSaved = $derived(
  !data.upload && !data.refreshing && !!data.saved,
);
const questions = $derived(form?.review ? form.questions : null);
const canSave = $derived(!!form?.review && !!form.canSave && !!form.digest);
const fileName = $derived(data.upload?.filename ?? data.saved?.filename);
const receipt = $derived(reviewingSaved ? data.saved?.receipt : null);
const number = $derived(
  new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 6 }),
);
// A sheet's day is a calendar day, whatever the time zone.
function day(value: string) {
  const at = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(at.getTime())
    ? value
    : new Intl.DateTimeFormat(i18n.locale, {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(at);
}
const common = $derived([
  {
    key: 'quantity',
    label: t(M['cookbook.workbook.quantity']),
    required: true,
  },
  {
    key: 'unit',
    label: t(M['cookbook.workbook.unit']),
    question: t(M['cookbook.workbook.unit_question']),
    required: true,
    alternative: t(M['cookbook.workbook.fixed_value']),
  },
  { key: 'productKey', label: t(M['cookbook.workbook.productKey']) },
  { key: 'sku', label: t(M['cookbook.workbook.sku']) },
]);
const openingFields = $derived([
  { key: 'product', label: t(M['cookbook.workbook.product']), required: true },
  ...common,
  { key: 'rowKey', label: t(M['cookbook.workbook.rowKey']) },
  {
    key: 'location',
    label: t(M['cookbook.workbook.location']),
    question: t(M['cookbook.workbook.location_question']),
    required: true,
    alternative: t(M['cookbook.workbook.fixed_value']),
  },
]);
const salesFields = $derived([
  {
    key: 'product',
    label: t(M['cookbook.workbook.product']),
    question: t(M['cookbook.workbook.sale_product_hint']),
  },
  ...common,
  {
    key: 'rowKey',
    label: t(M['cookbook.workbook.sale_row_key']),
    question: t(M['cookbook.workbook.sale_row_key_hint']),
  },
  { key: 'date', label: t(M['cookbook.workbook.date']), required: true },
  {
    key: 'unitPrice',
    label: t(M['cookbook.workbook.unitPrice']),
    required: true,
  },
  { key: 'lineTotal', label: t(M['cookbook.workbook.lineTotal']) },
  {
    key: 'currency',
    label: t(M['cookbook.workbook.currency']),
    question: t(M['cookbook.workbook.currency_question']),
    required: true,
    alternative: t(M['cookbook.workbook.fixed_value']),
  },
  {
    key: 'transaction',
    label: t(M['cookbook.workbook.transaction']),
    question: t(M['cookbook.workbook.transaction_hint']),
    required: true,
    alternative: t(M['cookbook.workbook.one_row_one_sale']),
  },
  { key: 'counterparty', label: t(M['cookbook.workbook.counterparty']) },
  { key: 'location', label: t(M['cookbook.workbook.sale_location']) },
]);
const regions = $derived(
  (data.upload?.regions ?? []).map((region) => ({
    key: region.key,
    label: t(M['cookbook.workbook.region'], {
      sheet: region.sheet,
      row: region.headerRow,
    }),
    columns: region.columns.map(({ column, header }) => ({
      value: String(column),
      header,
      label: [t(M['cookbook.workbook.column'], { column }), header]
        .filter(Boolean)
        .join(' · '),
    })),
  })),
);

const failure = $derived(
  form?.message
    ? form.message
    : form?.invalidFile
      ? t(M['cookbook.workbook.upload_invalid'])
      : form?.tooLarge
        ? t(M['cookbook.workbook.file_limit'], {
            size: data.maxWorkbookBytes / (1024 * 1024),
          })
        : form?.missingRole
          ? t(M['cookbook.workbook.select_roles'])
          : form?.reviewFailed
            ? t(M['cookbook.workbook.review_failed'])
            : form?.applyFailed
              ? t(M['cookbook.workbook.apply_failed'])
              : form?.mustFinishSetup
                ? t(M['cookbook.workbook.finish_saved_setup'])
                : data.expired || form?.expired
                  ? t(M['cookbook.workbook.expired'])
                  : stopped
                    ? t(M['cookbook.workbook.connection_lost'])
                    : data.importFailure && !working
                      ? (data.importFailure.message ??
                        t(M['cookbook.workbook.apply_failed']))
                      : null,
);
const importRows = $derived(
  (review?.summary.openingRows ?? 0) + (review?.summary.saleLines ?? 0),
);

/** Runs one of the page's actions in place, saying what is happening and how it ended. */
function submit(kind: Work): SubmitFunction {
  return ({ cancel }) => {
    if (working) return cancel();
    working = kind;
    stopped = false;
    return async ({ result, update }) => {
      if (result.type === 'error') {
        // The computer slept or the app restarted: keep what was entered.
        stopped = true;
        working = null;
      } else {
        await update({ reset: false });
        // Importing goes on from the saved review to applying it.
        if (kind !== 'import' || result.type !== 'redirect') working = null;
      }
      await tick();
      (failure ? problem : reviewCard)?.focus({ preventScroll: false });
    };
  };
}

/**
 * One press of Import: save exactly the reviewed plan, then apply that saved
 * plan. The server checks the reviewed digest at both steps, so a plan that
 * changed in between stops here for another look.
 */
const importReviewed: SubmitFunction = ({ cancel }) => {
  if (working) return cancel();
  working = 'import';
  stopped = false;
  return async ({ result }) => {
    if (result.type === 'redirect') {
      await goto(result.location, { invalidateAll: true });
      await tick();
      if (applyForm && data.saved?.canApply) {
        working = null;
        applyForm.requestSubmit();
        return;
      }
    } else if (result.type === 'error') stopped = true;
    else await applyAction(result);
    working = null;
    await tick();
    (failure ? problem : reviewCard)?.focus();
  };
};
/**
 * Follow an import that outlives its request. The progress answer comes from
 * memory, so it stays quick while the database is busy with the import.
 */
async function follow(proposalId: string) {
  let misses = 0;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const response = await fetch(
      '/workbook/progress?' + new URLSearchParams({ proposal: proposalId }),
    ).catch(() => null);
    if (!response?.ok) {
      if (++misses < 5) continue;
      stopped = true;
      return;
    }
    const run = await response.json();
    importPercent = run.total
      ? Math.min(99, Math.floor((run.done * 100) / run.total))
      : 0;
    if (run.state === 'done')
      return goto(
        '/workbook?' + new URLSearchParams({ proposal: run.proposalId }),
        { invalidateAll: true },
      );
    if (run.state === 'failed') {
      const { status, message, recovery } = run.failure;
      return applyAction({
        type: 'failure',
        status,
        location: location.href,
        data: {
          ...(message ? { message } : { applyFailed: true }),
          showSavedImports: status === 409,
          recoveryHref: recovery
            ? '/workbook?' + new URLSearchParams({ proposal: recovery })
            : null,
        },
      });
    }
  }
}

const applySaved: SubmitFunction = ({ cancel, formData }) => {
  if (working) return cancel();
  working = 'import';
  stopped = false;
  importPercent = null;
  formData.set(
    'waiting',
    t(M['cookbook.workbook.still_importing'], { percent: '{percent}' }),
  );
  return async ({ result }) => {
    if (result.type === 'redirect')
      await goto(result.location, { invalidateAll: true });
    else if (result.type === 'error') stopped = true;
    else if (result.type === 'success' && result.data?.running) {
      importPercent = 0;
      await follow((result.data.running as { proposalId: string }).proposalId);
    } else await applyAction(result);
    working = null;
    await tick();
    (failure ? problem : reviewCard)?.focus();
  };
};

/** Add what the import needs, then check the same rows again. */
const addFeatures: SubmitFunction = ({ cancel }) => {
  if (working) return cancel();
  working = 'features';
  stopped = false;
  return async ({ result }) => {
    if (result.type === 'redirect')
      await goto(result.location, { invalidateAll: true });
    else if (result.type === 'error') stopped = true;
    else await applyAction(result);
    working = null;
    await tick();
    if (result.type === 'redirect' && mappingForm?.matches(':valid'))
      mappingForm.requestSubmit();
    else (failure ? problem : reviewCard)?.focus();
  };
};

const submitMapping: SubmitFunction = (input) =>
  submit(input.action.search.includes('/buyers') ? 'buyers' : 'preview')(input);

// When every needed column is already matched, show the result at once instead
// of asking for a second look at the same choices. Previewing saves nothing.
onMount(async () => {
  await tick();
  const matched: Record<string, string> = values;
  if (
    !data.upload ||
    form ||
    !(matched['opening.region'] || matched['sales.region'])
  )
    return;
  if (mappingForm?.matches(':valid')) mappingForm.requestSubmit();
});

function post(
  name: 'inspect' | 'preview' | 'save' | 'apply' | 'buyers' | 'features',
) {
  const query = new URLSearchParams(page.url.search);
  for (const key of query.keys()) if (key.startsWith('/')) query.delete(key);
  return '/workbook?' + (query.size ? query + '&' : '') + '/' + name;
}
</script>

<svelte:head><title>{t(M['cookbook.workbook.title'])}</title></svelte:head>

<main class="workbook" data-smrt-component="WorkbookDesignerImport" aria-busy={applying}>
  <div class="actions">
    <Button href={data.backHref} variant="ghost">{t(M[data.backHref === '/onboarding' ? 'cookbook.workbook.back_setup' : 'cookbook.workbook.back_operations'])}</Button>
    {#if data.upload || data.saved}<Button href="/workbook" variant="ghost">{t(M['cookbook.workbook.upload_another'])}</Button>{/if}
  </div>
  <h1>{t(M[data.initialSetup ? 'cookbook.onboarding.workbook_title' : 'cookbook.workbook.title'])}</h1>

  {#if failure}
    <div bind:this={problem} tabindex="-1" class="problem">
      <Alert variant="error">
        {failure}
        {#if form?.recoveryHref ?? data.importFailure?.recoveryHref}<a href={form?.recoveryHref ?? data.importFailure?.recoveryHref}>{t(M['cookbook.workbook.open_receipt'])}</a>{/if}
        {#if form?.showSavedImports}<a href="/workbook#saved-imports">{t(M['cookbook.workbook.previous'])}</a>{/if}
      </Alert>
    </div>
  {/if}

  {#if data.upload || reviewingSaved}
    <WorkbookDesignerProgress typed={!data.designed} filename={fileName} stage={receipt ? 'proving' : reviewingSaved ? 'loading' : review ? 'checking' : 'binding'}
      complete={!!receipt?.verified} failed={!!receipt && !receipt.verified} busy={!!working}
      details={review ? {
        checking: review.summary.saleLines ? t(M['cookbook.workbook.sale_rows'], { count: review.summary.saleLines }) : t(M['cookbook.workbook.opening_rows'], { count: review.summary.openingRows }),
        ...(receipt && { proving: t(M[receipt.verified ? 'cookbook.designer.receipt_verified' : 'cookbook.designer.receipt_mismatch']) }),
      } : {}}
    />
  {/if}
  {#if data.upload?.priorHref}
    <Card padding="sm"><section class="review">
      <p>{t(M['cookbook.workbook.prior_import'])}</p>
      <Button href={data.upload.priorHref} variant="secondary">{t(M['cookbook.workbook.open_saved_import'])}</Button>
    </section></Card>
  {/if}
  {#if !data.upload && !reviewingSaved}
    <p>{t(M[data.initialSetup ? 'cookbook.onboarding.workbook_intro' : 'cookbook.workbook.upload_description'])}</p>
    <form method="POST" enctype="multipart/form-data" action={post('inspect')} class="upload" use:enhance={submit('inspect')}>
      <FormGroup label={t(M['cookbook.workbook.file'])} required>
        <Input name="workbook" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required interaction={false} />
      </FormGroup>
      <Button type="submit" loading={working === 'inspect'}>{t(M[data.initialSetup ? 'cookbook.onboarding.inspect' : 'cookbook.workbook.inspect'])}</Button>
    </form>
  {/if}

  {#if working === 'preview' && !review}
    <p role="status" class="working">{t(M['cookbook.workbook.checking'])}</p>
  {/if}

  {#snippet nextStep()}
    {#if reviewingSaved && !data.setupComplete}
      <p>{t(M['cookbook.workbook.finish_saved_setup'])}</p>
      <Button href={data.onboardingHref}>{t(M['cookbook.workbook.continue_setup'])}</Button>
    {:else if reviewingSaved && (data.saved?.canApply || data.saved?.canReconfirm)}
      <p>{t(M[data.saved.canApply ? 'cookbook.workbook.confirm_help' : 'cookbook.workbook.reconfirm_help'])}</p>
      <form method="POST" action={post('apply')} bind:this={applyForm} use:enhance={applySaved}>
        <input type="hidden" name="digest" value={data.saved.digest} />
        <Button type="submit" loading={applying}>{t(M['cookbook.workbook.approve'], { count: importRows })}</Button>
      </form>
    {:else if reviewingSaved && data.refreshHref}
      <p>{t(M[data.saved?.refreshReason === 'counterparty' ? 'cookbook.workbook.refresh_counterparties' : 'cookbook.workbook.review_changed'])}</p>
      <Button href={data.refreshHref}>{t(M[data.saved?.refreshReason === 'counterparty' ? 'cookbook.workbook.reupload_original' : 'cookbook.workbook.refresh'])}</Button>
    {:else if form?.replayedHref}
      <p>{t(M['cookbook.workbook.replayed'])}</p>
      <Button href={form.replayedHref}>{t(M['cookbook.workbook.open_saved_import'])}</Button>
    {:else if canSave}
      <p>{t(M[data.setupComplete ? 'cookbook.workbook.confirm_help' : 'cookbook.workbook.finish_saved_setup'])}</p>
      <form method="POST" action={post('save')} use:enhance={data.setupComplete ? importReviewed : submit('import')}>
        {#each Object.entries(values) as [name, value] (name)}
          <input type="hidden" {name} {value} />
        {/each}
        <input type="hidden" name="digest" value={form?.digest} />
        <Button type="submit" loading={applying}>{data.setupComplete ? t(M['cookbook.workbook.approve'], { count: importRows }) : t(M['cookbook.workbook.save_review'])}</Button>
      </form>
    {:else if data.setupComplete && form?.missing?.length}
      <p>{t(M['cookbook.workbook.missing_features'], { features: form.missing.map(({ label }) => label).join(', ') })}</p>
      <form method="POST" action={post('features')} use:enhance={addFeatures}>
        <Button type="submit" loading={working === 'features'}>{t(M['cookbook.workbook.add_features'])}</Button>
      </form>
    {:else if data.setupComplete && form?.allowed === false}
      <p>{t(M['cookbook.workbook.settings_changed'])}</p>
      <Button href="/operations/review">{t(M['cookbook.workbook.review_settings'])}</Button>
    {:else if form?.review && form.allowed}
      <p>{t(M[questions && !form.ready && importRows ? 'cookbook.workbook.answer_first' : 'cookbook.workbook.nothing_left'])}</p>
    {:else}
      <p>{t(M['cookbook.workbook.apply_prerequisite'])}</p>
      <Button href={data.onboardingHref}>{t(M[data.setupComplete ? 'cookbook.workbook.open_cookbook' : 'cookbook.workbook.continue_setup'])}</Button>
    {/if}
  {/snippet}

  {#snippet afterImport()}
    {#if data.canOpenRecords}
      <p role="status">{t(M['cookbook.workbook.applied_help'])}</p>
      <div class="actions">
        {#if review?.summary.openingRows}<Button href="/m/inventory/StockLevel">{t(M['cookbook.workbook.view_stock'])}</Button>{/if}
        {#if review?.summary.saleLines}<Button href="/historical-sales" variant={review.summary.openingRows ? 'secondary' : 'primary'}>{t(M['cookbook.workbook.view_sales'])}</Button>{/if}
        {#if data.refreshHref}<Button href={data.refreshHref} variant="ghost">{t(M['cookbook.workbook.refresh'])}</Button>{/if}
      </div>
    {:else}
      <p role="status">{t(M['cookbook.workbook.finish_applied_setup'])}</p>
      <Button href={data.onboardingHref}>{t(M['cookbook.workbook.continue_setup'])}</Button>
    {/if}
  {/snippet}

  {#if review}
    <div bind:this={reviewCard} tabindex="-1" class="review-card">
    <Card padding="md"><section class="review">
      <h2>{t(M[data.saved?.applied && reviewingSaved ? 'cookbook.workbook.imported' : canSave || reviewingSaved ? 'cookbook.workbook.review' : 'cookbook.workbook.review_open'])}</h2>
      <div class="next">
        {#if reviewingSaved && data.saved?.applied}{@render afterImport()}{:else}{@render nextStep()}{/if}
      </div>
      {#if applying}<p role="status" class="working">{importPercent === null ? t(M['cookbook.workbook.importing']) : t(M['cookbook.workbook.still_importing'], { percent: importPercent })}</p>{/if}
      {#if questions}
        <form method="POST" action={post('preview')} class="questions" aria-label={t(M['cookbook.workbook.questions'])} use:enhance={submit('preview')}>
          {#each Object.entries(values) as [name, value] (name)}
            <input type="hidden" {name} {value} />
          {/each}
          {#key form?.digest}<WorkbookQuestions {questions} {day} />{/key}
          <Button type="submit" variant={canSave ? 'secondary' : 'primary'} loading={working === 'preview'}>{t(M['cookbook.workbook.save_answers'])}</Button>
        </form>
      {/if}
      <ul>
        <li>{t(M['cookbook.workbook.products_new'], { count: review.newProducts })}{review.newProducts ? ` · ${review.newProductNames.join(', ')}${review.newProducts > review.newProductNames.length ? ' …' : ''}` : ''}</li>
        {#if review.linkedProducts}<li>{t(M['cookbook.workbook.products_linked'], { count: review.linkedProducts })}</li>{/if}
      </ul>
      {#if review.leftOutRows}
        <details open={!receipt}>
          <summary>{t(M['cookbook.workbook.left_out'], { count: review.leftOutRows })}</summary>
          <ul>{#each review.leftOut as rows (JSON.stringify([rows.sheet, rows.reason, rows.from]))}
            <li>{t(M[rows.from === rows.to ? 'cookbook.workbook.left_out_row' : 'cookbook.workbook.left_out_range'], { sheet: rows.sheet, from: rows.from, to: rows.to })}: {t(M[`cookbook.workbook.left_${rows.reason}`])}{rows.text ? ` (${rows.text})` : ''}</li>
          {/each}</ul>
        </details>
      {/if}
      {#if review.recountsChanged || review.recountsSame}
        <h3>{t(M['cookbook.workbook.recounts'], { count: review.recountsChanged })}</h3>
        <p>{t(M['cookbook.workbook.recounts_help'])}</p>
        {#if review.recounts.length}<div class="tablewrap"><table aria-label={t(M['cookbook.workbook.recounts'], { count: review.recountsChanged })}>
          <thead><tr>
            <th scope="col">{t(M['cookbook.designer.rows'])}</th><th scope="col">{t(M['cookbook.workbook.product'])}</th><th scope="col">{t(M['cookbook.workbook.location'])}</th><th scope="col">{t(M['cookbook.workbook.count_now'])}</th><th scope="col">{t(M['cookbook.workbook.count_new'])}</th><th scope="col">{t(M['cookbook.workbook.unit'])}</th>
          </tr></thead>
          <tbody>{#each review.recounts as row (row.row)}
            <tr><td>{row.row}</td><td>{row.product}</td><td>{row.location}</td><td>{number.format(row.before)}</td><td>{number.format(row.after)}</td><td>{row.unit}</td></tr>
          {/each}</tbody>
        </table></div>{/if}
        {#if review.recountsChanged > review.recounts.length}<p>{t(M['cookbook.workbook.and_more'], { count: review.recountsChanged - review.recounts.length })}</p>{/if}
        {#if review.recountsSame}<p>{t(M['cookbook.workbook.recounts_same'], { count: review.recountsSame })}</p>{/if}
      {/if}
      {#if review.summary.openingRows}
        <h3>{t(M['cookbook.workbook.opening_rows'], { count: review.summary.openingRows })}</h3>
        {#if review.zeroOpeningRows}<p>{t(M['cookbook.workbook.zero_opening'], { count: review.zeroOpeningRows })}</p>{/if}
        {#if openingOn}<p>{t(M['cookbook.workbook.opening_date'])}: {day(openingOn)}</p>{/if}
        {#if review.summary.openingRows > review.stockSample.length}<ul>
          {#each review.opening as row (JSON.stringify([row.location, row.unit]))}
            <li>{t(M['cookbook.workbook.stock_total'], { location: row.location, quantity: number.format(row.quantity), unit: row.unit })}</li>
          {/each}
        </ul>{/if}
        <details open={!receipt}>
          <summary>{t(M['cookbook.workbook.sample_stock'])}</summary>
          <div class="tablewrap"><table aria-label={t(M['cookbook.workbook.sample_stock'])}>
            <thead><tr>
              <th scope="col">{t(M['cookbook.designer.rows'])}</th><th scope="col">{t(M['cookbook.workbook.product'])}</th><th scope="col">{t(M['cookbook.workbook.quantity'])}</th><th scope="col">{t(M['cookbook.workbook.unit'])}</th><th scope="col">{t(M['cookbook.workbook.location'])}</th>
            </tr></thead>
            <tbody>{#each review.stockSample as row (row.row)}
              <tr><td>{row.row}</td><td>{row.product}</td><td>{number.format(row.quantity)}</td><td>{row.unit}</td><td>{row.location}</td></tr>
            {/each}</tbody>
          </table></div>
        </details>
      {/if}
      {#if review.summary.saleLines}
        <h3>{t(M['cookbook.workbook.sale_rows'], { count: review.summary.saleLines })}</h3>
        <p>{t(M['cookbook.workbook.sales_effect'])}</p>
        {#if review.dates[0] && review.dates[1]}<p>{day(review.dates[0])} – {day(review.dates[1])}</p>{/if}
        {#if review.groupBy && 'mode' in review.groupBy && review.groupBy.mode === 'buyer-date'}
          <p>{t(M['cookbook.workbook.grouped_buyers'], { buyers: review.groupBy.buyers.join(', ') })}</p>
        {:else}
          <p>{t(M[review.groupBy && 'mode' in review.groupBy ? 'cookbook.workbook.rows_as_sales' : 'cookbook.workbook.group_by_column'])}</p>
        {/if}
        <ul>
          {#each review.sales as sale (sale.currency)}
            <li><CurrencyDisplay amount={sale.amountMinor} currency={sale.currency} unit="cents" /> · {t(M['cookbook.workbook.sale_count'], { count: sale.saleCount })}</li>
          {/each}
        </ul>
        <details open={!receipt}>
          <summary>{t(M['cookbook.workbook.sample_sales'])}</summary>
          <div class="tablewrap"><table aria-label={t(M['cookbook.workbook.sample_sales'])}>
            <thead><tr>
              <th scope="col">{t(M['cookbook.designer.rows'])}</th><th scope="col">{t(M['cookbook.workbook.date'])}</th><th scope="col">{t(M['cookbook.workbook.product'])}</th><th scope="col">{t(M['cookbook.workbook.quantity'])}</th><th scope="col">{t(M['cookbook.workbook.unit'])}</th><th scope="col">{t(M['cookbook.workbook.line_total'])}</th>
            </tr></thead>
            <tbody>{#each review.salesSample as row (row.row)}
              <tr><td>{row.row}</td><td>{day(row.date)}</td><td>{row.product}</td><td>{number.format(row.quantity)}</td><td>{row.unit}</td><td><CurrencyDisplay amount={row.amountMinor} currency={row.currency} unit="cents" /></td></tr>
            {/each}</tbody>
          </table></div>
        </details>
      {/if}
      {#if reviewingSaved && data.saved?.applied}
        {#if receipt}
          <section class="receipt">
            <h3>{t(M['cookbook.designer.receipt'])}</h3>
            <p role={receipt.verified ? undefined : 'alert'}>{t(M[receipt.verified ? 'cookbook.designer.receipt_verified' : 'cookbook.designer.receipt_mismatch'])}</p>
            <ul>
              <li>{t(M['cookbook.designer.receipt_products'], {count: receipt.products})}</li>
              <li>{t(M['cookbook.designer.receipt_openings'], {count: receipt.openings})}</li>
              {#if receipt.corrections}<li>{t(M['cookbook.workbook.receipt_corrections'], {count: receipt.corrections})}</li>{/if}
              <li>{t(M['cookbook.designer.receipt_sales'], {count: receipt.sales, rows: receipt.salesRows})}</li>
            </ul>
            {#if receipt.salesTotals.length}
              <h4>{t(M['cookbook.designer.receipt_totals'])}</h4>
              <ul>{#each receipt.salesTotals as sale (sale.currency)}<li><CurrencyDisplay amount={sale.amountMinor} currency={sale.currency} unit="cents" /></li>{/each}</ul>
            {/if}
          </section>
        {/if}
      {/if}
    </section></Card>
    </div>
  {/if}

  {#if data.upload}
    {#if regions.length}
      <details class="matching" open={!review && working !== 'preview'}>
        <summary>{t(M['cookbook.workbook.matching'])}</summary>
        <p>{t(M['cookbook.workbook.mapping_hint'])}</p>
        <form method="POST" action={post('preview')} class="mapping" bind:this={mappingForm} use:enhance={submitMapping}>
          <WorkbookFields role="opening" label={t(M['cookbook.workbook.opening'])} {regions} fields={openingFields} {values} />
          <WorkbookFields role="sales" label={t(M['cookbook.workbook.sales'])} {regions} fields={salesFields} {values} buyers={form?.buyerChoices} loadBuyersHref={post('buyers')} />
          <div class="actions"><Button type="submit" variant={review ? 'secondary' : 'primary'} loading={working === 'preview'}>{t(M[review ? 'cookbook.workbook.preview_again' : 'cookbook.workbook.preview'])}</Button></div>
        </form>
      </details>
    {:else}
      <p>{t(M['cookbook.workbook.region_empty'])}</p>
    {/if}
  {/if}
  {#if data.refreshing && data.detailHref}<Button href={data.detailHref} variant="ghost">{t(M['cookbook.workbook.reopen'])}</Button>{/if}
  {#if data.listing && !data.initialSetup}
    <section id="saved-imports" aria-labelledby="saved-imports-heading">
      <h2 id="saved-imports-heading">{t(M['cookbook.workbook.previous'])}</h2>
      {#if data.previous.length}
        <ul>
          {#each data.previous as item (item.href)}
            <li><a href={item.href}>{item.label}</a> · {t(M[item.applied ? 'cookbook.workbook.list_imported' : 'cookbook.workbook.list_waiting'])}</li>
          {/each}
        </ul>
        {#if data.olderHref}<a href={data.olderHref}>{t(M['cookbook.workbook.older'])}</a>{/if}
      {:else}
        <p>{t(M['cookbook.workbook.previous_empty'])}</p>
      {/if}
    </section>
  {/if}
</main>

<style>
  .workbook { display: grid; gap: var(--smrt-spacing-4); margin: var(--smrt-spacing-4); max-inline-size: 64rem; }
  .workbook h1, .workbook h2, .workbook h3, .workbook p { margin: 0; }
  .problem:focus, .review-card:focus { outline: none; }
  .next { display: grid; justify-items: start; gap: var(--smrt-spacing-2); padding-block-end: var(--smrt-spacing-3); border-block-end: var(--smrt-hairline); inline-size: 100%; }
  .working { color: var(--smrt-color-on-surface-variant); }
  .matching > summary { cursor: pointer; font-weight: 600; padding-block: var(--smrt-spacing-2); }
  .matching > p { margin-block-end: var(--smrt-spacing-3); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-3); }
  .mapping, .review, .upload { display: grid; gap: var(--smrt-spacing-3); justify-items: start; }
  .mapping { justify-items: stretch; }
  .review { min-inline-size: 0; }
  .questions { display: grid; gap: var(--smrt-spacing-3); justify-items: start; inline-size: 100%; min-inline-size: 0; }
  .review details { max-inline-size: 100%; }
  .receipt { display: grid; gap: var(--smrt-spacing-2); }
  .receipt h4, .receipt ul { margin: 0; }
  .tablewrap { max-inline-size: 100%; overflow-x: auto; border: var(--smrt-card-border, var(--smrt-hairline)); border-radius: var(--smrt-panel-radius, var(--smrt-radius-medium)); }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: var(--smrt-table-cell-padding-block) var(--smrt-spacing-3); text-align: start; vertical-align: top; border-block-end: var(--smrt-hairline); }
  th { white-space: nowrap; color: var(--smrt-color-on-surface-variant); font-size: var(--smrt-typography-body-small-size); }
  tbody tr:last-child td { border-block-end: 0; }
</style>
