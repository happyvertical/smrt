// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { describe, expect, it, vi } from 'vitest';
import IdentityI18nHarness from './IdentityI18nHarness.svelte';

describe('shipped identity interface', () => {
  it('switches menu accessible names and expanded items while preserving user text', async () => {
    render(IdentityI18nHarness);
    const trigger = screen.getByRole('button', { name: 'Menú de usuario' });
    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Perfil' })).toHaveFocus();
    expect(
      screen.getByRole('menuitem', { name: 'Configuración' }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Switch locale' }),
    );
    expect(
      screen.getByRole('button', { name: 'User menu' }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'User menu' }));
    expect(
      screen.getByRole('menuitem', { name: 'Settings' }),
    ).toBeInTheDocument();
    expect(screen.getByText('ana@example.com')).toBeInTheDocument();
    expect(
      screen.getAllByText('Organización de investigación internacional')[0],
    ).toBeInTheDocument();
  });
  it.each([
    0, 1, 2, 1000,
  ])('localizes %i members and known status and actions', async (count) => {
    render(IdentityI18nHarness, { props: { count } });
    expect(
      screen.getByText(
        `${new Intl.NumberFormat('es').format(count)} ${count === 1 ? 'miembro' : 'miembros'}`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Activo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: 'Organización desconocida' }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Switch locale' }),
    );
    expect(
      screen.getByText(
        `${new Intl.NumberFormat('en').format(count)} ${count === 1 ? 'member' : 'members'}`,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('combobox', { name: 'Switch organization' }),
    ).toBeInTheDocument();
  });
  it.each([
    ['inactive', 'Inactivo'],
    ['suspended', 'Suspendido'],
    ['archived', 'Archivado'],
  ])('localizes tenant status %s', (status, label) => {
    render(IdentityI18nHarness, { props: { status } });
    expect(screen.getByText(label)).toBeInTheDocument();
  });
  it('keeps revocation failure translated across switching, without leaking diagnostics', async () => {
    const revokeSession = vi
      .fn()
      .mockRejectedValue(new Error('private diagnostic'));
    render(IdentityI18nHarness, { props: { adapter: { revokeSession } } });
    const signout = screen.getAllByRole('button', { name: 'Cerrar sesión' });
    expect(signout[1]).toBeDisabled();
    await userEvent.click(signout[0]);
    expect(revokeSession).toHaveBeenCalledWith('s1');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'No se pudo revocar la sesión.',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Switch locale' }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Unable to revoke session.',
    );
    expect(screen.queryByText('private diagnostic')).toBeNull();
  });
  it('formats instants with explicit UTC, preserves malformed domain text and unknown-status fallback', () => {
    render(IdentityI18nHarness, {
      props: { status: 'future-status', customLabel: 'Account for Ana' },
    });
    expect(
      screen.getByRole('button', { name: 'Account for Ana' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Estado desconocido')).toBeInTheDocument();
    expect(
      screen.getByText(
        `Última actividad: ${new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date('2026-12-02T00:30:00Z'))}`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Último uso: not-a-date')).toBeInTheDocument();
    expect(screen.getByText('Automation')).toBeInTheDocument();
  });
});
