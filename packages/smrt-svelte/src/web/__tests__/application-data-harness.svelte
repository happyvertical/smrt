<script lang="ts">
import type {
  ApplicationData,
  ApplicationView,
  ApplicationViewHandle,
} from '@happyvertical/smrt-web';
import { provideApplicationData } from '../application-data.svelte.js';
import Screen from './application-data-screen.svelte';

const props: {
  data?: ApplicationData;
  view: ApplicationView<string, string>;
  onReady?: (handle: ApplicationViewHandle<string>) => void;
} = $props();

// The owner is fixed for the lifetime of this provider.
// svelte-ignore state_referenced_locally
if (props.data) provideApplicationData(props.data);
</script>

<Screen view={props.view} onReady={props.onReady} />
