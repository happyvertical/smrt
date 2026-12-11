<script lang="ts">
import type { getThemeContext } from '../context.svelte.js';
import type { PaletteId } from '../palettes.js';
import ThemeProvider from '../ThemeProvider.svelte';
import Handle from './theme-provider-follow-parent-handle.fixture.svelte';

type Context = ReturnType<typeof getThemeContext>;

let {
  hostPreset = 'smrt',
  hostPalette,
  hostPrimary,
  hostInline,
  innerPreset = 'material',
  innerPalette,
  innerPrimary,
  inner = true,
  innerPersist = false,
  innerStorageKey,
  onhost,
  oninner,
}: {
  hostPreset?: 'smrt' | 'material' | 'glass' | 'happyvertical';
  hostPalette?: PaletteId;
  hostPrimary?: string;
  hostInline?: boolean;
  innerPreset?: 'smrt' | 'material' | 'glass' | 'happyvertical';
  innerPalette?: PaletteId;
  innerPrimary?: string;
  inner?: boolean;
  /** The inner provider persists too (AppShell's nested providers do). */
  innerPersist?: boolean;
  innerStorageKey?: string;
  onhost?: (context: Context) => void;
  oninner?: (context: Context) => void;
} = $props();
</script>

<ThemeProvider
  preset={hostPreset}
  colorScheme="light"
  palette={hostPalette}
  primaryColor={hostPrimary}
  inlineVariables={hostInline}
  storageKey="palette-host"
>
  <Handle {onhost} />
  {#if inner}
    <ThemeProvider
      preset={innerPreset}
      colorScheme="light"
      palette={innerPalette}
      primaryColor={innerPrimary}
      persist={innerPersist}
      storageKey={innerStorageKey ?? 'palette-host'}
    >
      <Handle onhost={oninner} />
      <span>inner</span>
    </ThemeProvider>
  {/if}
</ThemeProvider>
