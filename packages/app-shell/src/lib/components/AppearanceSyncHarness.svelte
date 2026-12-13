<!-- Test harness: the appearance picker and the saver in one theme provider. -->
<script lang="ts">
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import AppearancePicker from './AppearancePicker.svelte';
import AppearanceSync from './AppearanceSync.svelte';
</script>

<ThemeProvider persist={false}>
  <AppearanceSync />
  <AppearancePicker accent={{ light: '#1a1a1a', dark: '#e6e6e6' }} />
</ThemeProvider>
