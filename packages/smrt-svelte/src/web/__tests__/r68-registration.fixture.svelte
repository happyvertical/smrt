<script lang="ts">
import type { DataSurfaceRegistry } from '@happyvertical/smrt-ui/data';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import Provider from '../../Provider.svelte';
import List from './r68-registration-list.fixture.svelte';

const {
  registry,
  initialSnapshot,
  refresh,
}: {
  registry: DataSurfaceRegistry;
  initialSnapshot: I18nSnapshot;
  refresh: () => boolean;
} = $props();
let snapshot = $state.raw(untrack(() => initialSnapshot));
export function changeSnapshot(next: I18nSnapshot) {
  snapshot = next;
}
const webmcp = $derived({ ui: { dataSurfaceRegistry: registry } });
</script>
<Provider {webmcp} i18n={snapshot}>
  <List {refresh} />
</Provider>
