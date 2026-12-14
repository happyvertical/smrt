<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { goto } from '$app/navigation';
import { M } from '../../i18n/messages.js';
import { ApiError, api } from '../ui/api.js';
import { createLocalizedFields, type FormValues } from '../ui/fields.js';
import { modelHref } from '../ui/menu.js';
import { formatMoney, inputToMinor } from '../ui/money.js';
import type { ModelInfo, RecordRow, SalePosting } from '../ui/types.js';
import FieldInput from './FieldInput.svelte';

let {
  posting,
  models,
  inventory,
  references,
}: {
  posting: SalePosting;
  models: Record<string, ModelInfo>;
  inventory: { records: RecordRow[]; truncated: boolean };
  references: Record<string, RecordRow[]>;
} = $props();

const i18n = useI18n();
const t = i18n.t;
const { fieldSpec, formFields, serializeForm } = $derived(
  createLocalizedFields(t, i18n.locale),
);
const uid = $props.id();
const saleFields = $derived(
  Object.fromEntries(
    Object.entries(models[posting.sale.model].fields).filter(
      ([name]) => name !== posting.sale.request && name !== posting.sale.gross,
    ),
  ),
);
const specs = $derived(
  formFields({ fields: saleFields }).filter(
    (spec) => !saleFields[spec.name].calculated,
  ),
);
const lineFields = $derived(models[posting.line.model].fields);
const product = $derived(
  fieldSpec(posting.line.product, lineFields[posting.line.product]),
);
const quantity = $derived(
  fieldSpec(posting.line.quantity, lineFields[posting.line.quantity]),
);
const price = $derived(
  fieldSpec(posting.line.unitPrice, lineFields[posting.line.unitPrice]),
);
const money = $derived(price.money);

interface Item {
  key: number;
  product: string;
  quantity: number;
  unitPrice: string;
}
function item(key: number): Item {
  return { key, product: '', quantity: 1, unitPrice: '' };
}

type PostedItem = Omit<Item, 'key' | 'unitPrice'> & { unitPrice: number };
interface Submission {
  id: string;
  data: Record<string, unknown>;
  lines: PostedItem[];
}

let nextKey = 2;
let items = $state<Item[]>([item(1)]);
let values = $state<FormValues>({});
let errors = $state<Record<string, string>>({});
let problem = $state('');
let submitting = $state(false);
let uncertain = $state.raw<Submission | null>(null);
const disabled = $derived(submitting || uncertain !== null);
const lines = $derived(
  items.map(({ product, quantity, unitPrice }) => ({
    product,
    quantity,
    unitPrice: inputToMinor(unitPrice, money?.scale),
  })),
);
const total = $derived(
  lines.reduce(
    (sum, line) =>
      line.quantity > 0 && line.unitPrice !== null && line.unitPrice > 0
        ? sum + line.quantity * line.unitPrice
        : sum,
    0,
  ),
);

function validLine(line: (typeof lines)[number]): line is PostedItem {
  return (
    Boolean(line.product) &&
    Number.isSafeInteger(line.quantity) &&
    line.quantity > 0 &&
    line.unitPrice !== null &&
    Number.isSafeInteger(line.unitPrice) &&
    line.unitPrice > 0
  );
}

async function post(event: SubmitEvent) {
  event.preventDefault();
  if (submitting) return;
  problem = '';
  let submission = uncertain;
  if (!submission) {
    const serialized = serializeForm(saleFields, values);
    errors = serialized.errors;
    if (Object.keys(errors).length) {
      problem = t(M['app_shell.record_form.fix_the_highlighted_fields']);
      return;
    }
    if (!lines.every(validLine) || !Number.isSafeInteger(total)) {
      problem = t(M['app_shell.sale.invalid']);
      return;
    }
    submission = {
      id: crypto.randomUUID(),
      data: serialized.data,
      lines: $state.snapshot(lines),
    };
  }
  submitting = true;
  uncertain = submission;
  try {
    const { data } = await api<{ id: string }>('/api/shell/sales', {
      method: 'POST',
      body: submission,
      target: null,
    });
    if (data?.id !== submission.id) {
      problem = t(M['app_shell.sale.retry']);
      return;
    }
    await goto(
      `${modelHref(posting.sale.model)}/${encodeURIComponent(data.id)}`,
      { invalidateAll: true },
    );
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 409
    ) {
      uncertain = null;
      problem = error.message;
    } else {
      problem = t(M['app_shell.sale.retry']);
    }
  } finally {
    submitting = false;
  }
}
</script>

{#if inventory.records.length === 0}
  <p class="smrt-app-shell__muted" role="status">{t(M['app_shell.sale.no_stock'])}</p>
  <a class="smrt-app-shell__link" href={`${modelHref(posting.sale.model)}/new?items=later`}>{t(M['app_shell.sale.add_later'])}</a>
{:else}
  <form onsubmit={post} novalidate data-smrt-component="ComposeSale">
    {#if inventory.truncated}
      <p class="smrt-app-shell__muted">{t(M['app_shell.sale.stock_limit'], { count: inventory.records.length })}</p>
    {/if}
    {#each specs as spec (spec.name)}
      <FieldInput
        id={`${uid}-${spec.name}`}
        {spec}
        bind:value={values[spec.name]}
        error={errors[spec.name]}
        options={spec.ref ? references[spec.ref] : undefined}
        refModel={spec.ref ? models[spec.ref] : undefined}
        {disabled}
      />
    {/each}
    {#each items as line, index (line.key)}
      <fieldset class="smrt-app-shell__card" {disabled}>
        <legend>{t(M['app_shell.sale.line'], { number: index + 1 })}</legend>
        <FieldInput id={`${uid}-product-${line.key}`} spec={product} bind:value={line.product} options={inventory.records} refModel={models[posting.stock.model]} />
        <FieldInput id={`${uid}-quantity-${line.key}`} spec={quantity} bind:value={line.quantity} />
        <FieldInput id={`${uid}-price-${line.key}`} spec={price} bind:value={line.unitPrice} />
        {#if items.length > 1}
          <button type="button" class="smrt-app-shell__btn" onclick={() => (items = items.filter(({ key }) => key !== line.key))}>
            {t(M['app_shell.sale.remove'])}
          </button>
        {/if}
      </fieldset>
    {/each}
    <div class="smrt-app-shell__actions">
      <button type="button" class="smrt-app-shell__btn" disabled={disabled || items.length >= 200} onclick={() => items.push(item(nextKey++))}>
        {t(M['app_shell.sale.add_item'])}
      </button>
    </div>
    <p><strong>{t(M['app_shell.sale.total'])}</strong> <output>{formatMoney(total, money?.currency, i18n.locale, money?.scale)}</output></p>
    {#if problem}
      <p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert">{problem}</p>
    {/if}
    <div class="smrt-app-shell__actions">
      <button type="submit" class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={submitting}>
        {submitting ? t(M['app_shell.sale.posting']) : t(M['app_shell.sale.post'])}
      </button>
      {#if !disabled}
        <a class="smrt-app-shell__btn" href={`${modelHref(posting.sale.model)}/new?items=later`}>{t(M['app_shell.sale.add_later'])}</a>
      {/if}
      <a class="smrt-app-shell__btn" href={modelHref(posting.sale.model)}>{t(M['app_shell.record_form.back_to_list'])}</a>
    </div>
  </form>
{/if}
