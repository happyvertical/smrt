<!-- Test harness: the appearance picker inside the theme provider the layout supplies. -->
<script lang="ts">
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import type { AccentSwatch } from '#lib/ui/accent.js';
import AppearancePicker from './AppearancePicker.svelte';

const { accent = null }: { accent?: AccentSwatch | null } = $props();
</script>

<ThemeProvider persist={false}><AppearancePicker {accent} /></ThemeProvider>
