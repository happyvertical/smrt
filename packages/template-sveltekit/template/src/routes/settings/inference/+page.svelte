<script lang="ts">
import InferenceSettingsPage from '#lib/components/InferenceSettingsPage.svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
</script>
<InferenceSettingsPage {data} />
