import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import Harness from './LocalizationHarness.svelte';

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  document.body.innerHTML = '';
});
describe('sales localized interface', () => {
  it('switches labels, statuses, accessibility, and already-visible validation after mount while retaining user text', async () => {
    component = mount(Harness, { target: document.body });
    flushSync();
    expect(document.body.textContent).toContain('Crear prospecto');
    expect(document.body.textContent).toContain('1 abierta');
    expect(document.body.textContent).toContain(
      new Intl.NumberFormat('es', {
        style: 'currency',
        currency: 'EUR',
      }).format(1),
    );
    expect(document.body.textContent).toContain('Customer supplied <name>');
    expect(document.body.textContent).toContain('Nuevo');
    expect(
      document.querySelector(
        'select[aria-label="Asignar responsable de Customer supplied <name>"]',
      ),
    ).toBeTruthy();
    const form = document.querySelector('form')!;
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    await tick();
    expect(document.body.textContent).toContain('El nombre es obligatorio.');
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent === 'Switch locale')!
      .click();
    await tick();
    expect(document.body.textContent).toContain('Create lead');
    expect(document.body.textContent).toContain('1 open');
    expect(document.body.textContent).toContain(
      new Intl.NumberFormat('en', {
        style: 'currency',
        currency: 'EUR',
      }).format(1),
    );
    expect(document.body.textContent).toContain('Name is required.');
    expect(document.body.textContent).toContain('Customer supplied <name>');
    expect(document.body.textContent).not.toContain(
      'El nombre es obligatorio.',
    );
  });
  it('renders expansion and inherits host RTL without changing user data', async () => {
    component = mount(Harness, { target: document.body });
    flushSync();
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent === 'Expand')!
      .click();
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent === 'RTL')!
      .click();
    await tick();
    expect(
      document
        .querySelector('[data-testid="localization-root"]')
        ?.getAttribute('dir'),
    ).toBe('rtl');
    expect(document.body.textContent).toContain('extremadamente largo');
    expect(document.querySelector('form')).toBeTruthy();
  });
});
