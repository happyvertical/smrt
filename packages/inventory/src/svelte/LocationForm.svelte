<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B } from '../i18n/component-messages.js';

const { t } = useI18n();

import { Checkbox, Form, FormGroup, Input } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import type { InventoryLocationData } from './types.js';
export interface Props {
  location?: InventoryLocationData;
  onsubmit: (input: InventoryLocationData) => Promise<void> | void;
  disabled?: boolean;
}
const { location, onsubmit, disabled = false }: Props = $props();
let code = $state(untrack(() => location?.code ?? ''));
let name = $state(untrack(() => location?.name ?? ''));
let kind = $state(untrack(() => location?.kind ?? 'warehouse'));
let placeId = $state(untrack(() => location?.placeId ?? ''));
let active = $state(untrack(() => location?.active ?? true));
let pending = $state(false);
let error = $state<{ key: string } | { text: string } | null>(null);
let saved = $state(false);
$effect(() => {
  code = location?.code ?? '';
  name = location?.name ?? '';
  kind = location?.kind ?? 'warehouse';
  placeId = location?.placeId ?? '';
  active = location?.active ?? true;
  saved = false;
  error = null;
});
async function submit(event: SubmitEvent) {
  event.preventDefault();
  if (pending || disabled) return;
  error = null;
  saved = false;
  if (!code.trim() || !name.trim() || !kind.trim()) {
    error = {
      key: B['inventory.location_form.code_name_and_kind_are_required'],
    };
    return;
  }
  pending = true;
  try {
    await onsubmit({
      id: location?.id,
      code: code.trim(),
      name: name.trim(),
      kind: kind.trim(),
      placeId: placeId.trim(),
      active,
    });
    saved = true;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : undefined;
    error =
      typeof message === 'string' && message.trim() !== ''
        ? { text: message }
        : { key: B['inventory.location_form.unable_to_save_location'] };
  } finally {
    pending = false;
  }
}
</script>
<Form onsubmit={submit} aria-label={t(B["inventory.location_form.inventory_location"])}>
  <FormGroup label={t(B["inventory.location_form.code"])}><Input bind:value={code} required disabled={disabled || pending} /></FormGroup>
  <FormGroup label={t(B["inventory.location_form.name"])}><Input bind:value={name} required disabled={disabled || pending} /></FormGroup>
  <FormGroup label={t(B["inventory.location_form.kind"])}><Input bind:value={kind} required disabled={disabled || pending} /></FormGroup>
  <FormGroup label={t(B["inventory.location_form.place_id"])}><Input bind:value={placeId} disabled={disabled || pending} /></FormGroup>
  <Checkbox label={t(B["inventory.location_form.active"])} bind:checked={active} disabled={disabled || pending} />
  {#if error}<p role="alert">{'key' in error ? t(error.key) : error.text}</p>{/if}
  {#if saved}<p role="status">{t(B["inventory.location_form.location_saved"])}</p>{/if}
  <Button type="submit" disabled={disabled || pending}>{pending ? t(B["inventory.location_form.saving"]) : t(B["inventory.location_form.save_location"])}</Button>
</Form>
