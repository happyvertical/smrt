<!--
  Saves changes from the shared appearance controls so the next load renders
  them before paint. The controls apply them immediately and cache them locally.
-->
<script lang="ts">
import { getThemeContext } from '@happyvertical/smrt-ui/themes';
import { onMount, tick } from 'svelte';
import { isAppearanceDensity } from '#lib/ui/theme.js';

const theme = getThemeContext();
function snapshot() {
  const { preset, colorScheme, config } = theme.state;
  return {
    theme: preset,
    colorScheme,
    palette: config.palettePick ?? null,
    density: isAppearanceDensity(config.density) ? config.density : undefined,
  };
}
type AppearancePatch = Partial<ReturnType<typeof snapshot>>;
let known: ReturnType<typeof snapshot> | undefined;
let ready = $state(false);
onMount(() => {
  // Let the provider load its browser cache before tracking user changes.
  void tick().then(() => {
    known = snapshot();
    ready = true;
  });
});

// Serialize writes and merge only the fields changed since the last request.
let inFlight = false;
let pending: AppearancePatch | null = null;
let failed: AppearancePatch | null = null;
async function flush() {
  if (inFlight) return;
  inFlight = true;
  try {
    while (pending !== null) {
      const patch = { ...failed, ...pending };
      pending = null;
      const response = await fetch('/api/shell/appearance', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      }).catch(() => null);
      // Retry a failed patch with the next change. Newer values win.
      failed = response?.ok ? null : patch;
    }
  } finally {
    inFlight = false;
  }
}

$effect(() => {
  if (!ready) return;
  const next = snapshot();
  const previous = known;
  known = next;
  if (previous === undefined) return;
  const patch: AppearancePatch = {};
  if (next.theme !== previous.theme) patch.theme = next.theme;
  if (next.colorScheme !== previous.colorScheme)
    patch.colorScheme = next.colorScheme;
  if (next.palette !== previous.palette) patch.palette = next.palette;
  if (next.density !== undefined && next.density !== previous.density)
    patch.density = next.density;
  if (Object.keys(patch).length === 0) return;
  pending = { ...pending, ...patch };
  void flush();
});
</script>
