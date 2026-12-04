// @vitest-environment jsdom
import type { I18nStore } from '@happyvertical/smrt-ui/i18n';
import {
  expectNoA11yViolations,
  fireEvent,
  render,
  screen,
  userEvent,
  within,
} from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import Harness from './ManagementI18nHarness.svelte';

describe('translated user management', () => {
  it('translates accessible form labels, enum statuses and actions, and reacts to locale replacement', async () => {
    const { container } = render(Harness);
    expect(screen.getByLabelText('Nombre')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Activo' })).toHaveValue(
      'active',
    );
    expect(
      screen.getByRole('button', { name: 'Crear usuario' }),
    ).toBeInTheDocument();
    await expectNoA11yViolations(container);
    await userEvent.click(
      screen.getByRole('button', { name: 'Switch locale' }),
    );
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Active' })).toBeInTheDocument();
  });

  it('submits stable wire values and shows a localized safe failure', async () => {
    const onsubmit = vi
      .fn()
      .mockRejectedValue(new Error('private server detail'));
    render(Harness, { props: { onsubmit } });
    await userEvent.type(screen.getByLabelText('Nombre'), 'Ana');
    await userEvent.type(
      screen.getByLabelText('Correo electrónico'),
      'ana@example.com',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Crear usuario' }),
    );
    expect(onsubmit).toHaveBeenCalledWith({
      name: 'Ana',
      email: 'ana@example.com',
      status: 'active',
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No se pudo guardar este usuario. Inténtalo de nuevo.',
    );
    expect(screen.queryByText('private server detail')).toBeNull();
  });

  for (const [props, role, text] of [
    [{ view: 'list', loading: true }, 'status', 'Cargando usuarios...'],
    [
      { view: 'list', failed: true },
      'alert',
      'No se pudieron cargar los usuarios. Inténtalo de nuevo.',
    ],
  ] as const) {
    it(`translates ${role} feedback`, () => {
      render(Harness, { props });
      expect(screen.getByRole(role)).toHaveTextContent(text);
    });
  }
  it('translates empty and card states', async () => {
    const result = render(Harness, { props: { view: 'list' } });
    expect(screen.getByText('No se encontraron usuarios')).toBeInTheDocument();
    await result.rerender({ view: 'card' });
    expect(screen.getByText('Activo')).toBeInTheDocument();
  });

  it('translates invitation validation and associates the role control with its label', async () => {
    const { container } = render(Harness, { props: { view: 'invite' } });
    expect(screen.getByLabelText('Rol')).toHaveValue('member');
    const form = container.querySelector('form');
    if (!form) throw new Error('Expected invitation form');
    await fireEvent.submit(form);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El correo electrónico es obligatorio',
    );
    await userEvent.type(
      screen.getByLabelText('Correo electrónico'),
      'ana@example.com',
    );
    expect(
      screen.getByRole('button', { name: 'Enviar invitación' }),
    ).toBeInTheDocument();
  });

  it('updates the shared Modal close button on the same open invitation dialog', async () => {
    const onclose = vi.fn();
    const onsubmit = vi.fn();
    let i18n!: I18nStore;
    render(Harness, {
      props: {
        view: 'invite',
        onclose,
        onsubmit,
        onstore: (store) => {
          i18n = store;
        },
      },
    });
    const dialog = screen.getByRole<HTMLDialogElement>('dialog', {
      name: 'Invitar a un usuario a Organización con un nombre muy largo',
    });
    const controls = within(dialog);
    const close = controls.getByRole('button', { name: 'Cerrar ventana' });
    expect(dialog.open).toBe(true);
    expect(close).toHaveAttribute('data-smrt-part', 'close');
    const email = controls.getByLabelText('Correo electrónico');
    await fireEvent.input(email, { target: { value: 'invite@example.test' } });

    i18n.snapshot = { locale: 'en', messages: {} };
    await tick();
    expect(
      screen.getByRole('dialog', {
        name: 'Invite User to Organización con un nombre muy largo',
      }),
    ).toBe(dialog);
    expect(dialog.open).toBe(true);
    expect(controls.getByRole('button', { name: 'Close modal' })).toBe(close);
    expect(controls.getByLabelText('Email address')).toHaveValue(
      'invite@example.test',
    );
    expect(controls.getByLabelText('Role')).toHaveValue('member');
    expect(
      controls.getByRole('option', { name: 'Miembro' }),
    ).toBeInTheDocument();
    expect(onclose).not.toHaveBeenCalled();
    await userEvent.click(close);
    expect(onclose).toHaveBeenCalledOnce();
    expect(onsubmit).not.toHaveBeenCalled();
  });

  it('translates invitation rejection without exposing transport errors and permits retry', async () => {
    const onsubmit = vi
      .fn()
      .mockRejectedValueOnce(new Error('internal transport'))
      .mockResolvedValueOnce(undefined);
    render(Harness, { props: { view: 'invite', onsubmit } });
    await userEvent.type(
      screen.getByLabelText('Correo electrónico'),
      'ana@example.com',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Enviar invitación' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No se pudo invitar a este usuario. Inténtalo de nuevo.',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Enviar invitación' }),
    );
    expect(onsubmit).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps expanded accessible labels and RTL direction intact', () => {
    const { container } = render(Harness, {
      props: { view: 'invite', locale: 'ar' },
    });
    expect(container.querySelector('[dir="rtl"]')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'Invitar a un usuario a Organización con un nombre muy largo',
    );
    expect(
      screen.getByLabelText('Enviar correo de invitación'),
    ).toBeInTheDocument();
  });
});

it('keeps unknown status fallback translated when a hostile status and locale change reach the card', async () => {
  const { container } = render(Harness, {
    props: { view: 'card', status: 'constructor' },
  });
  expect(screen.getByText('Estado desconocido')).toBeInTheDocument();
  expect(container.textContent).not.toContain('[native code]');
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByText('Unknown status')).toBeInTheDocument();
});
