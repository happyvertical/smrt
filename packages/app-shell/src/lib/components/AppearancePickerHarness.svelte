<!-- Test harness: the picker and server sync inside the layout’s theme provider. -->
<script lang="ts">
import {
  type PaletteId,
  type ThemeAppearance,
  ThemeProvider,
} from '@happyvertical/smrt-ui/themes';
import type { AccentSwatch } from '#lib/ui/accent.js';
import AppearancePicker from './AppearancePicker.svelte';
import AppearanceSync from './AppearanceSync.svelte';

const {
  accent = null,
  palette,
  initialAppearance,
  persist = false,
}: {
  accent?: AccentSwatch | null;
  palette?: PaletteId;
  initialAppearance?: ThemeAppearance;
  persist?: boolean;
} = $props();
</script>

<ThemeProvider {palette} {initialAppearance} {persist}>
  <AppearancePicker {accent} />
  <AppearanceSync />
</ThemeProvider>
