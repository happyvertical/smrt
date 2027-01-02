<script lang="ts">
import type { ApplicationData } from '@happyvertical/smrt-web';
import ApplicationDataInspection from '../ApplicationDataInspection.svelte';
import { provideApplicationData } from '../application-data.svelte.js';

const { data }: { data: ApplicationData } = $props();
// The owner is fixed for the lifetime of this provider.
// svelte-ignore state_referenced_locally
provideApplicationData(data);
</script>

<ApplicationDataInspection />
