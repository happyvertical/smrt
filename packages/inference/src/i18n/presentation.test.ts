import { describe, expect, it } from 'vitest';
import { createChatGPTPlanConnection } from '../chatgpt/connection.js';
import { chatgptFailureNote } from '../chatgpt/support.js';
import { findFusionDefinitionIssues } from '../config.js';
import { engineLabel } from '../engine-id.js';
import { cliEngineStatus, inferenceEngineStatus } from '../engine-status.js';
import { probeInferenceCandidate } from '../node.js';
import { inferenceSettingsFailure } from '../settings/host.js';
import { InferenceSettingsConfigError } from '../settings/settings-service.js';
import { messageCatalog } from './catalog.js';
import {
  knownInferenceText,
  translateInferenceText,
  withInferencePresentation,
} from './presentation.js';

const es = Object.fromEntries(
  messageCatalog.messages
    .filter((m) => m.locale === 'es')
    .map((m) => [m.key, m.template]),
);
const t = (key: string, vars?: Record<string, string | number>) =>
  (es[key] ?? key).replace(/\{([A-Za-z]\w*)\}/g, (original, name: string) =>
    String(vars?.[name] ?? original),
  );
describe('package-owned inference presentation', () => {
  it('translates every known diagnostic template without changing unknown data', () => {
    expect(translateInferenceText('your API key', (key) => key)).toBe(
      'your API key',
    );
    for (const source of messageCatalog.messages.filter(
      (m) => m.locale === 'en' && m.key.startsWith('inference.presentation.'),
    )) {
      const text = source.template.replace(
        /\{([A-Za-z]\w*)\}/g,
        (_, name: string) => `value-${name}`,
      );
      const expected = es[source.key].replace(
        /\{([A-Za-z]\w*)\}/g,
        (_, name: string) => `value-${name}`,
      );
      expect(knownInferenceText(text, t), source.key).toBe(expected);
      expect(translateInferenceText(text)).toBe(text);
    }
    expect(
      translateInferenceText('Vendor diagnostic {private}: denied', t),
    ).toBe('Vendor diagnostic {private}: denied');
  });
  it('requires producer provenance even for exact stock text and preserves JSON', () => {
    for (const text of [
      'Bot answered yes',
      'Customer must be an object',
      'Ana is not signed in.',
      'Saved.',
      'https://local.test/models answered 401 (credential rejected)',
      '{path} must be an object',
    ]) {
      expect(translateInferenceText(text, t)).toBe(text);
      expect(inferenceSettingsFailure(new Error(text), t).error).toBe(text);
      const unknown = { detail: text };
      expect(translateInferenceText(text, t, unknown, 'detail')).toBe(text);
    }
    const owned = withInferencePresentation(
      {
        detail: 'https://local.test/models answered 401 (credential rejected)',
      },
      'detail',
    );
    expect(translateInferenceText(owned.detail, t, owned, 'detail')).toBe(
      'https://local.test/models respondió 401 (credencial rechazada)',
    );
    const wire = JSON.parse(JSON.stringify(owned));
    expect(wire).toEqual({ detail: owned.detail });
    expect(owned).toEqual({ detail: owned.detail });
    expect(translateInferenceText(wire.detail, t, wire, 'detail')).toBe(
      owned.detail,
    );
    owned.detail = 'Bot answered yes';
    expect(translateInferenceText(owned.detail, t, owned, 'detail')).toBe(
      owned.detail,
    );
  });
  it('carries private presentation from actual package producers', async () => {
    const result = await probeInferenceCandidate(
      {
        provider: 'openai',
        baseUrl: 'https://local.test',
        model: 'user-{model}',
      },
      { fetch: async () => new Response('', { status: 401 }) },
    );
    expect(result.detail).toBe(
      'https://local.test answered 401 (credential rejected)',
    );
    expect(translateInferenceText(result.detail, t, result, 'detail')).toBe(
      'https://local.test respondió 401 (credencial rechazada)',
    );
    const [issue] = findFusionDefinitionIssues(
      null,
      'fusions.user-{key}',
      undefined,
    );
    expect(translateInferenceText(issue.message, t, issue)).toBe(
      'fusions.user-{key} debe ser un objeto con mode y seats',
    );
    expect(JSON.parse(JSON.stringify(issue))).toEqual({
      path: 'fusions.user-{key}',
      code: 'fusion-invalid',
      message: 'fusions.user-{key} must be an object with mode and seats',
    });
  });
  it('keeps protocol defaults while supplying request-local engine and action copy', async () => {
    const found = { installed: false, signedIn: false, ready: false };
    expect(cliEngineStatus('codex', found).message).toBe(
      'Codex is not installed on this computer.',
    );
    expect(cliEngineStatus('codex', found, undefined, t).message).toBe(
      'Codex no está instalado en este equipo.',
    );
    expect(engineLabel('api', t)).toBe('su clave de API');
    expect(engineLabel('chatgpt', t)).toBe('ChatGPT');
    const status = await inferenceEngineStatus('chatgpt', {
      cliStatus: async () => found,
      chatgpt: { status: async () => ({ signedIn: false, signingIn: false }) },
      apiStatus: async () => ({ configured: false }),
      translate: t,
    });
    expect(status.message).toBe('No se ha iniciado sesión en ChatGPT.');
    const error = Object.assign(new Error('raw upstream'), {
      name: 'ChatGPTPlanSessionRevokedError',
    });
    const note = chatgptFailureNote(error, '/settings', t);
    expect(note?.action).toEqual({
      label: 'Iniciar sesión de nuevo',
      href: '/settings',
    });
    expect(note?.message).toContain('Su sesión de ChatGPT ya no es válida.');
    // The existing classifier accepts typed plan failure codes; an unknown error stays unknown.
    expect(
      chatgptFailureNote(new Error('raw upstream'), '/settings', t),
    ).toBeUndefined();
    expect(knownInferenceText('Sign in again', t)).toBe(
      'Iniciar sesión de nuevo',
    );
    expect(error.message).toBe('raw upstream');
  });
  it('localizes structured validation without flattening or changing protocol issues', () => {
    const issue = withInferencePresentation(
      {
        path: 'fusions.user',
        code: 'fusion-invalid' as const,
        message: 'fusions.user must be an object with mode and seats',
      },
      'message',
    );
    const error = new InferenceSettingsConfigError([issue]);
    expect(inferenceSettingsFailure(error, t).error).toBe(
      'Vinculación de inferencia rechazada: fusions.user: fusions.user debe ser un objeto con mode y seats',
    );
    expect(error.issues[0]).toBe(issue);
    expect(error.message).toContain('Inference binding refused:');
    expect(
      inferenceSettingsFailure(new Error('Vendor private detail'), t).error,
    ).toBe('Vendor private detail');
  });
  it('reads a current translator for cached sign-in failures and preserves account data', async () => {
    let reject: (reason: unknown) => void = () => {};
    let signedIn = false;
    let email = '';
    let translate = t;
    const connection = createChatGPTPlanConnection({
      appName: 'test',
      credentialsPath: '/unused',
      translate: (key, vars) => translate(key, vars),
      manager: {
        sessions: async () =>
          signedIn
            ? [
                {
                  clientId: 'test',
                  subject: 'user',
                  email,
                  scopes: ['chatgpt.tokens.use.direct'],
                  expiresAt: 9999999999,
                },
              ]
            : [],
        begin: async () => ({
          authorizationUrl: 'https://auth.openai.com/authorize',
          callback: new Promise((_resolve, rejectFlow) => {
            reject = rejectFlow;
          }),
        }),
        accessToken: async () => 'unused',
        logout: async () => ({ remoteRevocationConfirmed: true }),
      },
    });
    await connection.start();
    await expect(connection.cancel()).rejects.toMatchObject({
      code: 'chatgpt_cancel_unavailable',
      message:
        'Este SDK de autenticación no puede cancelar un inicio de sesión pendiente',
    });
    reject({ code: 'consent_declined' });
    await Promise.resolve();
    expect((await connection.status()).error).toEqual({
      code: 'declined',
      message: 'Se rechazó el inicio de sesión en el navegador.',
    });
    const en = Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === 'en')
        .map((m) => [m.key, m.template]),
    );
    translate = (key) => en[key] ?? key;
    expect((await connection.status()).error?.message).toBe(
      'Sign-in was declined in the browser.',
    );
    signedIn = true;
    translate = t;
    expect((await connection.status()).account?.label).toBe(
      'Cuenta de ChatGPT',
    );
    email = 'User@example.test';
    expect((await connection.status()).account?.label).toBe(
      'User@example.test',
    );
  });
});
