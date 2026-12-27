import { getRegisteredDefault } from '@happyvertical/smrt-ui/i18n';
import { type ComponentProps, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import {
  languageFillCatalog,
  languageFillEnglish,
} from '../../fill-catalog.js';
import type { LanguageFillSelection } from '../../language-fill.js';
import Harness from './LanguageFillPanel.test.svelte';

let component: ReturnType<typeof mount>;
afterEach(async () => {
  if (component) await unmount(component);
  document.body.innerHTML = '';
});
const snapshot = {
  locale: 'es',
  messages: Object.fromEntries(
    languageFillCatalog.messages
      .filter((message) => message.locale === 'es')
      .map((message) => [message.key, message.template]),
  ),
};
const props = () => ({
  locale: 'es',
  keys: ['test.greeting'],
  scopeLabel: 'Tenant A',
  onPreview: vi.fn(async () => ({ eligibleCount: 1 })),
  onEnqueue: vi.fn(async (_selection: LanguageFillSelection) => ({
    jobs: [{ id: 'job-1', key: 'test.greeting', status: 'enqueued' }],
    errors: [],
  })),
  onProgress: vi.fn(async () => [
    {
      id: 'job-1',
      key: 'test.greeting',
      locale: 'es',
      status: 'running',
      attempts: 1,
      error: null,
    },
  ]),
  onReview: vi.fn(),
});
async function click(text: string) {
  const button = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === text,
  );
  expect(button).toBeTruthy();
  button?.click();
  await tick();
  await tick();
  // Batched progress introduces another async boundary; settle a completed
  // request while still allowing deliberately pending preview race fixtures.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}
it('renders Spanish, previews before enqueue, refreshes scoped progress and navigates review', async () => {
  const panel = props();
  component = mount(Harness, {
    target: document.body,
    props: { snapshot, panel },
  });
  await tick();
  expect(document.body.textContent).toContain(
    'Completar traducciones faltantes',
  );
  expect(document.body.textContent).not.toContain(
    'Traducir cadenas seleccionadas',
  );
  await click('Ver cadenas disponibles');
  expect(document.body.textContent).toContain('Cadenas disponibles: 1');
  expect(panel.onEnqueue).not.toHaveBeenCalled();
  await click('Traducir cadenas seleccionadas');
  expect(panel.onEnqueue).toHaveBeenCalledWith({
    locale: 'es',
    keys: ['test.greeting'],
  });
  expect(document.body.textContent).toContain('test.greeting: Traduciendo');
  await click('Actualizar progreso');
  expect(panel.onProgress).toHaveBeenLastCalledWith(['job-1']);
  await click('Revisar traducciones generadas');
  expect(panel.onReview).toHaveBeenCalledOnce();
  await click('Reintentar cadenas faltantes');
  expect(panel.onPreview).toHaveBeenCalledTimes(2);
  for (const [key, template] of Object.entries(languageFillEnglish))
    expect(getRegisteredDefault(key)).toBe(template);
});
it('localizes failures and blocks AI actions while disabled', async () => {
  const panel = { ...props(), disabled: true };
  component = mount(Harness, {
    target: document.body,
    props: { snapshot, panel },
  });
  await tick();
  expect(document.body.textContent).toContain(
    'La traducción con IA está desactivada.',
  );
  expect(document.querySelector('button')?.disabled).toBe(true);
  expect(panel.onPreview).not.toHaveBeenCalled();
});
it('reports request failures using translated full messages without exposing server details', async () => {
  const panel = props();
  panel.onPreview.mockRejectedValueOnce(new Error('SECRET provider payload'));
  component = mount(Harness, {
    target: document.body,
    props: { snapshot, panel },
  });
  await tick();
  await click('Ver cadenas disponibles');
  expect(document.querySelector('[role=alert]')?.textContent).toBe(
    'No se pudo solicitar la traducción. Inténtalo de nuevo.',
  );
  expect(document.body.textContent).not.toContain('SECRET');
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}
const contextChanges: [
  string,
  Partial<ComponentProps<typeof Harness>['panel']>,
][] = [
  ['locale', { locale: 'fr' }],
  ['selected keys', { keys: ['test.other'] }],
  ['scope', { scopeLabel: 'Tenant B' }],
  ['search', { search: 'different' }],
  ['package', { packageName: 'other-package' }],
];
for (const [name, patch] of contextChanges) {
  it(`discards a pending preview after the ${name} changes`, async () => {
    const pending = deferred<{ eligibleCount: number }>();
    const panel = props();
    panel.onPreview.mockImplementationOnce(() => pending.promise);
    const harness = mount(Harness, {
      target: document.body,
      props: { snapshot, panel },
    });
    component = harness;
    await tick();
    await click('Ver cadenas disponibles');
    harness.updatePanel(patch);
    await tick();
    pending.resolve({ eligibleCount: 9 });
    await tick();
    await tick();
    expect(document.body.textContent).not.toContain('Cadenas disponibles: 9');
    expect(document.body.textContent).not.toContain(
      'Traducir cadenas seleccionadas',
    );
    expect(panel.onEnqueue).not.toHaveBeenCalled();
    await click('Ver cadenas disponibles');
    expect(document.body.textContent).toContain('Cadenas disponibles: 1');
  });
}
it('keeps the newer preview when responses arrive out of order and enqueues its immutable snapshot', async () => {
  const first = deferred<{ eligibleCount: number }>();
  const second = deferred<{ eligibleCount: number }>();
  const panel = props();
  panel.onPreview
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise);
  const harness = mount(Harness, {
    target: document.body,
    props: { snapshot, panel },
  });
  component = harness;
  await tick();
  await click('Ver cadenas disponibles');
  const selectedKeys = ['test.other'];
  harness.updatePanel({
    locale: 'fr',
    keys: selectedKeys,
    scopeLabel: 'Tenant B',
  });
  await tick();
  await click('Ver cadenas disponibles');
  second.resolve({ eligibleCount: 2 });
  await tick();
  await tick();
  first.resolve({ eligibleCount: 99 });
  await tick();
  await tick();
  expect(document.body.textContent).toContain('Cadenas disponibles: 2');
  expect(document.body.textContent).not.toContain('Cadenas disponibles: 99');
  expect(document.body.textContent).toContain('Tenant B · fr');
  await click('Traducir cadenas seleccionadas');
  const submitted = panel.onEnqueue.mock.calls[0][0];
  expect(submitted).toEqual({ locale: 'fr', keys: ['test.other'] });
  expect(Object.isFrozen(submitted)).toBe(true);
  expect(Object.isFrozen(submitted.keys)).toBe(true);
  selectedKeys.push('test.later');
  expect(submitted.keys).toEqual(['test.other']);
});
it('retains accepted job IDs when initial progress fails and refreshes them without re-enqueueing', async () => {
  const panel = props();
  panel.onProgress.mockRejectedValueOnce(
    new Error('progress temporarily unavailable'),
  );
  component = mount(Harness, {
    target: document.body,
    props: { snapshot, panel },
  });
  await tick();
  await click('Ver cadenas disponibles');
  await click('Traducir cadenas seleccionadas');
  expect(document.querySelector('[role=alert]')?.textContent).toBe(
    'No se pudo solicitar la traducción. Inténtalo de nuevo.',
  );
  expect(document.body.textContent).toContain('Actualizar progreso');
  expect(document.body.textContent).not.toContain('test.greeting: Traduciendo');
  await click('Actualizar progreso');
  expect(panel.onProgress).toHaveBeenLastCalledWith(['job-1']);
  expect(panel.onEnqueue).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain('test.greeting: Traduciendo');
  expect(document.querySelector('[role=alert]')).toBeNull();
});

it('does not revive an old approval when the selection changes away and back', async () => {
  const pending = deferred<{ eligibleCount: number }>();
  const panel = props();
  panel.onPreview.mockImplementationOnce(() => pending.promise);
  const harness = mount(Harness, {
    target: document.body,
    props: { snapshot, panel },
  });
  component = harness;
  await tick();
  await click('Ver cadenas disponibles');
  harness.updatePanel({ keys: ['test.other'] });
  await tick();
  harness.updatePanel({ keys: ['test.greeting'] });
  await tick();
  pending.resolve({ eligibleCount: 9 });
  await tick();
  await tick();
  expect(document.body.textContent).not.toContain('Cadenas disponibles: 9');
  expect(document.body.textContent).not.toContain(
    'Traducir cadenas seleccionadas',
  );
  expect(panel.onEnqueue).not.toHaveBeenCalled();
});

it('retranslates a visible failure after an interface switch without repeating the request', async () => {
  const panel = props();
  panel.onPreview.mockRejectedValueOnce(new Error('private diagnostic'));
  const harness = mount(Harness, {
    target: document.body,
    props: { snapshot, panel },
  });
  component = harness;
  await tick();
  await click('Ver cadenas disponibles');
  expect(document.querySelector('[role=alert]')?.textContent).toBe(
    'No se pudo solicitar la traducción. Inténtalo de nuevo.',
  );
  harness.updateSnapshot({ locale: 'en', messages: languageFillEnglish });
  await tick();
  expect(document.querySelector('[role=alert]')?.textContent).toBe(
    'Translation request failed. Try again.',
  );
  expect(panel.onPreview).toHaveBeenCalledOnce();
});

it('retranslates skipped and failed enqueue notices after switching interface language', async () => {
  const panel = props();
  panel.onEnqueue.mockResolvedValueOnce({
    jobs: [{ id: 'skip', key: 'sample.skip', status: 'skipped' }],
    errors: [{ key: 'sample.error', error: 'private diagnostic' }],
  } as any);
  const harness = mount(Harness, {
    target: document.body,
    props: { snapshot, panel },
  });
  component = harness;
  await tick();
  await click('Ver cadenas disponibles');
  await click('Traducir cadenas seleccionadas');
  expect(document.body.textContent).toContain(
    'sample.error: No se pudo solicitar la traducción.',
  );
  harness.updateSnapshot({ locale: 'en', messages: languageFillEnglish });
  await tick();
  expect(document.body.textContent).toContain(
    'sample.error: Translation request failed.',
  );
  expect(document.body.textContent).toContain(
    'sample.skip: Translation was skipped.',
  );
  expect(document.body.textContent).not.toContain('private diagnostic');
});
