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

$effect(() => {
  const preset = theme.state.preset;
  const colorScheme = theme.state.colorScheme;
  const palette = theme.state.palettePicked ? theme.state.palette : undefined;
  const key = keyOf();
  if (key === known) return;
  known = key;
  void fetch('/api/shell/appearance', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      theme: preset,
      colorScheme,
      // null clears a pick the owner has put back to the default colour.
      palette: palette ?? null,
    }),
  }).catch(() => {});
});
</script>
