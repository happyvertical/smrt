import { fireEvent, render, screen } from '@testing-library/svelte';
import { expect, it, vi } from 'vitest';
import { createActivityExample } from '../examples.js';
import { messageCatalog } from '../i18n/catalog.js';
import ActivityLocaleFixture from './ActivityLocaleFixture.svelte';

it('uses a host snapshot without a theme provider and keeps authored labels', async () => {
  const { draft } = createActivityExample('hockey');
  const oncheck = vi.fn();
  const player = render(ActivityLocaleFixture, {
    definition: draft.definition,
    prompt: draft.prompt,
    snapshot: {
      locale: 'fr',
      messages: {
        'education-ui.player.check': 'Vérifier',
        'education-ui.controls.placeIn': 'Placer dans {group}',
      },
    },
    oncheck,
  });

  expect(screen.getByRole('heading', { name: draft.prompt })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Vérifier' })).toBeDisabled();
  await fireEvent.click(screen.getByRole('button', { name: 'Minute 1' }));
  expect(
    screen.getByRole('button', { name: 'Placer dans Group A' }),
  ).toHaveTextContent('Placer dans Group A');
  expect(oncheck).not.toHaveBeenCalled();

  await player.rerender({ snapshot: { locale: 'en', messages: {} } });
  expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Place in Group A' }),
  ).toBeVisible();

  expect(messageCatalog.messages).toEqual(
    expect.arrayContaining([
      { key: 'education-ui.player.check', locale: 'en', template: 'Check' },
      {
        key: 'education-ui.controls.placeIn',
        locale: 'en',
        template: 'Place in {group}',
      },
    ]),
  );
});
