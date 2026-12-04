<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B, localizeStatus } from '../i18n/component-messages.js';
import { createQuantityFormatter } from './format.js';

const i18n = useI18n();
const { t } = i18n;
const quantityFormatter = $derived(createQuantityFormatter(i18n.locale));

import type { StockLevelData } from './types.js';
export interface Props {
  levels: StockLevelData[];
  locationId?: string;
}
const { levels, locationId }: Props = $props();
const visible = $derived(
  levels.filter(
    (level) => locationId === undefined || level.locationId === locationId,
  ),
);
</script>
<table data-smrt-component="StockLevels">
  <caption>{t(B["inventory.stock_levels.stock_levels_by_location"])}</caption>
  <thead><tr><th>{t(B["inventory.stock_levels.location"])}</th><th>{t(B["inventory.stock_levels.sku"])}</th><th>{t(B["inventory.stock_levels.state"])}</th><th>{t(B["inventory.stock_levels.quantity"])}</th><th>{t(B["inventory.stock_levels.reorder_point"])}</th><th>{t(B["inventory.stock_levels.reorder_quantity"])}</th><th>{t(B["inventory.stock_levels.status"])}</th></tr></thead>
  <tbody>
    {#each visible as level}
      <tr><td>{level.locationId}</td><td>{level.skuId}</td><td>{localizeStatus(level.state, t)}</td><td>{quantityFormatter.format(level.qty)}</td><td>{level.reorderPoint == null ? '—' : quantityFormatter.format(level.reorderPoint)}</td><td>{level.reorderQuantity == null ? '—' : quantityFormatter.format(level.reorderQuantity)}</td><td>{level.state === 'available' && level.reorderPoint != null && level.qty < level.reorderPoint ? t(B["inventory.stock_levels.low_stock"]) : '—'}</td></tr>
    {:else}<tr><td colspan="7">{t(B["inventory.stock_levels.no_stock_levels"])}</td></tr>{/each}
  </tbody>
</table>
