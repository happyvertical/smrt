import { describe, expect, it, vi } from 'vitest';
import type { LanguageOperationHost } from './operations.js';
import {
  createLanguageOperationExecutor,
  languageOperationDefinitions,
  parseLanguageOperation,
} from './operations.js';

const inputs = {
  inventory: { locale: 'es', search: '', packageName: 'test' },
  preview: { key: 'test.hello', locale: 'es', template: 'Hola' },
  save: { key: 'test.hello', locale: 'es', template: 'Hola' },
  reset: { key: 'test.hello', locale: 'es' },
  review: { key: 'test.hello', locale: 'es' },
  preferences: { value: { defaultLocale: 'en', enabledLocales: ['en', 'es'] } },
  fillPreview: { locale: 'es', keys: ['test.hello'] },
  fillEnqueue: { locale: 'es' },
  fillRetry: { locale: 'es' },
  fillProgress: { ids: ['job-a'] },
};
describe('closed language operation executor', () => {
  it('dispatches every explicit operation, authorizes before storage, binds reviewer and strips selection metadata', async () => {
    const service = {
      list: vi.fn(async () => ({ rows: [] })),
      preview: vi.fn(async () => ({ template: 'Hola' })),
      saveOverride: vi.fn(),
      resetOverride: vi.fn(),
      reviewOverride: vi.fn(),
      setPreferences: vi.fn(),
    };
    const fill = {
      preview: vi.fn(async () => ({})),
      enqueue: vi.fn(async () => ({})),
      retry: vi.fn(async () => ({})),
      progress: vi.fn(async () => []),
    };
    const authorize = vi.fn();
    const host = {
      reviewerId: 'verified-user',
      authorize,
      settings: vi.fn(async () => service),
      fill: () => fill,
    } as unknown as LanguageOperationHost;
    const execute = createLanguageOperationExecutor(host);
    for (const scope of ['tenant', 'app'])
      for (const definition of languageOperationDefinitions) {
        await execute({
          operation: definition.operation,
          scope,
          ...inputs[definition.operation],
        });
        expect(authorize).toHaveBeenLastCalledWith(definition.operation, scope);
      }
    expect(service.reviewOverride).toHaveBeenLastCalledWith(
      'test.hello',
      'es',
      'verified-user',
    );
    expect(fill.preview).toHaveBeenLastCalledWith(inputs.fillPreview);
    expect(fill.retry).toHaveBeenLastCalledWith(inputs.fillRetry);
    authorize.mockRejectedValueOnce(
      Object.assign(new Error('Denied'), { status: 403 }),
    );
    const calls = vi.mocked(host.settings).mock.calls.length;
    await expect(
      execute({ operation: 'save', scope: 'tenant', ...inputs.save }),
    ).rejects.toMatchObject({ status: 403 });
    expect(vi.mocked(host.settings)).toHaveBeenCalledTimes(calls);
  });
  it('refuses forged authority and malformed fields for every operation before authorization or storage', async () => {
    const host = {
      authorize: vi.fn(),
      settings: vi.fn(),
    } as unknown as LanguageOperationHost;
    const execute = createLanguageOperationExecutor(host);
    for (const { operation } of languageOperationDefinitions) {
      const valid = { operation, scope: 'tenant', ...inputs[operation] };
      expect(parseLanguageOperation(valid)).toEqual(valid);
      for (const field of [
        'tenantId',
        'actorId',
        'reviewedBy',
        'sessionId',
        'sourceTemplate',
        'sourceDefinitions',
        'glossary',
        'db',
        'permissions',
      ]) {
        await expect(
          execute({ ...valid, [field]: 'forged' }),
        ).rejects.toThrow();
      }
      await expect(
        execute({ ...valid, scope: { type: 'app' } }),
      ).rejects.toThrow();
    }
    for (const input of [
      null,
      [],
      {},
      { operation: 'unknown' },
      { operation: 'inventory', scope: 'tenant', locale: 'not_a_locale' },
      { operation: 'inventory', scope: 'tenant', locale: '' },
      {
        operation: 'fillProgress',
        scope: 'tenant',
        ids: Array(1001).fill('x'),
      },
      {
        operation: 'preferences',
        scope: 'tenant',
        value: { ...inputs.preferences.value, tenantId: 'b' },
      },
    ]) {
      await expect(execute(input)).rejects.toThrow();
    }
    expect(host.authorize).not.toHaveBeenCalled();
    expect(host.settings).not.toHaveBeenCalled();
  });
});
