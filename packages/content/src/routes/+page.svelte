<script lang="ts">
import { E } from '../svelte/i18n.examples.js';
import { useI18n as useExampleI18n } from '../svelte/i18n-context.js';

const { t: exampleText } = useExampleI18n();

import { PlaygroundHost } from '@happyvertical/smrt-playground/svelte';
import contentPlayground from '../playground.js';

const modules = [contentPlayground];
</script>

<PlaygroundHost
  title={exampleText(E["content.examples.routes_page_svelte_1"])}
  subtitle={exampleText(E["content.examples.routes_page_svelte_2"])}
  {modules}
/>
