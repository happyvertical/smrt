import { describe, expect, it } from 'vitest';
import { createInferenceSettingsController } from '../settings/controller.js';
import {
  type InferenceSettingsHost,
  inferenceSettingsFailure,
} from '../settings/host.js';
import { bindInferenceKey, InferenceKeyOriginError } from '../settings/keys.js';
import { InferenceBindingInUseError } from '../settings/settings-service.js';
import {
  InferenceBindingValueError,
  normalizeAllowList,
  normalizeTierTarget,
} from '../settings/targets.js';
import { messageCatalog } from './catalog.js';
import { translateInferenceText } from './presentation.js';

const translator = (locale: string) => {
  const messages = Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  );
  return (key: string, vars?: Record<string, string | number>) =>
    (messages[key] ?? key).replace(/\{([A-Za-z]\w*)\}/g, (raw, name) =>
      String(vars?.[name] ?? raw),
    );
};
const es = translator('es');
function failure(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected failure');
}
describe('nested package diagnostic provenance', () => {
  it('localizes actual target and key reasons while keeping raw errors unchanged', () => {
    const target = failure(() => normalizeTierTarget('tier:good', 42));
    const key = failure(() =>
      bindInferenceKey({
        provider: 'openai',
        key: 'unused',
        baseUrl: 'invalid',
      }),
    );
    for (const [error, expected] of [
      [
        target,
        'Vinculación de inferencia no válida "tier:good": el destino de un nivel es un objeto',
      ],
      [key, 'No se puede vincular la clave: la URL base no es una URL'],
    ] as const) {
      const raw = error.message;
      expect(inferenceSettingsFailure(error, es).error).toBe(expected);
      for (const locale of ['en', 'es', 'en'])
        expect(translateInferenceText(raw, translator(locale), error)).toBe(
          locale === 'es' ? expected : raw,
        );
      expect(error.message).toBe(raw);
      const wire = JSON.parse(JSON.stringify(error));
      expect(translateInferenceText(raw, es, wire)).toBe(raw);
    }
  });
  it('translates the counted tenant references but preserves caller referrers even equal to stock prose', () => {
    const refs = [
      'config tiers.good',
      '2 tenant binding(s)',
      'Bot answered yes',
      'literal {key}, comma',
    ];
    const error = new InferenceBindingInUseError('alias:user', refs, 2);
    const raw = error.message;
    expect(inferenceSettingsFailure(error, es).error).toBe(
      'alias:user sigue siendo referenciado por ' +
        refs.join(', ') +
        ', vinculaciones de inquilinos: 2',
    );
    expect(error.referrers).toBe(refs);
    expect(error.tenantReferences).toBe(2);
    expect(error.message).toBe(raw);
    expect(
      inferenceSettingsFailure(
        new InferenceBindingInUseError('alias:user', refs, 0),
        es,
      ).error,
    ).toBe('alias:user sigue siendo referenciado por ' + refs.join(', '));
  });
  it('keeps dynamic reason variables literal and protocol interpolation unchanged', () => {
    const literal = 'a tier target is an object {user}';
    const error = failure(() =>
      normalizeTierTarget('user', { model: 'model', [literal]: true }),
    );
    expect(error.message).toBe(
      `Invalid inference binding "user": unsupported member(s) ${literal} (endpoints and inline candidates belong in an alias)`,
    );
    expect(inferenceSettingsFailure(error, es).error).toBe(
      es('inference.presentation.invalid_binding', {
        binding: 'user',
        reason: es('inference.presentation.binding_reason_2', {
          value1: literal,
        }),
      }),
    );
    expect(failure(() => normalizeAllowList('user', [undefined])).message).toBe(
      'Invalid inference binding "user": invalid allow-list entry undefined',
    );
  });
  it('does not infer nested provenance from arbitrary caller reasons', () => {
    for (const reason of [
      'a tier target is an object',
      'the base URL is not a URL',
      '2 tenant binding(s)',
      'Bot answered yes',
      'unknown {value}',
    ]) {
      const error = new InferenceBindingValueError('user', reason);
      expect(inferenceSettingsFailure(error, es).error).toBe(
        'Vinculación de inferencia no válida "user": ' + reason,
      );
      expect(
        inferenceSettingsFailure(new InferenceKeyOriginError(reason), es).error,
      ).toBe('No se puede vincular la clave: ' + reason);
    }
  });
  it('translates known reasons through the actual controller write boundary', async () => {
    const host = {
      settingsService: async () => ({
        setTierOverride: async () => normalizeTierTarget('tier:good', 42),
      }),
    } as unknown as InferenceSettingsHost;
    const controller = createInferenceSettingsController({
      host,
      preferenceStore: async () => ({}) as never,
    });
    const session = { tenantId: 'tenant', can: () => true, translate: es };
    const outcome = await controller.saveTier(session, {
      scope: 'app',
      tier: 'good',
      target: 42 as never,
    });
    expect(outcome).toEqual({
      ok: false,
      status: 400,
      error:
        'Vinculación de inferencia no válida "tier:good": el destino de un nivel es un objeto',
    });
  });
  it('translates a key-origin refusal through the actual controller saveKey path', async () => {
    const controller = createInferenceSettingsController({
      host: { userResolver: () => ({}) } as InferenceSettingsHost,
      preferenceStore: async () => ({
        load: async () => ({
          tenant: { payload: {}, revision: null },
          user: null,
          issues: [],
          canCustomize: { tenant: true, user: true },
        }),
        save: async () => ({ ok: true }),
        reset: async () => ({ ok: true }),
      }),
    });
    const outcome = await controller.saveKey(
      { tenantId: 'tenant', can: () => true, translate: es },
      { provider: 'openai', key: 'unused-local-test', baseUrl: 'invalid' },
    );
    expect(outcome).toEqual({
      ok: false,
      status: 400,
      error: 'No se puede vincular la clave: la URL base no es una URL',
    });
  });
});
