<script lang="ts">
import {
  ApplicationDataInspection,
  provideApplicationData,
} from '@happyvertical/smrt-svelte/web';
import type { ApplicationData, ApplicationView } from '@happyvertical/smrt-web';
import Route from './Route.svelte';
import type { Summary } from './service.js';

interface Props {
  data: ApplicationData;
  view: ApplicationView<string, Summary>;
  initial: 'list' | 'detail';
  inspect?: boolean;
}

const props: Props = $props();
// svelte-ignore state_referenced_locally
let screen = $state(props.initial);
// The owner is fixed for the lifetime of this app shell.
// svelte-ignore state_referenced_locally
provideApplicationData(props.data);
</script>

<button onclick={() => (screen = 'list')}>List</button>
<button onclick={() => (screen = 'detail')}>Detail</button>
{#key screen}
  <Route view={props.view} {screen} />
{/key}
{#if props.inspect}
  <ApplicationDataInspection />
{/if}
