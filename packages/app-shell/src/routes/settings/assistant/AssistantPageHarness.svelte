<!-- Test harness: the assistant settings page inside the shell the layout supplies. -->
<script lang="ts">
import { AppShell } from '@happyvertical/smrt-svelte/app';
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import type { ComponentProps } from 'svelte';
import Page from './+page.svelte';

const { data }: ComponentProps<typeof Page> = $props();
</script>

<ThemeProvider persist={false}><AppShell><Page {data} /></AppShell></ThemeProvider>
