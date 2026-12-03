import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import Harness from './LocalizationHarness.svelte';
import VersionHarness from './VersionHarness.svelte';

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

it('retains the exact version caption and agreement wire values across locales', async () => {
  const agreement = Object.freeze({
    id: 'agreement-wire-id',
    version: 1000,
    status: 'executed' as const,
    planKey: 'caller-plan',
    planVersion: 1000,
    clearingDays: 30,
    approvalMode: 'manual' as const,
    signedDocumentAssetId: 'asset-wire-id',
  });
  const wire = JSON.stringify(agreement);
  const artifactCalls: Array<[string, string]> = [];
  component = mount(VersionHarness, {
    target: document.body,
    props: {
      agreement,
      artifactHref: (id, kind) => {
        artifactCalls.push([id, kind]);
        return `/evidence/${id}/${kind}`;
      },
    },
  });
  flushSync();
  const caption = () => document.querySelector('tbody tr td')?.textContent;
  expect(caption()).toBe('v1000');
  expect(document.querySelector('thead')?.textContent).toContain('Version');
  document.querySelector<HTMLButtonElement>('button')?.click();
  await tick();
  expect(caption()).toBe('v1000');
  expect(caption()).not.toMatch(/[,.]/);
  expect(document.querySelector('thead')?.textContent).toContain('Versión');
  expect(document.querySelector('code')?.textContent).toBe('caller-plan@v1000');
  expect(document.querySelector('a')?.getAttribute('href')).toBe(
    '/evidence/agreement-wire-id/signed_document',
  );
  expect(artifactCalls.length).toBeGreaterThan(0);
  expect(
    artifactCalls.every(
      ([id, kind]) => id === 'agreement-wire-id' && kind === 'signed_document',
    ),
  ).toBe(true);
  expect(JSON.stringify(agreement)).toBe(wire);
  expect(agreement.version).toBe(1000);
});
