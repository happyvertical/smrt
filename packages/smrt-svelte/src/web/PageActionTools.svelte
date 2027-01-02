<script lang="ts">
import {
  ConfirmGate,
  type ConfirmGateAsk,
} from '@happyvertical/smrt-ui/feedback';
import PageActionToolRegistration from './PageActionToolRegistration.svelte';
import type {
  PageActionKit,
  PageActionScopeOptions,
  PageActionTool,
} from './page-action-tool.js';

/**
 * PageActionTools - a page's form actions as WebMCP tools a person confirms.
 *
 * Mount once per page and leave out a tool with nothing to act on. A page that
 * already has a `ConfirmGate` passes its `ask`.
 */
interface Props extends PageActionScopeOptions {
  /** The tools this page offers right now. */
  tools: readonly PageActionTool[];
  /** SvelteKit's functions, and a way to read the page's current data. */
  kit: PageActionKit;
  /** Asks the person with the page's own gate; without it this owns one. */
  ask?: ConfirmGateAsk;
  /** For a page that fetches its own records: reads them again. */
  reload?: () => Promise<void>;
}

const { tools, kit, ask, reload, scope, scopeHeaders, isScopeConflict }: Props =
  $props();

let gate = $state<ConfirmGate>();

/** Two tools with one name keep separate keys; the name lock reports them. */
const offered = $derived.by(() => {
  const seen = new Map<string, number>();
  return tools.map((tool) => {
    const count = (seen.get(tool.name) ?? 0) + 1;
    seen.set(tool.name, count);
    return { key: `${tool.name}#${count}`, tool };
  });
});

const askPerson: ConfirmGateAsk = async (request) =>
  ask ? ask(request) : gate ? gate.ask(request) : false;
</script>

{#each offered as { key, tool } (key)}
  <PageActionToolRegistration
    {tool}
    {kit}
    {reload}
    {scope}
    {scopeHeaders}
    {isScopeConflict}
    ask={askPerson}
  />
{/each}
{#if !ask}
  <ConfirmGate bind:this={gate} />
{/if}
