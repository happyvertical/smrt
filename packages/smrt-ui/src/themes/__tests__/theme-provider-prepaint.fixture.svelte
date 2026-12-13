<script lang="ts">
import { setContext } from 'svelte';
import ThemeProvider from '../ThemeProvider.svelte';

let { enabled = true } = $props<{ enabled?: boolean }>();
setContext('smrt-theme-prepaint', enabled);
</script>
<ThemeProvider preset="studio" colorScheme="system" palette="teal">
  <span>child</span>
</ThemeProvider>
