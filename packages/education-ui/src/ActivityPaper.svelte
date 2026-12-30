<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import './i18n/view-messages.js';
import type { ActivityItem } from '@happyvertical/smrt-education/activity';
import ActivityContext from './ActivityContext.svelte';
import type { ActivityPaperProps } from './activity-ui-types.js';

let { definition, prompt, renderAsset }: ActivityPaperProps = $props();
const id = $props.id();
const { t } = useI18n();
</script>

{#snippet items(entries: ActivityItem[])}
  <ul data-smrt-part="pieces">
    {#each entries as item (item.id)}
      <li>{item.label}</li>
    {/each}
  </ul>
{/snippet}

{#snippet line()}
  <span data-smrt-part="answer-line" aria-hidden="true"></span>
{/snippet}

<section aria-labelledby={id + '-prompt'} data-paper-reference={definition.paper.reference}
  data-theme-id={definition.theme?.id} data-theme-revision={definition.theme?.revision} data-smrt-component="ActivityPaper">
  <h2 id={id + '-prompt'}>{prompt}</h2>
  <ActivityContext {definition} {renderAsset} />
  <p>{definition.paper.instructions}</p>
  {#if definition.component === 'multipart'}
    <ol>
      {#each definition.settings.parts as part (part.id)}
        <li>
          {part.label}
          {#if part.kind === 'selection'}
            {@render items(part.options)}
          {:else}
            {#if part.kind === 'numeric' && part.unit}({part.unit}){/if}
            {@render line()}
          {/if}
        </li>
      {/each}
    </ol>
  {:else if definition.component === 'symbol' || definition.component === 'single-choice' ||
    definition.component === 'multi-choice' || definition.component === 'highlight' || definition.component === 'map-regions'}
    {@render items(definition.settings.options)}
  {:else if definition.component === 'true-false'}
    <ul data-smrt-part="pieces"><li>{t('education-ui.paper.true')}</li><li>{t('education-ui.paper.false')}</li></ul>
  {:else if definition.component === 'matching' || definition.component === 'word-bank' ||
    definition.component === 'blanks' || definition.component === 'punctuation' ||
    definition.component === 'shape-placement' || definition.component === 'diagram-labels'}
    <p>{t('education-ui.paper.available_pieces')}</p>
    {@render items(definition.settings.items)}
    <ul>
      {#each definition.settings.targets as target (target.id)}
        <li>{target.label} {@render line()}</li>
      {/each}
    </ul>
  {:else if definition.component === 'sorting' || definition.component === 'counters' ||
    definition.component === 'equal-groups' || definition.component === 'bundles-of-ten' ||
    definition.component === 'classification'}
    <p>{t('education-ui.paper.available_pieces')}</p>
    {#if definition.component === 'equal-groups'}
      <ol data-smrt-part="pieces">
        {#each definition.settings.items as item (item.id)}
          <li>{item.label} {@render line()}</li>
        {/each}
      </ol>
    {:else}
      {@render items(definition.settings.items)}
    {/if}
    <ul>
      {#each definition.settings.groups as group (group.id)}
        <li>
          {group.label}
          {#if group.capacity !== undefined}
            <span>{t('education-ui.paper.group_capacity', { count: group.capacity })}</span>
            <div data-smrt-part={definition.component === 'bundles-of-ten' && group.capacity === 10 ? 'ten-frame' : 'spaces'} aria-hidden="true">
              {#each Array(group.capacity) as _}<span></span>{/each}
            </div>
          {:else}
            {@render line()}
          {/if}
        </li>
      {/each}
    </ul>
  {:else if definition.component === 'sequencing' || definition.component === 'sentence' ||
    definition.component === 'spelling' || definition.component === 'process-order'}
    {@render items(definition.settings.items)}
    {@render line()}
  {:else if definition.component === 'fraction-bar'}
    <div data-smrt-part="spaces" aria-label={t('education-ui.paper.fraction_segments', { count: definition.settings.segments })} role="img">
      {#each Array(definition.settings.segments) as _}<span></span>{/each}
    </div>
  {:else if definition.component === 'extended-writing'}
    <div data-smrt-part="writing">{@render line()}{@render line()}{@render line()}</div>
  {:else if definition.component === 'number-line' || definition.component === 'time-strip'}
    <div data-smrt-part="strip">
      <span>{definition.settings.min}</span>
      <span>{definition.settings.max} {definition.settings.unit ?? ''}</span>
    </div>
  {:else}
    {@render line()}
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  [data-smrt-component="ActivityPaper"] {
    display: grid;
    gap: var(--smrt-spacing-3);
  }

  h2, p, ul, ol {
    margin-block: 0;
  }

  p {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  [data-smrt-part="pieces"] {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2) var(--smrt-spacing-5);
  }

  [data-smrt-part="answer-line"] {
    display: inline-block;
    min-inline-size: 8ch;
    min-block-size: 1.5em;
  }

  [data-smrt-part="writing"] {
    display: grid;
    gap: var(--smrt-spacing-2);
  }

  [data-smrt-part="spaces"] {
    display: flex;
    flex-wrap: wrap;
    margin-block: var(--smrt-spacing-2);
  }

  [data-smrt-part="ten-frame"] {
    display: grid;
    grid-template-columns: repeat(5, 2em);
    margin-block: var(--smrt-spacing-2);
  }

  [data-smrt-part="spaces"] span, [data-smrt-part="ten-frame"] span {
    min-inline-size: 2em;
    min-block-size: 2em;
  }

  [data-smrt-part="strip"] {
    display: flex;
    justify-content: space-between;
    padding-block-start: var(--smrt-spacing-2);
  }

  @media print {
    [data-smrt-part="pieces"], [data-smrt-part="spaces"], [data-smrt-part="ten-frame"] {
      break-inside: avoid;
    }
  }
}
@layer smrt.theme {
  [data-smrt-part="answer-line"] {
    border-block-end: thin solid currentColor;
  }

  [data-smrt-part="spaces"] span, [data-smrt-part="ten-frame"] span {
    border: thin solid currentColor;
  }

  [data-smrt-part="strip"] {
    border-block-start: thin solid currentColor;
  }
}
</style>
