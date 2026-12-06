<script lang="ts">
import type { Cookbook } from '@happyvertical/smrt-types';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import {
  ImportExport,
  type ImportExportProps,
} from '../../import-export/index.js';
import CookbookApp from '../CookbookApp.svelte';
import type { CookbookCatalog } from '../types.js';

let {
  cookbook,
  catalog,
  snapshot,
  io,
}: {
  cookbook: Cookbook;
  catalog: CookbookCatalog;
  snapshot: I18nSnapshot;
  io: ImportExportProps;
} = $props();
</script>
<CookbookApp {cookbook} {catalog} i18n={snapshot} title="I/O host" webmcp={false}>
  <ImportExport {...io} />
</CookbookApp>
