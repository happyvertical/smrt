import { setRuntimeModelReadiness } from '@happyvertical/smrt-core';
import type { RequestEvent, ServerLoad } from '@sveltejs/kit';
import { expect, it, vi } from 'vitest';
import { load } from '../cookbook-template/src/routes/m/[pkg]/[model]/[[key]]/+page.server.js';
import { actions } from '../cookbook-template/src/routes/settings/inference/+page.server.js';
import { messageCatalog } from '../src/i18n/catalog.js';
import { english, spanish } from '../template/src/lib/i18n/messages.catalog.js';
import { CUSTOMER, catalog, cookbook } from './support/cookbookHostFixtures.js';

const fakes = vi.hoisted(() => ({ saveKey: vi.fn() }));
vi.mock('#lib/server/smrt.js', () => ({
  runtime: { classOptions: () => ({}) },
  host: {
    inferenceSettings: {
      canCustomize: (session: { can(permission: string): boolean }) =>
        session.can('inference.customize'),
      saveKey: fakes.saveKey,
    },
  },
}));
vi.mock('#lib/server/languages.js', () => ({
  languagePreferences: async () => ({
    getPreferences: async () => ({
      defaultLocale: 'en',
      enabledLocales: ['en', 'es'],
    }),
  }),
}));

function saveKeyRequest(options: {
  accept: string;
  user?: boolean;
  allowed?: boolean;
  explicit?: string;
}): RequestEvent {
  const url = new URL('https://app.test/settings/inference?/saveKey');
  if (options.explicit) url.searchParams.set('lang', options.explicit);
  const body = new FormData();
  body.set('payload', '{malformed');
  return {
    url,
    request: new Request(url, {
      method: 'POST',
      body,
      headers: { 'accept-language': options.accept },
    }),
    cookies: { get: () => undefined },
    locals: {
      user: options.user === false ? null : { id: 'actor' },
      tenantId: options.user === false ? null : 'tenant',
      permissions: options.allowed ? ['inference.customize'] : [],
    },
  } as unknown as RequestEvent;
}

it('uses the native locale on an initial Cookbook saveKey denial before parsing', async () => {
  for (const [accept, explicit, expected] of [
    ['en', undefined, 'You are not allowed to change this setting.'],
    [
      'es-MX, en;q=0.4',
      undefined,
      'No tiene permiso para cambiar este ajuste.',
    ],
    ['es', 'en', 'You are not allowed to change this setting.'],
  ] as const) {
    const event = saveKeyRequest({ accept, explicit });
    expect(event.locals).not.toHaveProperty('i18n');
    expect(await actions.saveKey(event)).toMatchObject({
      status: 403,
      data: { error: expected },
    });
    expect(event.request.bodyUsed).toBe(false);
  }
  const anonymous = saveKeyRequest({ accept: 'es', user: false });
  await expect(actions.saveKey(anonymous)).rejects.toMatchObject({
    status: 401,
  });
  expect(anonymous.request.bodyUsed).toBe(false);
  const allowed = saveKeyRequest({ accept: 'es', allowed: true });
  await expect(actions.saveKey(allowed)).rejects.toMatchObject({ status: 400 });
  expect(allowed.request.bodyUsed).toBe(true);
  expect(fakes.saveKey).not.toHaveBeenCalled();
});

const snapshot = (locale: 'en' | 'es') => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map(({ key, template }) => [key, template]),
    ),
    ...(locale === 'en' ? english : spanish),
  },
});

function modelRoute(
  parent: () => Promise<object>,
  options: {
    model?: string;
    user?: boolean;
    localsI18n?: ReturnType<typeof snapshot>;
  } = {},
) {
  const model = options.model ?? 'Customer';
  return load({
    params: { pkg: 'commerce', model },
    url: new URL(`https://app.test/m/commerce/${model}?record=record-1`),
    parent,
    locals: {
      user: options.user === false ? null : { id: 'actor' },
      tenantId: 'tenant',
      permissions: ['customers.read'],
      i18n: options.localsI18n,
    },
  } as unknown as Parameters<ServerLoad>[0]);
}

it('localizes the three owned model 404s without changing session and exposure gates', async () => {
  const cookbookApp = { cookbook, catalog };
  const unusedParent = vi.fn();
  await expect(modelRoute(unusedParent, { user: false })).rejects.toMatchObject(
    {
      status: 303,
      location: '/setup',
    },
  );
  expect(unusedParent).not.toHaveBeenCalled();

  for (const [locale, missing, absent, disabled] of [
    [
      'en',
      'This app has no cookbook.',
      'This page is not in your app.',
      'This page is not enabled.',
    ],
    [
      'es',
      'Esta aplicación no tiene un recetario.',
      'Esta página no pertenece a tu aplicación.',
      'Esta página no está habilitada.',
    ],
  ] as const) {
    const i18n = snapshot(locale);
    await expect(modelRoute(async () => ({ i18n }))).rejects.toMatchObject({
      status: 404,
      message: missing,
    });
    const parent = async () => ({ cookbookApp, i18n });
    await expect(
      modelRoute(parent, { model: 'Missing' }),
    ).rejects.toMatchObject({ status: 404, message: absent });
    expect(await modelRoute(parent)).toMatchObject({
      recordId: 'record-1',
      entry: { className: 'Customer', label: 'Customers', model: CUSTOMER },
      permissions: ['customers.read'],
    });
    setRuntimeModelReadiness([CUSTOMER], false);
    try {
      await expect(modelRoute(parent)).rejects.toMatchObject({
        status: 404,
        message: disabled,
      });
    } finally {
      setRuntimeModelReadiness([CUSTOMER], undefined);
    }
  }
  await expect(modelRoute(async () => ({}))).rejects.toMatchObject({
    status: 404,
    message: 'This app has no cookbook.',
  });
  await expect(
    modelRoute(async () => ({}), { localsI18n: snapshot('es') }),
  ).rejects.toMatchObject({
    status: 404,
    message: 'Esta aplicación no tiene un recetario.',
  });
});
