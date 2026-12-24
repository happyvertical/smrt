<script lang="ts">
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import type { ComponentProps } from 'svelte';
import SettingsPage from '../../cookbook-template/src/routes/settings/+page.svelte';
const { data }: ComponentProps<typeof SettingsPage> = $props();
</script>
<ThemeProvider persist={false}><SettingsPage {data} /></ThemeProvider>
