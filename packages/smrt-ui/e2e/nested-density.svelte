<script lang="ts">
import ThemeProvider from '../src/themes/ThemeProvider.svelte';

let { inlineVariables }: { inlineVariables: boolean } = $props();
</script>

<ThemeProvider preset="native" density="compact" {inlineVariables} colorScheme="light" persist={false} scope="local">
  <p>Compact body text</p>
  <ThemeProvider preset="native" density="comfortable" {inlineVariables} colorScheme="light" persist={false} scope="local">
    <p>Comfortable body text</p>
  </ThemeProvider>
  <ThemeProvider preset="native" density="comfortable" {inlineVariables} colorScheme="light" persist={false} scope="local" paintSurface={false}>
    <p>Unpainted body text</p>
  </ThemeProvider>
</ThemeProvider>
