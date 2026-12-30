<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import './i18n/view-messages.js';
import {
  type ActivityAnswer,
  type ActivityDefinition,
  type ActivityTeachingMaterial,
  evaluateActivityAnswer,
  normalizeActivityAnswer,
  normalizeActivityDefinition,
} from '@happyvertical/smrt-education/activity';
import {
  FormGroup,
  Input,
  Select,
  Textarea,
} from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount, untrack } from 'svelte';
import ActivityPaper from './ActivityPaper.svelte';
import ActivityPlayer from './ActivityPlayer.svelte';
import ActivitySettingsEditor from './ActivitySettingsEditor.svelte';
import { normalizeActivityDraft } from './activity-draft.js';
import type {
  ActivityAuthoringProps,
  ActivityDraft,
  ActivityFeedback,
} from './activity-ui-types.js';
import {
  type ActivityExample,
  activityExamples,
  createActivityExample,
} from './examples.js';

type MarkingKind = ActivityTeachingMaterial['marking']['kind'] | 'none';
type Editor = {
  definition: Omit<ActivityDefinition, 'settings'> & {
    settings: Record<string, unknown>;
  };
  prompt: string;
  marking: MarkingKind;
  markingData: string;
  hints?: string[];
  workedSolution: string;
  sameLesson: string;
  laterLesson: string;
};
type Preview = 'learner' | 'review' | 'paper';

let { draft, ondraft, renderAsset, renderPreview }: ActivityAuthoringProps =
  $props();
const { t } = useI18n();
const starter = createActivityExample('hockey');
let selectedExample = $state.raw<ActivityExample | null>(
  untrack(() => (draft ? null : starter)),
);
let current = $state.raw(toEditor(untrack(() => draft ?? starter.draft)));
let imported = $state('');
let exported = $state('');
let importError = $state<{ message: string } | { invalidJson: true }>();
let view = $state<Preview>('learner');
let answer = $state.raw<ActivityAnswer | null>(null);
let submitted = $state.raw<ActivityAnswer | null>(null);
let feedback = $state.raw<ActivityFeedback>();
let editedSinceCheck = $state(false);
let hintsUsed = $state(0);
let lastEmitted: string | undefined;
let lastReceived = untrack(() => draft);

const validation = $derived(validate(current));
const candidate = $derived(validation.draft);
const previewDefinition = $derived.by(() => {
  try {
    return normalizeActivityDefinition(current.definition);
  } catch {
    return null;
  }
});
const marking = $derived(candidate?.teachingMaterial);
const authoredHints = $derived(current.hints ?? []);
const figure = $derived(current.definition.context?.figure);
const theme = $derived(current.definition.theme);
const exampleAnswer = $derived(
  normalizeSample(
    marking?.marking.kind === 'accepted'
      ? marking.marking.answers[0]
      : selectedExample?.sample,
  ),
);
const candidateCorrect = $derived(scoredSample(exampleAnswer, 'correct'));
const candidateIncorrect = $derived(
  scoredSample(normalizeSample(selectedExample?.incorrect), 'incorrect'),
);

$effect(() => {
  if (!draft || draft === lastReceived) return;
  lastReceived = draft;
  if (JSON.stringify(draft) === lastEmitted) return;
  untrack(() => {
    if (!draft) return;
    replace(draft, null);
    emitDraft();
  });
});

onMount(emitDraft);

function toEditor(next: ActivityDraft): Editor {
  const material = next.teachingMaterial;
  const marking = material?.marking;
  return {
    definition: $state.snapshot(next.definition),
    prompt: next.prompt,
    marking: marking?.kind ?? 'none',
    markingData: JSON.stringify(
      marking?.kind === 'accepted'
        ? marking.answers
        : marking?.kind === 'group-counts'
          ? marking.counts
          : [],
      null,
      2,
    ),
    hints: material?.hints?.slice(),
    workedSolution: material?.workedSolution ?? '',
    sameLesson: material?.followUps?.sameLessonQuestionRevisionId ?? '',
    laterLesson: material?.followUps?.laterQuestionRevisionId ?? '',
  };
}

function validate(editor: Editor): { draft?: ActivityDraft; error?: string } {
  try {
    let markingResult: unknown = { kind: 'manual' };
    if (editor.marking === 'accepted' || editor.marking === 'group-counts') {
      const field = editor.marking === 'accepted' ? 'answers' : 'counts';
      try {
        markingResult = {
          kind: editor.marking,
          [field]: JSON.parse(editor.markingData),
        };
      } catch {
        return {
          error: t('education-ui.authoring.marking_json_invalid', {
            path: `teachingMaterial.marking.${field}`,
          }),
        };
      }
    }
    const hasHelp =
      editor.hints ||
      editor.workedSolution ||
      editor.sameLesson ||
      editor.laterLesson;
    return {
      draft: normalizeActivityDraft({
        definition: editor.definition,
        prompt: editor.prompt,
        teachingMaterial:
          editor.marking !== 'none' || hasHelp
            ? {
                marking: markingResult,
                ...(editor.hints ? { hints: editor.hints } : {}),
                ...(editor.workedSolution
                  ? { workedSolution: editor.workedSolution }
                  : {}),
                ...(editor.sameLesson || editor.laterLesson
                  ? {
                      followUps: {
                        sameLessonQuestionRevisionId: editor.sameLesson,
                        laterQuestionRevisionId: editor.laterLesson,
                      },
                    }
                  : {}),
              }
            : undefined,
      }),
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function resetPreview() {
  answer = null;
  submitted = null;
  feedback = undefined;
  editedSinceCheck = false;
  hintsUsed = 0;
}

function change(next: Editor) {
  current = next;
  exported = '';
  emitDraft();
}

function emitDraft() {
  if (!ondraft) return;
  const result = validate(current).draft ?? null;
  lastEmitted = JSON.stringify(result);
  ondraft(result);
}

function changeDefinition(next: Editor['definition'], reset = false) {
  if (reset) resetPreview();
  change({ ...current, definition: next });
}

function replace(next: ActivityDraft, example: ActivityExample | null) {
  selectedExample = example;
  current = toEditor(next);
  exported = '';
  resetPreview();
}

function selectExample(id: string) {
  if (!id) return;
  const example = createActivityExample(id);
  replace(example.draft, example);
  change(current);
  importError = undefined;
}

function importDraft() {
  try {
    let decoded: unknown;
    try {
      decoded = JSON.parse(imported);
    } catch {
      importError = { invalidJson: true };
      return;
    }
    replace(normalizeActivityDraft(decoded), null);
    change(current);
    importError = undefined;
    imported = '';
  } catch (error) {
    importError = {
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

function setSection(
  key: 'theme' | 'context',
  data: Editor['definition']['theme'] | Editor['definition']['context'],
) {
  changeDefinition({ ...current.definition, [key]: data });
}

function setFigure(field: 'assetId' | 'alt', value: string) {
  const next = { assetId: '', alt: '', ...figure, [field]: value };
  const text = current.definition.context?.text;
  setSection(
    'context',
    text || next.assetId || next.alt
      ? {
          text,
          figure: next.assetId || next.alt ? next : undefined,
        }
      : undefined,
  );
}

function normalizeSample(sample: ActivityAnswer | null | undefined) {
  if (!previewDefinition || !sample) return null;
  try {
    return normalizeActivityAnswer(previewDefinition, sample);
  } catch {
    return null;
  }
}

function scoredSample(
  sample: ActivityAnswer | null,
  outcome: 'correct' | 'incorrect',
) {
  if (!previewDefinition || !sample || !marking) return null;
  return evaluateActivityAnswer(previewDefinition, sample, marking) === outcome
    ? sample
    : null;
}

function check(sample: ActivityAnswer, manual = false) {
  if (!previewDefinition) return;
  editedSinceCheck = false;
  submitted = normalizeActivityAnswer(previewDefinition, sample);
  feedback = {
    outcome: evaluateActivityAnswer(
      previewDefinition,
      submitted,
      manual ? undefined : marking,
    ),
  };
}

function loadSample(sample: ActivityAnswer, manual = false) {
  answer = sample;
  check(sample, manual);
}

function updateMarking(kind: MarkingKind) {
  let next = '';
  if (kind === 'accepted')
    next = JSON.stringify(answer ? [answer] : [], null, 2);
  if (kind === 'group-counts') {
    const groups = current.definition.settings.groups as { id: string }[];
    next = JSON.stringify(
      Object.fromEntries(groups.map(({ id }) => [id, 0])),
      null,
      2,
    );
  }
  change({ ...current, marking: kind, markingData: next });
}
</script>

{#snippet shortField(label: string, value: string | undefined, update: (text: string) => void)}
  <FormGroup {label}>
    <Input value={value ?? ''} oninput={(event) => update(event.currentTarget.value)} />
  </FormGroup>
{/snippet}

{#snippet longField(label: string, value: string | undefined, update: (text: string) => void, rows = 3)}
  <FormGroup {label}>
    <Textarea {rows} value={value ?? ''} oninput={(event) => update(event.currentTarget.value)} />
  </FormGroup>
{/snippet}

<div data-smrt-component="ActivityAuthoring">
  <section aria-label={t('education-ui.authoring.draft_region')}>
    <FormGroup label={t('education-ui.authoring.load_example')}>
      <Select value={selectedExample?.id ?? ''} onchange={(event) => selectExample(event.currentTarget.value)}>
        <option value="">{t('education-ui.authoring.choose_example')}</option>
        {#each activityExamples as entry (entry.id)}
          <option value={entry.id}>{entry.label}</option>
        {/each}
      </Select>
    </FormGroup>
    {@render longField(t('education-ui.authoring.prompt'), current.prompt, (text) => change({ ...current, prompt: text }))}
    {@render longField(t('education-ui.authoring.accessible_instructions'), current.definition.instructions,
      (instructions) => changeDefinition({ ...current.definition, instructions }))}
    <details>
      <summary>{t('education-ui.authoring.interaction_settings')}</summary>
      <ActivitySettingsEditor component={current.definition.component} settings={current.definition.settings}
        onsettings={(settings) => changeDefinition({ ...current.definition, settings }, true)} />
    </details>
    <details>
      <summary>{t('education-ui.authoring.context_theme')}</summary>
      {@render longField(t('education-ui.authoring.passage'), current.definition.context?.text, (text) => {
        setSection('context', text || figure ? { text: text || undefined, figure } : undefined);
      })}
      {@render shortField(t('education-ui.authoring.figure_asset_id'), figure?.assetId, (value) => setFigure('assetId', value))}
      {@render longField(t('education-ui.authoring.figure_alt'), figure?.alt, (value) => setFigure('alt', value))}
      {@render shortField(t('education-ui.authoring.theme_id'), theme?.id, (id) => setSection('theme',
        id || theme?.revision ? { id, revision: theme?.revision ?? '' } : undefined))}
      {@render shortField(t('education-ui.authoring.theme_revision'), theme?.revision, (revision) => setSection('theme',
        theme?.id || revision ? { id: theme?.id ?? '', revision } : undefined))}
    </details>
    <details>
      <summary>{t('education-ui.authoring.paper_equivalent')}</summary>
      {@render shortField(t('education-ui.authoring.paper_reference'), current.definition.paper.reference, (reference) =>
        changeDefinition({ ...current.definition, paper: { ...current.definition.paper, reference } }))}
      {@render longField(t('education-ui.authoring.paper_instructions'), current.definition.paper.instructions, (instructions) =>
        changeDefinition({ ...current.definition, paper: { ...current.definition.paper, instructions } }))}
    </details>
    <details>
      <summary>{t('education-ui.authoring.private_teaching_material')}</summary>
      <FormGroup label={t('education-ui.authoring.marking_method')}>
        <Select value={current.marking} onchange={(event) => updateMarking(event.currentTarget.value as MarkingKind)}>
          <option value="none">{t('education-ui.authoring.no_marking')}</option>
          <option value="manual">{t('education-ui.authoring.manual_marking')}</option>
          <option value="accepted">{t('education-ui.authoring.accepted_marking')}</option>
          {#if ['counters', 'equal-groups', 'bundles-of-ten'].includes(current.definition.component)}
            <option value="group-counts">{t('education-ui.authoring.group_count_marking')}</option>
          {/if}
        </Select>
      </FormGroup>
      {#if current.marking === 'accepted' || current.marking === 'group-counts'}
        {@render longField(current.marking === 'accepted' ? t('education-ui.authoring.accepted_answers_json') : t('education-ui.authoring.group_counts_json'),
          current.markingData, (markingData) => change({ ...current, markingData }), 6)}
        {#if current.marking === 'accepted' && answer}
          <Button variant="secondary" onclick={() => {
            const previous = marking?.marking.kind === 'accepted' ? marking.marking.answers : [];
            change({ ...current, markingData: JSON.stringify([...previous, answer], null, 2) });
          }}>{t('education-ui.authoring.accept_preview_answer')}</Button>
        {/if}
      {/if}
      {#each authoredHints as hint, index}
        {@render longField(t('education-ui.authoring.hint_label', { index: index + 1 }), hint, (text) => change({ ...current,
          hints: authoredHints.map((entry, i) => i === index ? text : entry) }))}
        <Button variant="ghost" onclick={() => change({ ...current,
          hints: authoredHints.filter((_, i) => i !== index) })}>{t('education-ui.authoring.remove_hint', { index: index + 1 })}</Button>
      {/each}
      <Button variant="secondary" onclick={() => change({ ...current, hints: [...authoredHints, ''] })}>{t('education-ui.authoring.add_hint')}</Button>
      {@render longField(t('education-ui.authoring.worked_solution'), current.workedSolution, (workedSolution) => change({ ...current, workedSolution }))}
      {@render shortField(t('education-ui.authoring.same_lesson_practice_revision'), current.sameLesson, (sameLesson) => change({ ...current, sameLesson }))}
      {@render shortField(t('education-ui.authoring.later_practice_revision'), current.laterLesson, (laterLesson) => change({ ...current, laterLesson }))}
    </details>
    <p role="status" data-smrt-part="validation">{validation.error ?? ''}</p>
    <details>
      <summary>{t('education-ui.authoring.import_export')}</summary>
      {@render longField(t('education-ui.authoring.import_draft_json'), imported, (text) => { imported = text; }, 6)}
      <div data-smrt-part="actions">
        <Button variant="secondary" onclick={importDraft}>{t('education-ui.authoring.import_draft')}</Button>
        <Button variant="secondary" disabled={!candidate}
          onclick={() => { exported = JSON.stringify(candidate, null, 2); }}>{t('education-ui.authoring.export_draft')}</Button>
      </div>
      <p role="status">{importError && ('message' in importError ? importError.message : t('education-ui.authoring.draft_json_invalid'))}</p>
      {#if exported}
        <FormGroup label={t('education-ui.authoring.exported_draft_json')}>
          <Textarea rows={8} value={exported} readonly />
        </FormGroup>
      {/if}
    </details>
  </section>

  <section aria-label={t('education-ui.authoring.preview_region')}>
    <FormGroup label={t('education-ui.authoring.preview_view')}>
      <Select value={view} onchange={(event) => { view = event.currentTarget.value as Preview; }}>
        <option value="learner">{t('education-ui.authoring.learner_view')}</option>
        <option value="review">{t('education-ui.authoring.parent_review_view')}</option>
        <option value="paper">{t('education-ui.authoring.paper_view')}</option>
      </Select>
    </FormGroup>
    {#if previewDefinition && current.prompt.trim()}
      {#if view === 'paper'}
        <ActivityPaper definition={previewDefinition} prompt={current.prompt} {renderAsset} />
      {:else}
        {@const definition = previewDefinition}
        <div data-smrt-part="actions" aria-label={t('education-ui.authoring.samples')} role="group">
          {#if candidateCorrect}
            <Button variant="secondary" onclick={() => candidateCorrect && loadSample(candidateCorrect)}>{t('education-ui.authoring.correct_sample')}</Button>
          {/if}
          {#if candidateIncorrect}
            <Button variant="secondary" onclick={() => candidateIncorrect && loadSample(candidateIncorrect)}>{t('education-ui.authoring.incorrect_sample')}</Button>
          {/if}
          {#if exampleAnswer}
            <Button variant="secondary" onclick={() => exampleAnswer && loadSample(exampleAnswer, true)}>{t('education-ui.authoring.ungraded_sample')}</Button>
          {/if}
        </div>
        {#snippet preview()}
          <ActivityPlayer {definition} prompt={current.prompt} activityKey={definition.component}
          mode={view === 'review' ? 'review' : 'preview'} answer={view === 'review' ? submitted : answer}
          feedback={view === 'review' || !editedSinceCheck ? feedback : undefined}
          hints={marking?.hints?.slice(0, hintsUsed)} workedSolution={hintsUsed > (marking?.hints?.length ?? 0) ? marking?.workedSolution : undefined}
          onanswer={(next) => { answer = next; editedSinceCheck = true; }}
          oncheck={check} onhint={hintsUsed < (marking?.hints?.length ?? 0) + Number(Boolean(marking?.workedSolution))
            ? () => { hintsUsed += 1; } : undefined} {renderAsset} />
        {/snippet}
        {#if renderPreview}
          {@render renderPreview(definition, preview)}
        {:else}
          {@render preview()}
        {/if}
      {/if}
    {/if}
  </section>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  [data-smrt-component="ActivityAuthoring"] {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));
    align-items: start;
    gap: var(--smrt-spacing-5);
  }

  details, [data-smrt-part="actions"] {
    margin-block-end: var(--smrt-spacing-3);
  }

  summary {
    cursor: pointer;
    padding-block: var(--smrt-spacing-2);
  }

  [data-smrt-part="actions"] {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }

  [data-smrt-part="validation"]:empty {
    display: none;
  }
}
@layer smrt.theme {
  [data-smrt-part="validation"] {
    color: var(--smrt-color-error);
  }
}
</style>
