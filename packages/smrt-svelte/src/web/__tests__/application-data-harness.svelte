<script lang="ts">
import type {
  ApplicationData,
  ApplicationPreload,
  ApplicationView,
  ApplicationViewHandle,
  ApplicationViewSeed,
} from '@happyvertical/smrt-web';
import {
  preloadApplicationViews,
  provideApplicationData,
} from '../application-data.svelte.js';
import Screen from './application-data-screen.svelte';

const props: {
  data?: ApplicationData;
  view: ApplicationView<string, string>;
  initial?: ApplicationViewSeed;
  plan?: (data: ApplicationData) => readonly ApplicationPreload[];
  timing?: 'eager' | 'after-render';
  onReady?: (handle: ApplicationViewHandle<string>) => void;
} = $props();

// The owner is fixed for the lifetime of this provider.
// svelte-ignore state_referenced_locally
if (props.data) provideApplicationData(props.data);
// svelte-ignore state_referenced_locally
if (props.plan) preloadApplicationViews(props.plan, props.timing);
</script>

<Screen view={props.view} initial={props.initial} onReady={props.onReady} />
