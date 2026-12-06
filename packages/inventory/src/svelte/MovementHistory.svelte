<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B, localizeStatus } from '../i18n/component-messages.js';
import { createQuantityFormatter } from './format.js';

const i18n = useI18n();
const { t } = i18n;
const quantityFormatter = $derived(createQuantityFormatter(i18n.locale));

import type { StockMovementData } from './types.js';
export interface Props {
  movements: StockMovementData[];
}
const { movements }: Props = $props();
</script>
<table data-smrt-component="MovementHistory">
  <caption>{t(B["inventory.movement_history.stock_movement_history"])}</caption>
  <thead><tr><th>{t(B["inventory.movement_history.when"])}</th><th>{t(B["inventory.movement_history.location"])}</th><th>{t(B["inventory.movement_history.sku"])}</th><th>{t(B["inventory.movement_history.from"])}</th><th>{t(B["inventory.movement_history.to"])}</th><th>{t(B["inventory.movement_history.quantity"])}</th><th>{t(B["inventory.movement_history.reason"])}</th><th>{t(B["inventory.movement_history.actor"])}</th><th>{t(B["inventory.movement_history.source"])}</th><th>{t(B["inventory.movement_history.note"])}</th></tr></thead>
  <tbody>{#each movements as movement}
    <tr><td>{movement.occurredAt instanceof Date ? movement.occurredAt.toISOString() : movement.occurredAt ?? '—'}</td><td>{movement.locationId}</td><td>{movement.skuId}</td><td>{movement.fromState == null ? t(B["inventory.movement_history.outside_inventory"]) : localizeStatus(movement.fromState, t)}</td><td>{movement.toState == null ? t(B["inventory.movement_history.outside_inventory"]) : localizeStatus(movement.toState, t)}</td><td>{quantityFormatter.format(movement.qty)}</td><td>{movement.reasonCode}</td><td>{movement.actorProfileId ?? t(B["inventory.movement_history.unattributed"])}</td><td>{movement.sourceType} {movement.sourceId}</td><td>{movement.note}</td></tr>
  {:else}<tr><td colspan="10">{t(B["inventory.movement_history.no_stock_movements"])}</td></tr>{/each}</tbody>
</table>
