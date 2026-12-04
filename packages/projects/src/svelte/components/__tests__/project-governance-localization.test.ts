// @vitest-environment jsdom
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../i18n/catalog.js';
import { ProjectQuestion } from '../../../models/ProjectQuestion.js';
import Fixture from './ProjectGovernanceLocalizationFixture.svelte';

function snapshot(locale: 'en' | 'es') {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((entry) => entry.locale === locale)
        .map(({ key, template }) => [key, template]),
    ),
  };
}

it.each([
  'list',
  'interview',
] as const)('%s localizes the reserved Other while preserving serialized authored choices', async (component) => {
  const model = new ProjectQuestion({
    questionOptions: [
      { id: 'authored', label: 'Other' },
      { id: 'key-like', label: 'projects.governance.other' },
    ],
  });
  const store = createI18nContext(snapshot('en'));
  const onanswer = vi.fn();
  const { container } = render(Fixture, {
    props: {
      store,
      component,
      questions: [
        {
          id: 'owner-question',
          prompt: 'Which option?',
          status: 'open',
          revision: 4,
          canResolve: true,
          options: JSON.parse(JSON.stringify(model.getOptions())),
        },
      ],
      onanswer,
    },
  });
  expect(
    screen.getAllByRole('radio', { name: 'Other' }).map((radio) => {
      return (radio as HTMLInputElement).value;
    }),
  ).toEqual(['authored', 'other']);

  store.snapshot = snapshot('es');
  await tick();
  const authored = screen.getByRole('radio', { name: 'Other' });
  const keyLike = screen.getByRole('radio', {
    name: 'projects.governance.other',
  });
  const other = screen.getByRole('radio', { name: 'Otra opción' });
  expect(authored).toHaveAttribute('value', 'authored');
  expect(keyLike).toHaveAttribute('value', 'key-like');
  expect(other).toHaveAttribute('value', 'other');
  const submit = container.querySelector<HTMLButtonElement>(
    'form button[type="submit"]',
  );
  if (!submit) throw new Error('Missing answer submission control.');

  await userEvent.click(authored);
  await userEvent.click(submit);
  expect(onanswer).toHaveBeenLastCalledWith({
    id: 'owner-question',
    answer: 'Other',
    selectedOptionId: 'authored',
    expectedRevision: 4,
  });
  onanswer.mockClear();

  await userEvent.click(other);
  await userEvent.click(submit);
  expect(onanswer).not.toHaveBeenCalled();
  await userEvent.type(screen.getByRole('textbox'), 'Solución alternativa');
  await userEvent.click(submit);
  expect(onanswer).toHaveBeenCalledExactlyOnceWith({
    id: 'owner-question',
    answer: 'Solución alternativa',
    selectedOptionId: 'other',
    expectedRevision: 4,
  });
});

it.each([
  'list',
  'interview',
] as const)('%s leaves questions without authored options as free text', (component) => {
  const model = new ProjectQuestion();
  expect(model.getOptions()).toEqual([]);
  render(Fixture, {
    props: {
      store: createI18nContext(snapshot('es')),
      component,
      questions: [
        {
          id: 'free-text',
          prompt: '¿Cómo seguimos?',
          status: 'open',
          revision: 1,
          canResolve: true,
          options: model.getOptions(),
        },
      ],
      onanswer: vi.fn(),
    },
  });
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.getByRole('textbox')).toBeRequired();
});
