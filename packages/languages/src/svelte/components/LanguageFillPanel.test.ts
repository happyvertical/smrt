import { getRegisteredDefault } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import {
  languageFillCatalog,
  languageFillEnglish,
} from '../../fill-catalog.js';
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
  onEnqueue: vi.fn(async () => ({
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
