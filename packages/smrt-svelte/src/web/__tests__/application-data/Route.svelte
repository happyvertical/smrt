<script lang="ts">
import { useApplicationView } from '@happyvertical/smrt-svelte/web';
import type { ApplicationView } from '@happyvertical/smrt-web';
import type { Summary } from './service.js';

interface Props {
  view: ApplicationView<string, Summary>;
  screen: 'list' | 'detail';
}

const props: Props = $props();
// svelte-ignore state_referenced_locally
const summary = useApplicationView(props.view, 'home');
</script>

<output>
  {#if summary.state.value}
    {props.screen === 'list' ? summary.state.value.count : summary.state.value.latest}
  {:else}
    {summary.state.status}
  {/if}
</output>
