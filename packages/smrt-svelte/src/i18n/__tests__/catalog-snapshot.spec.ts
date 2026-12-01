import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolve, register } = vi.hoisted(() => ({
  resolve: vi.fn(),
  register: vi.fn(),
}));
vi.mock('@happyvertical/smrt-languages', () => ({
  resolveLanguageStrings: resolve,
  defineLanguageString: register,
  LanguageRegistry: { has: vi.fn(() => false) },
}));

import { buildI18nSnapshot } from '../server.js';

const catalog: ApplicationMessageCatalog = {
  packageName: 'app',
  messages: [
    { key: 'app.lazy.title', locale: 'en', template: 'Title' },
    { key: 'app.lazy.title', locale: 'es', template: 'Título' },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  resolve.mockImplementation(async (keys: string[]) =>
    Object.fromEntries(
      keys.map((key) => [key, { template: 'Administrator wording' }]),
    ),
  );
});

describe('request-local application snapshot', () => {
  it('forwards the explicit lazy-route defaults and scope without registering or queueing', async () => {
    const result = await buildI18nSnapshot({
      catalog,
      locale: 'es-MX',
      defaultLocale: 'es',
      tenantId: 'tenant-one',
    });
    expect(result).toEqual({
      locale: 'es-MX',
      messages: { 'app.lazy.title': 'Administrator wording' },
    });
    expect(resolve).toHaveBeenCalledExactlyOnceWith(['app.lazy.title'], {
      locale: 'es-MX',
      tenantId: 'tenant-one',
      db: undefined,
      codeDefaults: catalog.messages.map((message) => ({
        ...message,
        packageName: 'app',
      })),
      defaultLocale: 'es',
    });
    expect(register).not.toHaveBeenCalled();
  });
  it('exposes new shipped keys on upgrade without replacing resolver overrides', async () => {
    const upgraded = {
      ...catalog,
      messages: [
        ...catalog.messages,
        { key: 'app.lazy.new', locale: 'en', template: 'New message' },
      ],
    };
    const before = structuredClone(upgraded);
    const result = await buildI18nSnapshot({ catalog: upgraded, locale: 'en' });
    expect(Object.keys(result.messages).sort()).toEqual([
      'app.lazy.new',
      'app.lazy.title',
    ]);
    expect(result.messages['app.lazy.title']).toBe('Administrator wording');
    expect(upgraded).toEqual(before);
    expect(register).not.toHaveBeenCalled();
  });
  it('refuses keys outside the app catalog before querying the resolver', async () => {
    await expect(
      buildI18nSnapshot({ catalog, locale: 'es', keys: ['other.app.secret'] }),
    ).rejects.toThrow('not in the application catalog');
    expect(resolve).not.toHaveBeenCalled();
  });
  it('isolates catalogs and scopes across concurrent requests', async () => {
    const second = {
      packageName: 'second-app',
      messages: [
        { key: 'app.lazy.title', locale: 'en', template: 'Other app' },
      ],
    };
    resolve.mockImplementation(async (keys: string[], options) =>
      Object.fromEntries(
        keys.map((key) => [key, { template: options.tenantId }]),
      ),
    );
    const [one, two] = await Promise.all([
      buildI18nSnapshot({ catalog, locale: 'es', tenantId: 'tenant-one' }),
      buildI18nSnapshot({
        catalog: second,
        locale: 'en',
        tenantId: 'tenant-two',
      }),
    ]);
    expect(one.messages['app.lazy.title']).toBe('tenant-one');
    expect(two.messages['app.lazy.title']).toBe('tenant-two');
    expect(resolve.mock.calls[1][1]).toMatchObject({
      codeDefaults: second.messages.map((message) => ({
        ...message,
        packageName: 'second-app',
      })),
      tenantId: 'tenant-two',
    });
  });
});
