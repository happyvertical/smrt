<!--
  Keeps the owner's look: when the theme preset or colour scheme changes (the
  welcome step, Settings > Appearance, the account menu) it is saved on the
  server, so the next load renders it first (see ../ui/theme.ts). Renders nothing.
-->
<script lang="ts">
import { getThemeContext } from '@happyvertical/smrt-ui/themes';
import { untrack } from 'svelte';

const theme = getThemeContext();
const keyOf = () =>
  `${theme.state.preset}/${theme.state.colorScheme}/${theme.state.palettePicked ? theme.state.palette : ''}`;
let known = untrack(keyOf);

// Saves go one at a time and the latest choice wins: a slow save can never
// land after a newer one (teal then Default must not leave teal saved).
let inFlight = false;
let latest: string | null = null;
async function flush() {
  if (inFlight) return;
  inFlight = true;
  try {
    while (latest !== null) {
      const body = latest;
      latest = null;
      await fetch('/api/shell/appearance', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body,
      }).catch(() => {});
    }
  } finally {
    inFlight = false;
  }
}

$effect(() => {
  const preset = theme.state.preset;
  const colorScheme = theme.state.colorScheme;
  const palette = theme.state.palettePicked ? theme.state.palette : undefined;
  const key = keyOf();
  if (key === known) return;
  known = key;
  latest = JSON.stringify({
    theme: preset,
    colorScheme,
    // null clears a pick the owner has put back to the default colour.
    palette: palette ?? null,
  });
  void flush();
});
</script>
