import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { expect, it } from 'vitest';
import Fixture from './phase-ten-overview.fixture.svelte';

it('uses a single stock title with unchanged arguments in grid and browser/server assistant', async () => {
  const { container, component } = render(Fixture);
  const headings = () =>
    [...container.querySelectorAll('.smrt-overview__title')].map((h) =>
      h.textContent?.trim(),
    );
  expect(headings()).toContain('Event records');
  component.setLocale('es');
  await tick();
  const title = 'Registros de Evento {model}';
  expect(headings()).toContain(title);
  const descriptions = component.describeTitles();
  expect(descriptions).toHaveLength(2);
  for (const description of descriptions) {
    expect(description).toMatchObject({
      id: 'latest',
      title,
      options: { model: 'events:Event', title: 'Event records' },
    });
  }
});

it('clears an optional stored stock title when the real options editor omits it', async () => {
  const view = render(Fixture);
  await userEvent.click(
    screen.getByRole('button', { name: 'Configure Event records' }),
  );
  const dialog = screen.getByRole('dialog');
  const title = within(dialog).getByLabelText('Title');
  await userEvent.type(title, 'temp');
  await userEvent.clear(title);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
  await tick();
  const saved = view.component.readOverride();
  expect(saved?.changed?.latest?.titleKey).toBeNull();
  expect(saved?.changed?.latest?.options?.title).toBeUndefined();
  view.unmount();
  const reloaded = render(Fixture, { props: { override: saved ?? undefined } });
  reloaded.component.setLocale('es');
  await tick();
  expect(
    reloaded.component.describeTitles().map((entry) => entry?.title),
  ).not.toContain('Registros de Evento {model}');
});

it.each([
  true,
  false,
])('applies shared captions without replacing an existing Undo batch (host owned: %s)', async (customCaptions) => {
  const { container, component } = render(Fixture, {
    props: { customCaptions },
  });
  expect(component.resize()).toMatchObject({ ok: true });
  await tick();
  const inline = container.querySelector<HTMLElement>(
    '[data-smrt-component="OverviewAssistantUndo"]',
  );
  if (!inline) throw new Error('Missing inline Undo');
  expect(
    within(inline).getByRole('button', { name: 'Undo' }),
  ).toBeInTheDocument();
  component.setLocale('es');
  await tick();
  const label = customCaptions ? 'Undo' : 'Deshacer';
  const undo = within(inline).getByRole('button', { name: label });
  expect(screen.getAllByRole('button', { name: label })).toHaveLength(2);
  if (customCaptions)
    expect(inline).toHaveTextContent('The assistant updated this overview.');
  await userEvent.click(undo);
  expect(component.readOverride()).toBeNull();
});
