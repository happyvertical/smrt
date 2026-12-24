<!-- Test harness: the welcome page inside the theme provider the layout supplies. -->
<script lang="ts">
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import Page from './+page.svelte';

const { data }: { data?: { hosted?: boolean } } = $props();
</script>

<ThemeProvider persist={false}><Page {data} /></ThemeProvider>
