// @vitest-environment jsdom
import type { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import Fixture from './components/assistant/__tests__/LocalizationFixture.svelte';
import AssistantQuestionForm from './components/assistant/AssistantQuestionForm.svelte';
import {
  localizeAssistantQuestion,
  parseAssistantQuestion,
} from './components/assistant/assistant-question.js';

const snapshot = (locale: string) => ({
  locale,
  messages: {} as Record<string, string>,
});

describe('presentation hints on structured questions and package fallbacks', () => {
  it('retains bounded keys/variables, falls back on missing translations, and never mutates wire values', () => {
    const source = {
      kind: 'assistant-question',
      id: 'q',
      prompt: 'Literal prompt',
      promptKey: 'host.prompt',
      variables: { count: 2, invalid: { nested: true } },
      fields: [
        {
          name: 'period',
          label: 'Literal field',
          labelKey: 'host.field',
          type: 'choice',
          options: [
            {
              value: 'wire:month',
              label: 'Literal option',
              labelKey: 'host.option',
              hint: 'Literal hint',
              hintKey: 'host.hint',
              keywords: ['monthly'],
            },
          ],
        },
      ],
    };
    const question = parseAssistantQuestion(source);
    expect(question?.variables).toEqual({ count: 2 });
    expect(question?.fields[0].options[0].hintKey).toBe('host.hint');
    if (!question) throw new Error('Question did not parse');
    const before = JSON.stringify(question);
    const localized = localizeAssistantQuestion(question, (key) =>
      key === 'host.prompt' ? 'Translated prompt' : key,
    );
    expect(localized.prompt).toBe('Translated prompt');
    expect(localized.fields[0].label).toBe('Literal field');
    expect(localized.fields[0].options[0].value).toBe('wire:month');
    expect(localized.fields[0].options[0].keywords).toEqual(['monthly']);
    expect(JSON.stringify(question)).toBe(before);
  });
  it('switches mounted prompts, choices and answered summaries using named variables', async () => {
    let store!: I18nStore;
    const onsubmit = vi.fn();
    const question = {
      kind: 'assistant-question' as const,
      id: 'q',
      prompt: 'Choose a month',
      promptKey: 'host.prompt',
      variables: { count: 2 },
      submitLabel: 'Apply',
      submitLabelKey: 'host.submit',
      fields: [
        {
          name: 'period',
          label: 'Period',
          labelKey: 'host.field',
          type: 'choice' as const,
          options: [
            { value: 'wire:month', label: 'Monthly', labelKey: 'host.option' },
            { value: 'literal', label: 'Literal host option' },
          ],
        },
      ],
    };
    const en = {
      locale: 'en',
      messages: {
        ...snapshot('en').messages,
        'host.prompt': 'Choose from {count} periods',
        'host.field': 'Period',
        'host.option': 'Monthly',
        'host.submit': 'Apply',
      },
    };
    const es = {
      locale: 'es',
      messages: {
        ...snapshot('es').messages,
        'host.prompt': 'Elige entre {count} periodos',
        'host.field': 'Periodo',
        'host.option': 'Mensual',
        'host.submit': 'Aplicar',
      },
    };
    render(Fixture, {
      props: {
        view: AssistantQuestionForm,
        viewProps: { question, onsubmit },
        snapshot: en,
        onstore: (next) => {
          store = next;
        },
      },
    });
    expect(
      screen.getByRole('form', { name: 'Choose from 2 periods' }),
    ).toBeTruthy();
    store.snapshot = es;
    await tick();
    expect(
      screen.getByRole('form', { name: 'Elige entre 2 periodos' }),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('radio', { name: 'Mensual' }));
    expect(
      screen.getByRole('radio', { name: 'Literal host option' }),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(onsubmit).toHaveBeenCalledWith({ period: 'wire:month' });
    expect(screen.getByRole('status').textContent).toContain(
      'Periodo: Mensual',
    );
    store.snapshot = en;
    await tick();
    expect(screen.getByRole('status').textContent).toContain('Period: Monthly');
    expect(question.fields[0].options[0].label).toBe('Monthly');
  });
});
