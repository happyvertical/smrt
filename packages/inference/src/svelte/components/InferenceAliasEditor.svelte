<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import {
  translateInferenceText,
  withInferencePresentation,
} from '../../i18n/presentation.js';
import { M } from '../i18n.js';

const { t } = useI18n();

/**
 * One alias: its ordered candidates, a per-candidate test, and (when
 * editable) reorder, remove, add and save. Candidates name `apiKeyEnv`
 * (a variable) when they need their own key; the editor never takes a key.
 */
import { untrack } from 'svelte';
import type {
  InferenceAliasChange,
  InferenceAliasView,
  InferenceCandidateView,
  InferenceTestResultView,
} from '../types.js';
import { candidateViewLabel } from '../types.js';

interface InferenceAliasEditorProps {
  alias: InferenceAliasView;
  editable: boolean;
  busy: boolean;
  isNew?: boolean;
  onSaveAlias?: (change: InferenceAliasChange) => void;
  onTestCandidate?: (
    candidate: InferenceCandidateView,
  ) => Promise<InferenceTestResultView>;
}

const {
  alias,
  editable,
  busy,
  isNew = false,
  onSaveAlias,
  onTestCandidate,
}: InferenceAliasEditorProps = $props();

let name = $state(untrack(() => alias.name));
let candidates = $state<InferenceCandidateView[]>(
  untrack(() => alias.candidates.map((candidate) => ({ ...candidate }))),
);
let results = $state<Record<number, InferenceTestResultView | 'pending'>>({});
let draft = $state<InferenceCandidateView>({});

function move(index: number, by: number): void {
  const next = index + by;
  if (next < 0 || next >= candidates.length) return;
  const copy = [...candidates];
  [copy[index], copy[next]] = [
    copy[next] as InferenceCandidateView,
    copy[index] as InferenceCandidateView,
  ];
  candidates = copy;
  results = {};
}

function remove(index: number): void {
  candidates = candidates.filter((_, at) => at !== index);
  results = {};
}

function add(): void {
  const candidate: InferenceCandidateView = {};
  for (const member of [
    'provider',
    'preset',
    'alias',
    'model',
    'baseUrl',
    'apiKeyEnv',
  ] as const) {
    const value = draft[member]?.trim();
    if (value) candidate[member] = value;
  }
  if (Object.keys(candidate).length === 0) return;
  candidates = [...candidates, candidate];
  draft = {};
}

async function test(index: number): Promise<void> {
  const candidate = candidates[index];
  if (!onTestCandidate || !candidate) return;
  results = { ...results, [index]: 'pending' };
  try {
    const result = await onTestCandidate(
      $state.snapshot(candidate) as InferenceCandidateView,
    );
    results = { ...results, [index]: result };
  } catch {
    results = {
      ...results,
      [index]: withInferencePresentation(
        {
          reachable: false,
          detail: M['inference.interface.the_test_could_not_run'],
        },
        'detail',
        (t) => t(M['inference.interface.the_test_could_not_run']),
      ),
    };
  }
}

function save(event: SubmitEvent): void {
  event.preventDefault();
  if (!onSaveAlias || !name.trim()) return;
  const change: InferenceAliasChange = {
    name: name.trim(),
    candidates: $state.snapshot(candidates) as InferenceCandidateView[],
  };
  if (alias.description) change.description = alias.description;
  onSaveAlias(change);
}
</script>

<form class="smrt-inference-alias-editor__root" onsubmit={save} data-testid={`inference-alias-${isNew ? 'new' : alias.name}`} data-smrt-component="InferenceAliasEditor">
  <div class="smrt-inference-alias-editor__header" data-smrt-part="header">
    {#if isNew}
      <label>
        <span class="smrt-inference-alias-editor__label" data-smrt-part="label">{t(M["inference.interface.new_alias_name"])}</span>
        <input name="aliasName" bind:value={name} required disabled={busy} />
      </label>
    {:else}
      <strong>{alias.name}</strong>
      <span class="smrt-inference-alias-editor__label" data-smrt-part="label">{alias.source === 'app' ? t(M["inference.interface.app"]) : t(M["inference.interface.config"])}</span>
      {#if alias.description}<span class="smrt-inference-alias-editor__label" data-smrt-part="label">{alias.description}</span>{/if}
    {/if}
  </div>
  <ol class="smrt-inference-alias-editor__list" data-smrt-part="list">
    {#each candidates as candidate, index (index)}
      {@const result = results[index]}
      <li class="smrt-inference-alias-editor__candidate" data-smrt-part="row">
        <code>{candidateViewLabel(candidate)}</code>
        {#if candidate.apiKeyEnv}<span class="smrt-inference-alias-editor__label" data-smrt-part="label">{t(M["inference.interface.key_from"])} {candidate.apiKeyEnv}</span>{/if}
        {#if onTestCandidate && !candidate.alias}
          <button type="button" onclick={() => test(index)} disabled={busy || result === 'pending'}>
            {t(M["inference.interface.test"])}
          </button>
        {/if}
        {#if editable}
          <button type="button" aria-label={t(M["inference.interface.move_up"], { candidate: candidateViewLabel(candidate) })} onclick={() => move(index, -1)} disabled={busy || index === 0}>↑</button>
          <button type="button" aria-label={t(M["inference.interface.move_down"], { candidate: candidateViewLabel(candidate) })} onclick={() => move(index, 1)} disabled={busy || index === candidates.length - 1}>↓</button>
          <button type="button" aria-label={t(M["inference.interface.remove_candidate"], { candidate: candidateViewLabel(candidate) })} onclick={() => remove(index)} disabled={busy}>{t(M["inference.interface.remove"])}</button>
        {/if}
        {#if result && result !== 'pending'}
          <span class="smrt-inference-alias-editor__label" data-smrt-part="label" role="status">
            {result.reachable ? t(M["inference.interface.reachable"]) : result.skipped ? t(M["inference.interface.not_tested"]) : t(M["inference.interface.test_failed"])}: {translateInferenceText(result.detail, t, result, "detail")}
          </span>
        {/if}
      </li>
    {:else}
      <li class="smrt-inference-alias-editor__label" data-smrt-part="label">{t(M["inference.interface.no_candidates_yet"])}</li>
    {/each}
  </ol>
  {#if editable}
    <fieldset class="smrt-inference-alias-editor__add" data-smrt-part="field" disabled={busy}>
      <legend class="smrt-inference-alias-editor__label" data-smrt-part="label">{t(M["inference.interface.add_candidate"])}</legend>
      <input aria-label={t(M["inference.interface.provider"])} placeholder={t(M["inference.interface.provider"])} bind:value={draft.provider} />
      <input aria-label={t(M["inference.interface.preset"])} placeholder={t(M["inference.interface.preset"])} bind:value={draft.preset} />
      <input aria-label={t(M["inference.interface.nested_alias"])} placeholder={t(M["inference.interface.alias"])} bind:value={draft.alias} />
      <input aria-label={t(M["inference.interface.model"])} placeholder={t(M["inference.interface.model"])} bind:value={draft.model} />
      <input aria-label={t(M["inference.interface.base_url"])} placeholder={t(M["inference.interface.base_url"])} bind:value={draft.baseUrl} />
      <input aria-label={t(M["inference.interface.key_variable"])} placeholder={t(M["inference.interface.key_variable_e_g_openrouter_api_key"])} bind:value={draft.apiKeyEnv} />
      <button type="button" onclick={add}>{t(M["inference.interface.add"])}</button>
    </fieldset>
    <div class="smrt-inference-alias-editor__actions" data-smrt-part="actions">
      <button type="submit" disabled={busy || !onSaveAlias || candidates.length === 0}>{t(M["inference.interface.save_alias"])}</button>
      {#if !isNew && alias.source === 'app'}
        <button
          type="button"
          disabled={busy || !onSaveAlias}
          onclick={() => onSaveAlias?.({ name: alias.name, candidates: null })}
        >
          {alias.inConfig ? t(M["inference.interface.revert_to_config"]) : t(M["inference.interface.remove_alias"])}
        </button>
      {/if}
    </div>
  {/if}
</form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-inference-alias-editor__root { min-inline-size: 0; overflow-wrap: anywhere; }
  .smrt-inference-alias-editor__root :global(input), .smrt-inference-alias-editor__root :global(select), .smrt-inference-alias-editor__root :global(textarea) { max-inline-size: 100%; min-inline-size: 0; box-sizing: border-box; }
  .smrt-inference-alias-editor__root :global(button) { white-space: normal; overflow-wrap: anywhere; }

  .smrt-inference-alias-editor__root {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    padding: 0.5rem 0;
  }
  .smrt-inference-alias-editor__header,
  .smrt-inference-alias-editor__candidate,
  .smrt-inference-alias-editor__actions {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .smrt-inference-alias-editor__list {
    margin: 0;
    padding-inline-start: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .smrt-inference-alias-editor__add {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    padding: 0;
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-inference-alias-editor__root {
    border-bottom: var(--smrt-hairline);
  }
  .smrt-inference-alias-editor__add {
    border: none;
  }
  .smrt-inference-alias-editor__label {
    font-size: 0.8125rem;
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
