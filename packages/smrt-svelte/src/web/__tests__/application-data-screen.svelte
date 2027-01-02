<script lang="ts">
import type {
  ApplicationView,
  ApplicationViewHandle,
  ApplicationViewSeed,
} from '@happyvertical/smrt-web';
import {
  useApplicationData,
  useApplicationView,
} from '../application-data.svelte.js';

const props: {
  view: ApplicationView<string, string>;
  initial?: ApplicationViewSeed;
  onReady?: (handle: ApplicationViewHandle<string>) => void;
} = $props();

const data = useApplicationData();
// Each screen binds its initial view once.
// svelte-ignore state_referenced_locally
const handle = useApplicationView(props.view, 'summary', props.initial);
// svelte-ignore state_referenced_locally
props.onReady?.(handle);
</script>

<output>{data.scope.tenant}:{handle.state.status}:{handle.state.value ?? ''}</output>
