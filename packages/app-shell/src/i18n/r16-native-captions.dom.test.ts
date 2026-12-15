import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import ModelList from '../routes/m/[model]/+page.svelte';
import ModelCreate from '../routes/m/[model]/new/+page.svelte';
import Welcome from '../routes/welcome/+page.svelte';
import { page } from '../test/app-state.ts';
import { description } from '../test/draft-fixtures.ts';
import Harness from './__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from './catalog.js';
import { spanishMessages } from './spanish.js';

let target: HTMLElement;
let instance: ReturnType<typeof mount>;
const model = 'Category';
const modelLabel = 'Categorías';
const referenceLabel = 'ACME <b>{model}</b>';
const fieldLabel = 'Designación de INVENTARIO';
const filter = { field: 'customer', ref: 'Customer', id: 'account.1' };
const references = { Customer: [{ id: filter.id, name: referenceLabel }] };

afterEach(async () => {
  if (instance) await unmount(instance);
  target?.remove();
  page.url = new URL('http://localhost/');
  vi.unstubAllGlobals();
});

function captionData(canCreate: boolean) {
  const draft = description();
  return {
    model,
    description: {
      ...draft,
      staff: true as const,
      access: { [model]: { read: true, create: canCreate, update: false } },
      models: {
        ...draft.models,
        [model]: {
          ...draft.models.Customer,
          label: modelLabel,
          table: 'categories',
          className: model,
          fields: { name: { type: 'text' as const, label: fieldLabel } },
          ownFields: ['name'],
        },
      },
    },
    references,
  };
}

async function render(
  component: Component<never>,
  viewProps: Record<string, unknown>,
) {
  target = document.createElement('div');
  document.body.append(target);
  const store = createI18nContext({ locale: 'en', messages: {} });
  async function setLocale(
    locale: 'en' | 'es',
    overrides: Record<string, string> = {},
  ) {
    const messages = Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map((message) => [message.key, message.template]),
    );
    store.snapshot = {
      locale,
      messages: {
        ...messages,
        ...(locale === 'es' ? spanishMessages : {}),
        ...overrides,
      },
    };
    await tick();
  }
  await setLocale('en');
  instance = mount(Harness, {
    target,
    props: {
      store,
      component: component as Component<Record<string, unknown>>,
      viewProps,
    },
  });
  await tick();
  return setLocale;
}

const text = (selector: string) =>
  target.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();

it('keeps the list heading, authored labels, count and navigation in the real Spanish model list', async () => {
  const setLocale = await render(ModelList, {
    data: { ...captionData(true), rows: [{ id: 'row-1' }], filter },
  });
  await setLocale('es');
  expect(document.title).toBe(modelLabel);
  expect(text('h1')).toBe(modelLabel);
  expect(text('header p')).toBe('1 registro');
  expect(text('th[data-column-id="name"] button > span')).toBe(fieldLabel);
  const fields = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === 'Campos',
  );
  expect(fields).toBeDefined();
  fields?.click();
  await tick();
  const fieldControl = [
    ...target.querySelectorAll<HTMLLabelElement>('[role="dialog"] label'),
  ].find(
    (label) =>
      label.querySelector('[data-smrt-part="label"]')?.textContent ===
      fieldLabel,
  );
  expect(fieldControl).toBeDefined();
  expect(
    fieldControl?.querySelector<HTMLInputElement>('input[type="checkbox"]')
      ?.checked,
  ).toBe(true);
  fields?.click();
  await tick();
  const create = 'a[href="/m/Category/new?with=customer%3Aaccount.1"]';
  expect(text(create)).toBe('Añadir');
  expect(target.querySelector(create)?.getAttribute('aria-label')).toBe(
    'Añadir un registro en Categorías',
  );
  const status = 'p[role="status"][data-smrt-part="status"]';
  expect(text(status)).toBe(
    `Se muestran los registros de ${modelLabel} para ${referenceLabel}. Mostrar todo`,
  );
  expect(text(`${status} a[href="/m/Category"]`)).toBe('Mostrar todo');
  expect(target.querySelector(`${status} b`)).toBeNull();

  await setLocale('es', {
    'app_shell.model.filtered_records': '{reference} → {model}',
    'app_shell.count.record_one': 'Registros: {count}',
  });
  expect(text(status)).toBe(`${referenceLabel} → ${modelLabel} Mostrar todo`);
  expect(text('header p')).toBe('Registros: 1');
});

it('uses the whole create heading and document title with the existing form controls', async () => {
  const setLocale = await render(ModelCreate, {
    data: {
      ...captionData(true),
      prefill: {},
      returnTo: null,
      inventory: null,
      addLater: false,
      canCreate: true,
    },
  });
  expect(document.title).toBe('Add a record to Categorías');
  expect(text('h1')).toBe(document.title);
  await setLocale('es');
  expect(document.title).toBe('Añadir un registro en Categorías');
  expect(text('h1')).toBe(document.title);
  expect(text('label')).toBe(fieldLabel);
  expect(text('button[type="submit"]')).toBe('Crear');
  expect(text('form a[href="/m/Category"]')).toBe('Cancelar');

  await setLocale('es', { 'app_shell.model.create_record': '{model}: alta' });
  expect(text('h1')).toBe('Categorías: alta');
  expect(document.title).toBe('Categorías: alta');
});

it('uses the model caption in the read-only route without giving staff a create control', async () => {
  const setLocale = await render(ModelCreate, {
    data: {
      ...captionData(false),
      prefill: {},
      returnTo: null,
      inventory: null,
      addLater: false,
      canCreate: true,
    },
  });
  await setLocale('es');
  expect(target.querySelector('form')).toBeNull();
  expect(text('p[role="status"]')).toBe(
    'Puedes consultar los registros de Categorías. Si necesitas añadir un registro, pídeselo al propietario.',
  );
});

it('names the welcome steps in the stepper and localizes them', async () => {
  page.url = new URL('http://localhost/welcome?step=2');
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            engine: 'api',
            hosted: true,
            apiReady: false,
            onboarding: null,
            tools: [],
            chatgpt: { signedIn: false, signingIn: false },
          }),
        ),
    ),
  );
  const setLocale = await render(Welcome, { data: { hosted: true } });
  expect(text('[aria-current="step"]')).toContain('Connect your AI');
  expect(text('h1')).toBe('Connect your AI');
  await setLocale('es');
  expect(text('[aria-current="step"]')).toContain('Conecta tu IA');
  expect(
    text('nav[aria-label="Pasos de bienvenida"] li:first-child'),
  ).toContain('Elige un aspecto');
});
