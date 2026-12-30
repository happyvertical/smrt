<script lang="ts">
import type { ActivityPassageRange } from '@happyvertical/smrt-education/activity';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { L } from '../i18n/control-messages.js';
import ChoiceControl from './ChoiceControl.svelte';

const { t } = useI18n();

let {
  text,
  options,
  ids,
  disabled,
  review,
  onchange,
}: {
  text: string;
  options: ActivityPassageRange[];
  ids: string[];
  disabled: boolean;
  review: boolean;
  onchange: (ids: string[]) => void;
} = $props();

const chunks = $derived.by(() => {
  const result: { text: string; range?: ActivityPassageRange }[] = [];
  let start = 0;
  for (const range of options.toSorted(
    (left, right) => left.start - right.start,
  )) {
    if (range.start > start)
      result.push({ text: text.slice(start, range.start) });
    result.push({ text: text.slice(range.start, range.end), range });
    start = range.end;
  }
  if (start < text.length) result.push({ text: text.slice(start) });
  return result;
});

function toggle(id: string) {
  onchange(
    options
      .filter((option) =>
        option.id === id ? !ids.includes(id) : ids.includes(option.id),
      )
      .map((option) => option.id),
  );
}
</script>

<fieldset>
  <legend>{t(L['education-ui.controls.highlight.label'])}</legend>
  <p data-smrt-part="highlight-passage">{#each chunks as chunk}{#if !chunk.range}{chunk.text}{:else if review}{#if ids.includes(chunk.range.id)}<mark data-smrt-part="highlight-selection">{chunk.text}</mark>{:else}{chunk.text}{/if}{:else}{@const range = chunk.range}<Button
    class="smrt-activity__highlight"
    variant={ids.includes(range.id) ? 'primary' : 'secondary'}
    density="touch"
    labelWhitespace="trim"
    aria-label={chunk.text.trim() === range.label ? undefined : t(L['education-ui.controls.highlight.option'], { text: chunk.text.trim(), label: range.label }).trim()}
    aria-pressed={ids.includes(range.id)}
    {disabled}
    onclick={() => toggle(range.id)}
  >{chunk.text}</Button>{/if}{/each}</p>
  {#if review}
    <ChoiceControl label={t(L['education-ui.controls.highlight.selected_parts'])} {options} {ids} {disabled} {review} onchange={onchange} />
  {:else}
    <details>
      <summary>{t(L['education-ui.controls.highlight.choose_list'])}</summary>
      <ChoiceControl label={t(L['education-ui.controls.highlight.passage_parts'])} {options} {ids} {disabled} multiple onchange={onchange} />
    </details>
  {/if}
</fieldset>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  fieldset {
    min-inline-size: 0;
  }

  [data-smrt-part='highlight-passage'] {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  :global(button.smrt-activity__highlight) {
    display: inline;
    max-inline-size: 100%;
    min-block-size: var(--smrt-control-hit-size);
    white-space: pre-wrap;
  }

  summary {
    min-block-size: var(--smrt-control-hit-size);
    align-content: center;
    cursor: pointer;
  }
}

@layer smrt.theme {
  [data-smrt-part='highlight-selection'],
  :global(button.smrt-activity__highlight[aria-pressed='true']) {
    text-decoration: underline;
    text-decoration-thickness: 0.125rem;
  }
}
</style>
