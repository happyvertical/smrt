<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import { untrack } from 'svelte';
import BrowserAssistant from '../src/lib/components/BrowserAssistant.svelte';
import { provideDataSource } from '../src/lib/data/context.ts';
import type { DataSource } from '../src/lib/data/source.ts';

let { store, data }: { store: I18nStore; data: DataSource } = $props();
setI18nContext(untrack(() => store));
provideDataSource(untrack(() => data));
const registry = createDataSurfaceRegistry();
</script>

<BrowserAssistant {registry} />
