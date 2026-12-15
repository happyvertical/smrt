<script lang="ts">
import ThemeThumbnail from '../components/ThemeThumbnail.svelte';
import ThemeProvider from '../ThemeProvider.svelte';
import type { ResolvedScheme, ThemeContext } from '../types.js';
import Handle from './theme-provider-follow-parent-handle.fixture.svelte';

const {
  colorScheme = 'light',
  onhost,
}: {
  colorScheme?: ResolvedScheme;
  onhost: (context: ThemeContext) => void;
} = $props();
</script>

<ThemeProvider preset="native" {colorScheme} persist={false}>
  <Handle {onhost} />
  <ThemeThumbnail preset="glass" {colorScheme} />
  <ThemeThumbnail preset="smrt" {colorScheme} />
  <ThemeThumbnail preset="happyvertical" {colorScheme} />
</ThemeProvider>
