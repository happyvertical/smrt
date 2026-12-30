import {
  ACTIVITY_COMPONENTS,
  evaluateActivityAnswer,
  normalizeActivityAnswer,
} from '@happyvertical/smrt-education/activity';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import ActivityAuthoring from '../ActivityAuthoring.svelte';
import ActivityPlayer from '../ActivityPlayer.svelte';
import { normalizeActivityDraft } from '../activity-draft.js';
import type {
  ActivityEffectContext,
  ActivityFigure,
} from '../activity-ui-types.js';
import { activityExamples, createActivityExample } from '../examples.js';

describe('activity examples', () => {
  it('provides a valid draft and usable practice states for every control', () => {
    const components = new Set();
    for (const { id } of activityExamples) {
      const { draft, sample, incorrect } = createActivityExample(id);
      const { definition, teachingMaterial } = normalizeActivityDraft(draft);
      components.add(definition.component);
      expect(normalizeActivityAnswer(definition, sample)).toEqual(sample);
      expect(evaluateActivityAnswer(definition, sample, teachingMaterial)).toBe(
        incorrect ? 'correct' : 'ungraded',
      );
      if (incorrect) {
        expect(
          evaluateActivityAnswer(definition, incorrect, teachingMaterial),
        ).toBe('incorrect');
      }
    }
    expect(components).toEqual(new Set(ACTIVITY_COMPONENTS));
  });
});

describe('activity views', () => {
  it('focuses the active prompt and waits for a deliberate Check', async () => {
    const { draft, sample } = createActivityExample('hockey');
    const oncheck = vi.fn();
    const oncontinue = vi.fn();
    const player = render(ActivityPlayer, {
      definition: draft.definition,
      prompt: draft.prompt,
      answer: sample,
      oncheck,
      oncontinue,
    });
    expect(screen.getByRole('heading', { name: draft.prompt })).toHaveFocus();
    expect(oncheck).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(oncheck).toHaveBeenCalledExactlyOnceWith(sample);
    await player.rerender({ pending: true });
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Checking…');
    await player.rerender({ pending: false, feedback: { outcome: 'correct' } });
    expect(screen.getByRole('status')).toHaveTextContent('Correct.');
    await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(oncontinue).toHaveBeenCalledOnce();
  });

  it('ends effects immediately when motion or sound preferences change', async () => {
    let listener: (() => void) | undefined;
    const media = {
      matches: false,
      addEventListener: vi.fn((_, handler: () => void) => {
        listener = handler;
      }),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => media),
    );
    try {
      const { draft, sample } = createActivityExample('hockey');
      const renderEffect = createRawSnippet<[ActivityEffectContext]>(() => ({
        render: () => '<span>Rink effect</span>',
      }));
      const player = render(ActivityPlayer, {
        definition: draft.definition,
        prompt: draft.prompt,
        answer: sample,
        feedback: { outcome: 'correct' },
        oncontinue: vi.fn(),
        renderEffect,
      });
      await tick();
      expect(screen.getByText('Rink effect')).toBeVisible();
      media.matches = true;
      listener?.();
      await tick();
      expect(screen.queryByText('Rink effect')).toBeNull();
      expect(screen.getByRole('status')).toHaveTextContent('Correct.');
      expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
      media.matches = false;
      listener?.();
      await tick();
      expect(screen.getByText('Rink effect')).toBeVisible();
      await player.rerender({ quiet: true });
      expect(screen.queryByText('Rink effect')).toBeNull();
      player.unmount();
      expect(media.removeEventListener).toHaveBeenCalledExactlyOnceWith(
        'change',
        listener,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('presents a historical answer with its figure alternative and no actions', () => {
    const { draft, incorrect } = createActivityExample('hockey');
    draft.definition.context = {
      figure: { assetId: 'old-rink', alt: 'Three lines share the rink.' },
    };
    render(ActivityPlayer, {
      definition: draft.definition,
      prompt: draft.prompt,
      answer: incorrect ?? null,
      mode: 'review',
      visualUnavailable: true,
      feedback: { outcome: 'incorrect' },
      oncheck: vi.fn(),
      oncontinue: vi.fn(),
    });
    expect(screen.getByText('Three lines share the rink.')).toBeVisible();
    expect(screen.getByText('Minute 5', { exact: false })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Check' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });

  it('mounts the supplied spatial figure once and keeps a textual fallback', async () => {
    const { draft, sample } = createActivityExample('map-regions');
    draft.definition.context = {
      ...draft.definition.context,
      figure: {
        assetId: 'river-map',
        alt: 'A river divides a forest and a field.',
      },
    };
    const renderAsset = createRawSnippet<[ActivityFigure]>(() => ({
      render: () => '<div>Host map visual</div>',
    }));
    const player = render(ActivityPlayer, {
      definition: draft.definition,
      prompt: draft.prompt,
      answer: sample,
      mode: 'review',
      renderAsset,
    });
    expect(screen.getAllByText('Host map visual')).toHaveLength(1);
    expect(
      screen.getByText('A river divides a forest and a field.'),
    ).toBeVisible();
    await player.rerender({ visualUnavailable: true });
    expect(screen.queryByText('Host map visual')).toBeNull();
    expect(
      screen.getByText('A river divides a forest and a field.'),
    ).toBeVisible();
  });

  it('round-trips host drafts and previews all three local outcomes without draft writes', async () => {
    const onDraft = vi.fn();
    const { draft } = createActivityExample('hockey');
    render(ActivityAuthoring, { draft, ondraft: onDraft });
    expect(onDraft).toHaveBeenCalledExactlyOnceWith(draft);
    const draftEditor = within(
      screen.getByRole('region', { name: 'Activity draft' }),
    );
    const preview = within(
      screen.getByRole('region', { name: 'Activity preview' }),
    );
    const prompt = draftEditor.getByRole('textbox', { name: 'Prompt' });
    await fireEvent.input(prompt, { target: { value: '' } });
    expect(onDraft).toHaveBeenLastCalledWith(null);
    expect(
      draftEditor.getByText(/prompt: expected non-empty text/),
    ).toBeVisible();
    await fireEvent.input(prompt, {
      target: { value: 'Share the ice time equally.' },
    });
    expect(onDraft).toHaveBeenLastCalledWith({
      ...draft,
      prompt: 'Share the ice time equally.',
    });

    await fireEvent.change(
      draftEditor.getByRole('combobox', { name: 'Load an example' }),
      {
        target: { value: 'kittens' },
      },
    );
    expect(onDraft).toHaveBeenLastCalledWith(
      createActivityExample('kittens').draft,
    );
    onDraft.mockClear();
    await fireEvent.click(
      preview.getByRole('button', { name: 'Try incorrect sample' }),
    );
    expect(preview.getByRole('status')).toHaveTextContent('Try again.');
    await fireEvent.click(
      preview.getByRole('button', { name: 'Try correct sample' }),
    );
    expect(preview.getByRole('status')).toHaveTextContent('Correct.');
    await fireEvent.click(
      preview.getByRole('button', { name: 'Try ungraded sample' }),
    );
    expect(preview.getByRole('status')).toHaveTextContent('Requires review.');
    await fireEvent.change(
      preview.getByRole('combobox', { name: 'Preview view' }),
      {
        target: { value: 'review' },
      },
    );
    expect(preview.queryByRole('button', { name: 'Check' })).toBeNull();
    await fireEvent.change(
      preview.getByRole('combobox', { name: 'Preview view' }),
      {
        target: { value: 'paper' },
      },
    );
    expect(preview.getByText('Box of ten')).toBeVisible();
    expect(onDraft).not.toHaveBeenCalled();
  });
  it('exports and reimports the same validated format, including private material', async () => {
    const { draft } = createActivityExample('hockey');
    const onDraft = vi.fn();
    render(ActivityAuthoring, { draft, ondraft: onDraft });
    await fireEvent.click(screen.getByText('Import and export'));
    await fireEvent.click(screen.getByRole('button', { name: 'Export draft' }));
    const output = (
      screen.getByRole('textbox', {
        name: 'Exported draft JSON',
      }) as HTMLTextAreaElement
    ).value;
    expect(JSON.parse(output)).toEqual(draft);
    const changed = JSON.parse(output);
    changed.prompt = 'Give the three groups equal rink time.';
    await fireEvent.input(
      screen.getByRole('textbox', { name: 'Import draft JSON' }),
      {
        target: { value: JSON.stringify(changed) },
      },
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Import draft' }));
    expect(onDraft).toHaveBeenLastCalledWith(changed);
    expect(screen.getByRole('heading', { name: changed.prompt })).toBeVisible();
  });
});
