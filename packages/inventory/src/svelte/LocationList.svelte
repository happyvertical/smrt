<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B } from '../i18n/component-messages.js';

const { t } = useI18n();

import { Button } from '@happyvertical/smrt-ui/ui';
import type { InventoryLocationData } from './types.js';
export interface Props {
  locations: InventoryLocationData[];
  onedit?: (location: InventoryLocationData) => void;
}
const { locations, onedit }: Props = $props();
</script>
<table data-smrt-component="LocationList">
  <caption>{t(B["inventory.location_list.inventory_locations"])}</caption>
  <thead><tr><th>{t(B["inventory.location_list.code"])}</th><th>{t(B["inventory.location_list.name"])}</th><th>{t(B["inventory.location_list.kind"])}</th><th>{t(B["inventory.location_list.status"])}</th>{#if onedit}<th>{t(B["inventory.location_list.actions"])}</th>{/if}</tr></thead>
  <tbody>{#each locations as location}
    <tr><td>{location.code}</td><td>{location.name}</td><td>{location.kind}</td><td>{location.active ? t(B["inventory.location_list.active"]) : t(B["inventory.location_list.inactive"])}</td>{#if onedit}<td><Button onclick={() => onedit?.(location)}>{t(B["inventory.location_list.edit"])} {location.code}</Button></td>{/if}</tr>
  {:else}<tr><td colspan={onedit ? 5 : 4}>{t(B["inventory.location_list.no_inventory_locations"])}</td></tr>{/each}</tbody>
</table>
