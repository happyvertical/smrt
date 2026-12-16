<script lang="ts">
  import { AppShell } from '@happyvertical/smrt-svelte/app';
  import type { ComponentProps } from 'svelte';

  let shell: ComponentProps<typeof AppShell> = $props();
</script>

<!-- The app owns this navigation and chrome. Recipe entries supply the starting sections. -->
<AppShell {...shell} navMode="sections-with-items" />
