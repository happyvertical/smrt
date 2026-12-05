<script lang="ts">
import type { Cookbook } from '@happyvertical/smrt-types';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import type { ScreenCollectionDefinition } from '../../screens/types.js';
import CookbookApp from '../CookbookApp.svelte';
import CookbookSectionPage from '../CookbookSectionPage.svelte';
import type { CookbookCatalog } from '../types.js';
import RepairContext from './repair-context.svelte';

let {
  catalog,
  cookbook,
  snapshot,
  onchange,
  definition,
  entryId,
  sectionId = 'section:more',
}: {
  catalog: CookbookCatalog;
  cookbook: Cookbook;
  snapshot: I18nSnapshot;
  onchange?: (book: Cookbook) => void;
  definition?: ScreenCollectionDefinition;
  entryId?: string;
  sectionId?: string;
} = $props();
const loaders = {
  metric: async () => ({ value: 0 }),
  records: async () => ({ rows: [] }),
};
</script>
<CookbookApp {catalog} {cookbook} i18n={snapshot} title="Repair host" webmcp={false} {loaders} layoutEditing={true} oncookbookchange={onchange} config={{left:{initial:'expanded'}}}>
 <RepairContext {definition} {entryId} />
 <CookbookSectionPage {sectionId} />
</CookbookApp>
