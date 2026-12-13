<script lang="ts">
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import Bridge from './theme-palette-bridge.fixture.svelte';

let {
  palette,
  expose,
}: {
  palette?: string;
  expose: (context: unknown) => void;
} = $props();
</script>

<ThemeProvider preset="glass" {palette} storageKey="palette-test">
  <Bridge {expose} />
</ThemeProvider>
