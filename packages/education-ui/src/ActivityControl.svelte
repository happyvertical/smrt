<script lang="ts">
import type {
  ActivityAnswer,
  ActivityDefinition,
  ActivityPartAnswer,
} from '@happyvertical/smrt-education/activity';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import ArrangementControl from './controls/ArrangementControl.svelte';
import ChoiceControl from './controls/ChoiceControl.svelte';
import EntryControl from './controls/EntryControl.svelte';
import FractionControl from './controls/FractionControl.svelte';
import GroupControl from './controls/GroupControl.svelte';
import HighlightControl from './controls/HighlightControl.svelte';
import IntervalControl from './controls/IntervalControl.svelte';
import PointControl from './controls/PointControl.svelte';
import RegionControl from './controls/RegionControl.svelte';
import ScaleControl from './controls/ScaleControl.svelte';
import SequenceControl from './controls/SequenceControl.svelte';
import { L } from './i18n/control-messages.js';

const { t } = useI18n();

let {
  definition,
  answer,
  mode = 'learner',
  disabled: locked = false,
  onanswer,
  renderFigure,
}: {
  definition: ActivityDefinition;
  answer: ActivityAnswer | null;
  mode?: 'learner' | 'preview' | 'review';
  disabled?: boolean;
  onanswer?: (answer: ActivityAnswer | null) => void;
  /** Optional visual supplied by the host for a map or diagram. */
  renderFigure?: Snippet;
} = $props();

const review = $derived(mode === 'review');
const disabled = $derived(locked || review || !onanswer);
const trueFalse = $derived([
  { id: 'true', label: t(L['education-ui.controls.true']) },
  { id: 'false', label: t(L['education-ui.controls.false']) },
]);
const parts = $derived(
  answer?.kind === 'multipart'
    ? new Map(Object.entries(answer.parts))
    : new Map<string, ActivityPartAnswer>(),
);

function change(value: ActivityAnswer | null) {
  if (!disabled) onanswer?.(value);
}

function changeEntry(value: string | number | null) {
  if (value === null || value === '') change(null);
  else if (typeof value === 'number') change({ kind: 'numeric', value });
  else change({ kind: 'text', text: value });
}

function changePart(id: string, value: ActivityPartAnswer | null) {
  const next = new Map(parts);
  if (value) next.set(id, value);
  else next.delete(id);
  change(
    next.size ? { kind: 'multipart', parts: Object.fromEntries(next) } : null,
  );
}
</script>

<div data-smrt-component="ActivityControl" data-activity-component={definition.component} data-activity-mode={mode}>
  {#key definition}
    {#if definition.component === 'short-text' || definition.component === 'extended-writing'}
      <EntryControl
        label={t(L['education-ui.controls.answer'])}
        kind={definition.component === 'short-text' ? 'text' : 'writing'}
        settings={definition.settings}
        value={answer?.kind === 'text' ? answer.text : null}
        {disabled}
        {review}
        onchange={changeEntry}
      />
    {:else if definition.component === 'numeric'}
      <EntryControl
        label={t(L['education-ui.controls.answer'])}
        kind="numeric"
        settings={definition.settings}
        value={answer?.kind === 'numeric' ? answer.value : null}
        {disabled}
        {review}
        onchange={changeEntry}
      />
    {:else if definition.component === 'multipart'}
      <fieldset>
        <legend>{t(L['education-ui.controls.parts'])}</legend>
        {#each definition.settings.parts as part (part.id)}
          {@const current = parts.get(part.id)}
          {#if part.kind === 'selection'}
            <ChoiceControl
              label={part.label}
              options={part.options}
              ids={current?.kind === 'selection' ? current.ids : []}
              {disabled}
              {review}
              onchange={(ids) => changePart(part.id, ids.length ? { kind: 'selection', ids } : null)}
            />
          {:else}
            <EntryControl
              label={part.label}
              kind={part.kind}
              settings={part}
              value={current?.kind === 'text' ? current.text : current?.kind === 'numeric' ? current.value : null}
              {disabled}
              {review}
              onchange={(value) => changePart(part.id, value === null || value === ''
                ? null : typeof value === 'number' ? { kind: 'numeric', value } : { kind: 'text', text: value })}
            />
          {/if}
        {/each}
      </fieldset>
    {:else if definition.component === 'highlight'}
      <HighlightControl
        text={definition.context.text}
        options={definition.settings.options}
        ids={answer?.kind === 'selection' ? answer.ids : []}
        {disabled}
        {review}
        onchange={(ids) => change({ kind: 'selection', ids })}
      />
    {:else if definition.component === 'map-regions'}
      <RegionControl
        options={definition.settings.options}
        ids={answer?.kind === 'selection' ? answer.ids : []}
        {disabled}
        {review}
        {renderFigure}
        onchange={(ids) => change({ kind: 'selection', ids })}
      />
    {:else if definition.component === 'true-false' || definition.component === 'single-choice' ||
      definition.component === 'multi-choice' || definition.component === 'symbol'}
      <ChoiceControl
        label={definition.component === 'symbol' ? t(L['education-ui.controls.symbols']) : t(L['education-ui.controls.answer_choices'])}
        multiple={definition.component === 'multi-choice'}
        options={definition.component === 'true-false' ? trueFalse : definition.settings.options}
        ids={answer?.kind === 'selection' ? answer.ids : []}
        {disabled}
        {review}
        onchange={(ids) => change({ kind: 'selection', ids })}
      />
    {:else if definition.component === 'matching' || definition.component === 'word-bank' ||
      definition.component === 'blanks' || definition.component === 'punctuation'}
      <ArrangementControl
        items={definition.settings.items}
        destinations={definition.settings.targets}
        assignments={answer?.kind === 'matches' ? answer.matches : {}}
        layout={definition.component === 'matching' ? 'pairs' : 'slots'}
        {disabled}
        {review}
        onchange={(matches) => change({ kind: 'matches', matches })}
      />
    {:else if definition.component === 'shape-placement' || definition.component === 'diagram-labels'}
      <GroupControl
        spatial={definition.component === 'shape-placement' ? 'shapes' : 'labels'}
        {renderFigure}
        items={definition.settings.items}
        groups={definition.settings.targets.map((target) => ({ ...target, capacity: 1 }))}
        placements={answer?.kind === 'matches' ? answer.matches : {}}
        {disabled}
        {review}
        onchange={(matches) => change({ kind: 'matches', matches })}
      />
    {:else if definition.component === 'sorting' || definition.component === 'counters' ||
      definition.component === 'equal-groups' || definition.component === 'bundles-of-ten' || definition.component === 'classification'}
      <GroupControl
        items={definition.settings.items}
        groups={definition.settings.groups}
        bundles={definition.component === 'bundles-of-ten'}
        placements={answer?.kind === 'placement' ? answer.placements : {}}
        {disabled}
        {review}
        onchange={(placements) => change({ kind: 'placement', placements })}
      />
    {:else if definition.component === 'sequencing' || definition.component === 'sentence' ||
      definition.component === 'spelling' || definition.component === 'process-order'}
      <SequenceControl
        items={definition.settings.items}
        ids={answer?.kind === 'sequence' ? answer.ids : []}
        {disabled}
        {review}
        onchange={(ids) => change({ kind: 'sequence', ids })}
      />
    {:else if definition.component === 'number-line' || definition.component === 'clock'}
      <ScaleControl
        clock={definition.component === 'clock'}
        settings={definition.settings}
        value={answer?.kind === 'numeric' ? answer.value : null}
        {disabled}
        {review}
        onchange={changeEntry}
      />
    {:else if definition.component === 'fraction-bar'}
      <FractionControl
        segments={definition.settings.segments}
        indices={answer?.kind === 'segments' ? answer.indices : []}
        {disabled}
        {review}
        onchange={(indices) => change({ kind: 'segments', indices })}
      />
    {:else if definition.component === 'time-strip'}
      <IntervalControl
        settings={definition.settings}
        intervals={answer?.kind === 'intervals' ? answer.intervals : []}
        {disabled}
        {review}
        onchange={(intervals) => change({ kind: 'intervals', intervals })}
      />
    {:else if definition.component === 'map-point'}
      <PointControl
        {renderFigure}
        step={definition.settings.step}
        point={answer?.kind === 'point' ? answer : null}
        {disabled}
        {review}
        onchange={(point) => change(point && { kind: 'point', ...point })}
      />
    {/if}
  {/key}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  [data-smrt-component='ActivityControl'] {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
  fieldset {
    display: grid;
    min-inline-size: 0;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
}

</style>
