<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B } from '../i18n/component-messages.js';

const { t } = useI18n();

import { Form, FormGroup, Input } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { StockAdjustmentInput } from './types.js';
export interface Props {
  skuId: string;
  locationId: string;
  onsubmit: (input: StockAdjustmentInput) => Promise<void> | void;
  disabled?: boolean;
}
const { skuId, locationId, onsubmit, disabled = false }: Props = $props();
let delta = $state<string | number>('');
let reasonCode = $state('adjustment');
let note = $state('');
let pending = $state(false);
let error = $state<{ key: string } | { text: string } | null>(null);
let saved = $state(false);
async function submit(event: SubmitEvent) {
  event.preventDefault();
  if (pending || disabled) return;
  error = null;
  saved = false;
  const quantity = Number(delta);
  if (
    !skuId.trim() ||
    !locationId.trim() ||
    !Number.isFinite(quantity) ||
    quantity === 0 ||
    !reasonCode.trim()
  ) {
    error = {
      key: B[
        'inventory.adjust_stock_form.choose_a_sku_and_location_a_non_zero_quantity_and_a_reason'
      ],
    };
    return;
  }
  pending = true;
  try {
    await onsubmit({
      skuId,
      locationId,
      delta: quantity,
      reasonCode: reasonCode.trim(),
      note,
    });
    saved = true;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : undefined;
    error =
      typeof message === 'string' && message.trim() !== ''
        ? { text: message }
        : { key: B['inventory.adjust_stock_form.unable_to_adjust_stock'] };
  } finally {
    pending = false;
  }
}
</script>
<Form onsubmit={submit} aria-label={t(B["inventory.adjust_stock_form.adjust_stock"])}>
  <p>{t(B["inventory.adjust_stock_form.sku"])} {skuId} {t(B["inventory.adjust_stock_form.location"])} {locationId}</p>
  <FormGroup label={t(B["inventory.adjust_stock_form.quantity_adjustment"])}><Input type="number" step="any" bind:value={delta} required disabled={disabled || pending} /></FormGroup>
  <FormGroup label={t(B["inventory.adjust_stock_form.reason"])}><Input bind:value={reasonCode} required disabled={disabled || pending} /></FormGroup>
  <FormGroup label={t(B["inventory.adjust_stock_form.note"])}><Input bind:value={note} disabled={disabled || pending} /></FormGroup>
  {#if error}<p role="alert">{'key' in error ? t(error.key) : error.text}</p>{/if}
  {#if saved}<p role="status">{t(B["inventory.adjust_stock_form.stock_adjusted"])}</p>{/if}
  <Button type="submit" disabled={disabled || pending}>{pending ? t(B["inventory.adjust_stock_form.saving"]) : t(B["inventory.adjust_stock_form.adjust_stock"])}</Button>
</Form>
