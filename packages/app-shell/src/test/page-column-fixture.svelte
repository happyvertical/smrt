<script lang="ts">
import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
import type { ComponentProps } from 'svelte';
import Layout from '../routes/+layout.svelte';

let { data }: { data: ComponentProps<typeof Layout>['data'] } = $props();
</script>

<Layout {data} params={{}}>
  <div class="smrt-app-shell__page"></div>
  <ShellSettingsPage basePath="/settings" />
</Layout>
