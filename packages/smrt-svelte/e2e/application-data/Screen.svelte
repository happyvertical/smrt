<script lang="ts">
import { useApplicationView } from '@happyvertical/smrt-svelte/web';
import type { ApplicationViewSeed } from '@happyvertical/smrt-web';
import { detail, list } from './view.js';

const props: {
  folder: string;
  screen: 'list' | 'detail';
  initial?: ApplicationViewSeed;
} = $props();
// The parent keys this component by screen.
// svelte-ignore state_referenced_locally
const view = useApplicationView(
  props.screen === 'list' ? list : detail,
  props.folder,
  props.initial,
);
</script>

<output data-status={view.state.status}>{view.state.value?.latest ?? view.state.status}</output>
