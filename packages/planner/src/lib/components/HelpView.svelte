<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import type { GlossaryEntry, HelpBlock, Inline } from '../recipes/help.ts';

interface HelpViewProps {
  blocks: HelpBlock[];
  glossary: GlossaryEntry[];
  /** Prefixed to anchor ids, so one page can hold several recipes' help. */
  idPrefix?: string;
  /** The level of the help's `##` headings (2 by default); the rest follow. */
  startLevel?: number;
}

let {
  blocks,
  glossary,
  idPrefix = '',
  startLevel = 2,
}: HelpViewProps = $props();

/** An `h` level `depth` below the help's top one, never past h6. */
const level = (depth: number) => Math.min(startLevel + depth, 6);

/** Glossary grouped by model, so a model page can link to its own part. */
const groups = $derived(
  [...new Set(glossary.map((entry) => entry.model))].map((model) => ({
    model,
    entries: glossary.filter((entry) => entry.model === model),
  })),
);
</script>

{#snippet inline(nodes: Inline[])}
  {#each nodes as node}
    {#if node.type === 'strong'}
      <strong>{@render inline(node.children)}</strong>
    {:else if node.type === 'em'}
      <em>{@render inline(node.children)}</em>
    {:else if node.type === 'code'}
      <code>{node.text}</code>
    {:else if node.type === 'text'}
      {node.text}
    {/if}
  {/each}
{/snippet}

<article class="smrt-help-view__root" data-smrt-component="HelpView">
  {#each blocks as block}
    {#if block.type === 'heading'}
      <svelte:element this={`h${level(block.level - 2)}`}>
        {@render inline(block.inlines)}
      </svelte:element>
    {:else if block.type === 'paragraph'}
      <p>{@render inline(block.inlines)}</p>
    {:else if block.ordered}
      <ol>
        {#each block.items as item}
          <li>{@render inline(item.inlines)}</li>
        {/each}
      </ol>
    {:else}
      <ul>
        {#each block.items as item}
          <li>{@render inline(item.inlines)}</li>
        {/each}
      </ul>
    {/if}
  {/each}

  {#if groups.length}
    <section aria-label={i18n.t(M["planner.copy.fields_616f48"])}>
      <svelte:element this={`h${level(0)}`}>{i18n.t(M["planner.copy.fields_616f48"])}</svelte:element>
      {#each groups as group (group.model)}
        <section id={`${idPrefix}fields-${group.model}`} aria-label={i18n.t(M["planner.copy.value1_fields_3ed901"], { value1: group.model })}>
          {#if groups.length > 1}<svelte:element this={`h${level(1)}`}>{group.model}</svelte:element>{/if}
          <dl>
            {#each group.entries as entry (entry.name)}
              <dt>{entry.label}</dt>
              <dd>{entry.text}</dd>
            {/each}
          </dl>
        </section>
      {/each}
    </section>
  {/if}
</article>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-help-view__root {
    display: grid;
    gap: var(--smrt-spacing-3);
    max-width: 48rem;
  }
  h2,
  h3,
  h4,
  p,
  ol,
  ul,
  dl {
    margin: 0;
  }
  ol,
  ul {
    display: grid;
    gap: var(--smrt-spacing-2);
    padding-left: var(--smrt-spacing-5);
  }
  section {
    display: grid;
    gap: var(--smrt-spacing-3);
  }
  dl {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  dd {
    margin: 0;
  }
}

@layer smrt.theme {
  dt {
    font-weight: 600;
  }
  dd {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
