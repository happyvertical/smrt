<!-- Test harness: the welcome page inside the theme provider the layout supplies. -->
<script lang="ts">
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import Page from './+page.svelte';
</script>

<ThemeProvider persist={false}><Page /></ThemeProvider>
