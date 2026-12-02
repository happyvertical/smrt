<script lang="ts">
import type { Cookbook } from '@happyvertical/smrt-types';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import CookbookApp from '../CookbookApp.svelte';
import CookbookSectionPage from '../CookbookSectionPage.svelte';
import type { CookbookCatalog } from '../types.js';

let {
  catalog,
  cookbook,
  snapshot,
}: { catalog: CookbookCatalog; cookbook: Cookbook; snapshot: I18nSnapshot } =
  $props();
</script>
<CookbookApp {catalog} {cookbook} i18n={snapshot} title="Caption host" webmcp={false} config={{left:{initial:'expanded'}}}>
  <CookbookSectionPage sectionId="section:more" />
</CookbookApp>
