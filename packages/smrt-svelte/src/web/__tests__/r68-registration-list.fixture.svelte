<script lang="ts">
import type { ListSort } from '@happyvertical/smrt-ui/data';
import { useListSurface } from '../list-surface.svelte.js';

const { refresh }: { refresh: () => boolean } = $props();
let sort = $state<ListSort>({ columnId: 'sku', direction: 'asc' });
useListSurface(() => ({
  surfaceId: 'product-captions',
  label: 'ui.list_surface.find',
  description: 'Sort',
  columns: [
    { id: 'id', label: 'ID', rowKey: true },
    { id: 'sku', label: 'SKU', searchable: true, sortable: true },
    { id: 'name', label: 'Álbum {labels}', searchable: true },
  ],
  rows: [
    { id: 'a', sku: 'A-1', name: 'Aster' },
    { id: 'b', sku: 'B-2', name: 'Azul' },
  ],
  refresh,
  sort,
  onSort: (next) => {
    sort = next;
  },
}));
</script>
<p data-sort>{sort.columnId}:{sort.direction}</p>
