<script lang="ts">
import { getThemeContext } from '@happyvertical/smrt-ui/themes';
import { onMount, tick } from 'svelte';

const theme = getThemeContext();
let ready = $state(false);

onMount(() => {
  // ThemeProvider restores its persisted preset on mount. Wait for that flush
  // before requesting any web-font stylesheets.
  void tick().then(() => {
    ready = true;
  });
});

$effect(() => {
  if (!ready) return;
  const stylesheet = theme.state.theme.fontStylesheet;
  if (stylesheet === 'fonts.css' || stylesheet === undefined) {
    void import('@happyvertical/smrt-ui/themes/styles/fonts.css').catch(
      () => {},
    );
  } else if (stylesheet === 'happyvertical-fonts.css') {
    void import(
      '@happyvertical/smrt-ui/themes/styles/happyvertical-fonts.css'
    ).catch(() => {});
  }
});
</script>
