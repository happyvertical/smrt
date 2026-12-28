<script lang="ts">
/**
 * DocumentLinesPanel - the lines of an invoice, estimate or wholesale order on
 * its record page (#6497). For an invoice it also marks it as sent, records
 * full or part payments and shows what is still owed. It writes only through
 * the model's own actions, which hold every rule.
 */
import type { RecipeScreensSource } from '@happyvertical/smrt-svelte/screens';
import {
  currencyMinorDigits,
  majorStringToMinorUnits,
  minorUnitsToMajorString,
} from '@happyvertical/smrt-svelte/screens';
import { CurrencyDisplay } from '@happyvertical/smrt-ui';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onDestroy, untrack } from 'svelte';
import type { DocumentLines } from '../../document-lines.js';
import { M } from '../i18n.js';

export interface Props {
  /** The record the page shows. */
  record: Readonly<Record<string, unknown>>;
  /** The record page's source; its `action` runs the model's actions. */
  source: Pick<RecipeScreensSource, 'action'>;
  /** Called after a change, so the page can show the new status and total. A
   * page that fails to do so never makes the change itself look failed. */
  onchanged?: () => void | Promise<void>;
}

const { record, source, onchanged }: Props = $props();
const { t } = useI18n();
const uid = $props.id();

type Row = {
  key: number;
  id?: string;
  description: string;
  quantity: string;
  price: string;
};
const METHODS = [
  'bank_transfer',
  'e_transfer',
  'cash',
  'credit_card',
  'check',
  'crypto',
  'other',
] as const;

let nextKey = 0;
let saved = $state.raw<DocumentLines | null>(null);
let rows = $state<Row[]>([]);
let loadFailed = $state(false);
let busy = $state(false);
let linesError = $state<string | null>(null);
let sentError = $state<string | null>(null);
let paymentError = $state<string | null>(null);
let recorded = $state(false);
let amount = $state('');
let method = $state<string>('bank_transfer');
let reference = $state('');
// One id per payment typed in: trying again after a lost answer is safe.
let operationId = crypto.randomUUID();

const recordId = $derived(String(record.id ?? ''));
const currency = $derived(saved?.currency ?? 'USD');
const digits = $derived(currencyMinorDigits(currency));
const toRows = (lines: DocumentLines) =>
  lines.lines.map(
    (line): Row => ({
      key: nextKey++,
      id: line.id,
      description: line.description,
      quantity: String(line.quantity),
      price:
        minorUnitsToMajorString(
          line.unitPrice,
          currencyMinorDigits(lines.currency),
        ) ?? '',
    }),
  );
const textOf = (list: readonly Row[]) =>
  JSON.stringify(
    list.map((row) => [row.id, row.description, row.quantity, row.price]),
  );
const changed = $derived(!!saved && textOf(rows) !== textOf(toRows(saved)));
const owed = $derived(saved?.owedMinor ?? 0);
// An invoice says what is owed. A draft is sent first, even one whose lines are
// already fixed; only then does it take a payment.
const canSend = $derived(
  saved?.owedMinor !== undefined &&
    saved.status === 'draft' &&
    saved.lines.length > 0,
);
const takesPayment = $derived(
  owed > 0 &&
    saved?.status !== 'draft' &&
    saved?.status !== 'cancelled' &&
    saved?.status !== 'written_off',
);

// Whose lines these are. An answer for a record the page has left, or an older
// answer to a question asked again since, changes nothing here.
let shownId: string | null = null;
let visit = 0;
let asked = 0;

function reset(): void {
  visit++;
  asked++;
  saved = null;
  rows = [];
  loadFailed = busy = recorded = false;
  linesError = sentError = paymentError = null;
  amount = reference = '';
  method = 'bank_transfer';
  operationId = crypto.randomUUID();
}

onDestroy(() => {
  visit++;
  asked++;
});

function show(lines: DocumentLines): void {
  asked++;
  saved = lines;
  rows = toRows(lines);
  amount =
    lines.owedMinor && lines.owedMinor > 0
      ? (minorUnitsToMajorString(
          lines.owedMinor,
          currencyMinorDigits(lines.currency),
        ) ?? '')
      : '';
}

async function load(): Promise<void> {
  const question = ++asked;
  loadFailed = false;
  try {
    const lines = (await source.action?.(
      recordId,
      'documentLines',
    )) as DocumentLines;
    // Keep what was typed while this was loading.
    if (question === asked && !changed) show(lines);
  } catch {
    if (question === asked) loadFailed = true;
  }
}

/**
 * Run one action on the record shown now. `done` runs only while the page still
 * shows it; the page is told either way, because the change was made.
 */
async function act(
  name: string,
  options: Record<string, unknown> | undefined,
  done: (result: unknown) => void | Promise<void>,
  failed: (why: string) => void,
): Promise<void> {
  const at = visit;
  const tell = onchanged;
  busy = true;
  try {
    const result = await source.action?.(recordId, name, options);
    if (at === visit) await done(result);
  } catch (cause) {
    if (at === visit) {
      failed(reason(cause));
      busy = false;
    }
    return;
  }
  try {
    await tell?.();
  } catch {
    // The page shows its own state; the change itself was made.
  }
  if (at === visit) busy = false;
}

$effect(() => {
  const id = recordId;
  // The record changed on the page itself, such as its status or currency.
  void record.status;
  void record.currency;
  untrack(() => {
    if (id !== shownId) reset();
    shownId = id;
    if (id && source.action && !changed) void load();
  });
});

/** The server's own plain reason, else its reference, else a general one. */
function reason(cause: unknown): string {
  const { publicMessage, requestId } = (cause ?? {}) as {
    publicMessage?: string;
    requestId?: string;
  };
  if (publicMessage) return publicMessage;
  return requestId
    ? t(M['commerce.document_lines.failed_reference'], { requestId })
    : t(M['commerce.document_lines.failed']);
}

function readRows(): { lines: object[] } | { error: string } {
  const lines: object[] = [];
  for (const [index, row] of rows.entries()) {
    const number = index + 1;
    const quantity = Number(row.quantity);
    const unitPrice = majorStringToMinorUnits(row.price, digits);
    if (!row.description.trim())
      return {
        error: t(M['commerce.document_lines.bad_description'], { number }),
      };
    if (!row.quantity.trim() || !Number.isFinite(quantity) || quantity <= 0)
      return {
        error: t(M['commerce.document_lines.bad_quantity'], { number }),
      };
    if (unitPrice === null || unitPrice < 0)
      return { error: t(M['commerce.document_lines.bad_price'], { number }) };
    lines.push({
      ...(row.id ? { id: row.id } : {}),
      description: row.description,
      quantity,
      unitPrice,
    });
  }
  return { lines };
}

async function saveLines(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (busy) return;
  const read = readRows();
  linesError = 'error' in read ? read.error : null;
  if ('error' in read) return;
  await act(
    'setDocumentLines',
    { lines: read.lines, revision: saved?.revision },
    (lines) => show(lines as DocumentLines),
    (why) => {
      linesError = why;
    },
  );
}

async function markSent(): Promise<void> {
  if (busy) return;
  sentError = null;
  await act('recordSent', undefined, load, (why) => {
    sentError = why;
  });
}

async function recordPayment(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (busy) return;
  recorded = false;
  paymentError = null;
  const amountMinor = majorStringToMinorUnits(amount, digits);
  if (amountMinor === null || amountMinor <= 0) {
    paymentError = t(M['commerce.document_lines.payment_bad_amount']);
    return;
  }
  await act(
    'recordPayment',
    { operationId, amountMinor, method, reference },
    () => {
      operationId = crypto.randomUUID();
      reference = '';
      recorded = true;
      return load();
    },
    (why) => {
      paymentError = why;
    },
  );
}
</script>

{#snippet money(minor: number)}
  <CurrencyDisplay amount={minor} {currency} unit="cents" />
{/snippet}

{#if source.action}
  <div class="smrt-document-lines-panel__root" data-smrt-component="DocumentLinesPanel">
    <h2>{t(M['commerce.document_lines.title'])}</h2>
    {#if recorded}<p role="status">{t(M['commerce.document_lines.recorded'])}</p>{/if}
    {#if loadFailed}
      <Alert variant="error">{t(M['commerce.document_lines.load_failed'])}</Alert>
      <Button variant="secondary" onclick={() => void load()}>{t(M['commerce.document_lines.retry'])}</Button>
    {:else if saved}
      {#if saved.editable}
        <Form onsubmit={saveLines} novalidate>
          {#if rows.length === 0}<p>{t(M['commerce.document_lines.empty'])}</p>{/if}
          {#each rows as row, index (row.key)}
            <div class="smrt-document-lines-panel__row" role="group" aria-label={`${t(M['commerce.document_lines.title'])} ${index + 1}`}>
              <FormGroup label={t(M['commerce.document_lines.item'])} id={`${uid}-item-${row.key}`}>
                <Input name="description" bind:value={row.description} />
              </FormGroup>
              <FormGroup label={t(M['commerce.document_lines.quantity'])} id={`${uid}-quantity-${row.key}`}>
                <Input name="quantity" inputmode="decimal" bind:value={row.quantity} />
              </FormGroup>
              <FormGroup label={`${t(M['commerce.document_lines.price'])} (${currency})`} id={`${uid}-price-${row.key}`}>
                <Input name="unitPrice" inputmode="decimal" bind:value={row.price} />
              </FormGroup>
              <Button
                variant="ghost"
                disabled={busy}
                onclick={() => {
                  rows = rows.filter((other) => other.key !== row.key);
                }}
              >{t(M['commerce.document_lines.remove'], { number: index + 1 })}</Button>
            </div>
          {/each}
          <div class="smrt-document-lines-panel__actions">
            <Button
              variant="secondary"
              disabled={busy}
              onclick={() => {
                rows = [...rows, { key: nextKey++, description: '', quantity: '1', price: '' }];
              }}
            >{t(M['commerce.document_lines.add'])}</Button>
            <Button type="submit" disabled={busy || !changed}>{t(M['commerce.document_lines.save'])}</Button>
          </div>
          {#if linesError}<Alert variant="error">{linesError}</Alert>{/if}
        </Form>
      {:else if saved.lines.length === 0}
        <p>{t(M['commerce.document_lines.empty'])}</p>
      {:else}
        <table>
          <thead>
            <tr>
              <th scope="col">{t(M['commerce.document_lines.item'])}</th>
              <th scope="col">{t(M['commerce.document_lines.quantity'])}</th>
              <th scope="col">{t(M['commerce.document_lines.price'])}</th>
              <th scope="col">{t(M['commerce.document_lines.amount'])}</th>
            </tr>
          </thead>
          <tbody>
            {#each saved.lines as line (line.id)}
              <tr>
                <td>{line.description}</td>
                <td>{line.quantity}</td>
                <td>{@render money(line.unitPrice)}</td>
                <td>{@render money(line.amountMinor)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}

      <dl>
        <div><dt>{t(M['commerce.document_lines.total'])}</dt><dd>{@render money(saved.totalMinor)}</dd></div>
        {#if saved.owedMinor !== undefined && !saved.editable}
          <div><dt>{t(M['commerce.document_lines.paid'])}</dt><dd>{@render money(saved.paidMinor ?? 0)}</dd></div>
          <div><dt>{t(M['commerce.document_lines.owed'])}</dt><dd><strong>{@render money(owed)}</strong></dd></div>
          {#if saved.heldMinor}
            <div><dt>{t(M['commerce.document_lines.held'])}</dt><dd>{@render money(saved.heldMinor)}</dd></div>
          {/if}
        {/if}
      </dl>
      {#if canSend}
        <div class="smrt-document-lines-panel__actions">
          <Button disabled={busy || changed} onclick={() => void markSent()}>{t(M['commerce.document_lines.mark_sent'])}</Button>
          <span>{t(M[changed ? 'commerce.document_lines.save_first' : 'commerce.document_lines.mark_sent_hint'])}</span>
        </div>
        {#if sentError}<Alert variant="error">{sentError}</Alert>{/if}
      {/if}

      {#if takesPayment}
        <Form onsubmit={recordPayment} novalidate aria-labelledby={`${uid}-payment`}>
          <h3 id={`${uid}-payment`}>{t(M['commerce.document_lines.payment'])}</h3>
          <div class="smrt-document-lines-panel__row">
            <FormGroup label={`${t(M['commerce.document_lines.payment_amount'])} (${currency})`} id={`${uid}-amount`}>
              <Input name="amount" inputmode="decimal" bind:value={amount} />
            </FormGroup>
            <FormGroup label={t(M['commerce.document_lines.payment_method'])} id={`${uid}-method`}>
              <Select name="method" bind:value={method}>
                {#each METHODS as option (option)}
                  <option value={option}>{t(M[`commerce.document_lines.method_${option}`])}</option>
                {/each}
              </Select>
            </FormGroup>
            <FormGroup label={t(M['commerce.document_lines.payment_reference'])} id={`${uid}-reference`}>
              <Input name="reference" bind:value={reference} />
            </FormGroup>
          </div>
          <div class="smrt-document-lines-panel__actions">
            <Button type="submit" disabled={busy}>{t(M['commerce.document_lines.payment_save'])}</Button>
          </div>
          {#if paymentError}<Alert variant="error">{paymentError}</Alert>{/if}
        </Form>
      {/if}
    {/if}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-document-lines-panel__root,
  .smrt-document-lines-panel__root form {
    display: grid;
    gap: var(--smrt-spacing-4);
    min-width: 0;
  }
  .smrt-document-lines-panel__root h2,
  .smrt-document-lines-panel__root h3,
  .smrt-document-lines-panel__root p,
  .smrt-document-lines-panel__root dl,
  .smrt-document-lines-panel__root dd {
    margin: 0;
  }
  .smrt-document-lines-panel__row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
    align-items: end;
    gap: var(--smrt-spacing-3);
  }
  .smrt-document-lines-panel__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-3);
  }
  .smrt-document-lines-panel__root table {
    inline-size: 100%;
  }
  .smrt-document-lines-panel__root :is(th, td) {
    padding: var(--smrt-spacing-2);
  }
  .smrt-document-lines-panel__root dl > div {
    display: flex;
    justify-content: space-between;
    gap: var(--smrt-spacing-3);
  }
}
@layer smrt.theme {
  .smrt-document-lines-panel__root table {
    border-collapse: collapse;
  }
  .smrt-document-lines-panel__root :is(th, td) {
    text-align: end;
  }
  .smrt-document-lines-panel__root :is(th, td):first-child {
    text-align: start;
  }
  .smrt-document-lines-panel__root h2 {
    font: var(--smrt-typography-title-medium-font);
  }
  .smrt-document-lines-panel__root h3 {
    font: var(--smrt-typography-title-small-font);
  }
  .smrt-document-lines-panel__root tr {
    border-block-end: var(--smrt-hairline);
  }
}
</style>
