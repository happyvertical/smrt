<script lang="ts">
import {
  ApplicationDataInspection,
  preloadApplicationViews,
  provideApplicationData,
} from '@happyvertical/smrt-svelte/web';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { ApplicationData } from '@happyvertical/smrt-web';
import { onMount } from 'svelte';
import Screen from './Screen.svelte';
import { type Bootstrap, detail, notes } from './view.js';

const props: { data: ApplicationData; initial: Bootstrap; leave?: () => void } =
  $props();
// The owner and plan belong to one application lifetime.
// svelte-ignore state_referenced_locally
provideApplicationData(props.data);
// svelte-ignore state_referenced_locally
if (props.initial.preload) {
  preloadApplicationViews(
    (data) => [data.preload(detail, props.initial.folder)],
    'after-render',
  );
}
let screen = $state<'list' | 'detail'>('list');
let rows = $state<string[]>([]);
let mounted = $state(false);
let available = $state(true);
onMount(() => {
  mounted = true;
  props.initial.summary = undefined;
  return props.data.onDispose(() => {
    props.initial.collection = undefined;
    available = false;
    rows = [];
  });
});

async function showNotes() {
  const seed = props.initial.collection;
  if (!seed) return;
  props.initial.collection = undefined;
  available = false;
  const collection = props.data.collection(notes, {
    hydration: {
      policy: 'protected',
      seed,
      parseRow(row) {
        if (
          !row ||
          typeof row !== 'object' ||
          !('id' in row) ||
          typeof row.id !== 'string' ||
          !('title' in row) ||
          typeof row.title !== 'string'
        )
          throw new Error('Invalid note');
        return { id: row.id, title: row.title };
      },
      async admit(revision, signal) {
        const response = await fetch('/notes', {
          signal,
          headers: { 'If-None-Match': `"${revision}"` },
        });
        if (response.status === 403) return { kind: 'denied' };
        if (!response.ok) throw new Error('Notes unavailable');
        return response.json();
      },
    },
  });
  await collection.preload();
  if (props.data.status !== 'active') return;
  const update = () => {
    rows = collection.toArray.map((row) => row.title);
  };
  const subscription = collection.subscribeChanges(update);
  props.data.onDispose(() => subscription.unsubscribe());
  update();
}
</script>

<nav>
  <Button onclick={() => { screen = 'list'; }}>List</Button>
  <Button onclick={() => { screen = 'detail'; }}>Detail</Button>
  <Button disabled={!available} onclick={showNotes}>Load notes</Button>
  <Button onclick={props.leave}>Leave</Button>
</nav>
<main data-mounted={mounted}>
  {#key screen}
    <Screen {screen} folder={props.initial.folder} initial={props.initial.summary} />
  {/key}
  <ul>{#each rows as title}<li>{title}</li>{/each}</ul>
</main>
<ApplicationDataInspection />
