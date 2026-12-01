import * as Sentry from '@sentry/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createHandleClientError,
  initBrowserErrorReporting,
} from './browser.js';
import { sanitizeErrorEvent } from './redaction.js';
import { createHandleServerError, initServerErrorReporting } from './server.js';

const FAKE_DSN = 'https://fakekey@glitchtip.invalid/1';

/** A transport that records envelopes in memory; nothing leaves the process. */
function fakeTransport() {
  const envelopes: unknown[] = [];
  const transport = () => ({
    send: async (envelope: unknown) => {
      envelopes.push(envelope);
      return {};
    },
    flush: async () => true,
  });
  return { envelopes, transport };
}

/** Event payloads of an envelope: items are [headers, payload] pairs. */
function events(envelopes: unknown[]) {
  return envelopes.flatMap((envelope) =>
    ((envelope as [unknown, Array<[{ type: string }, unknown]>])[1] ?? [])
      .filter(([header]) => header.type === 'event')
      .map(([, payload]) => payload as Record<string, unknown>),
  );
}

afterEach(async () => {
  await Sentry.close(100);
});

describe('no-op when unset', () => {
  it('never touches the SDK without a server DSN', () => {
    const sdk = { init: vi.fn(), captureException: vi.fn() };
    const reporter = initServerErrorReporting({ sdk, env: {} });
    reporter.captureException(new Error('x'));
    createHandleServerError(reporter)({
      error: new Error('x'),
      event: { request: { method: 'GET' }, route: { id: '/' } },
      message: 'm',
      status: 500,
    });
    expect(reporter.enabled).toBe(false);
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.captureException).not.toHaveBeenCalled();
  });

  it('treats a blank DSN as unset', () => {
    const sdk = { init: vi.fn(), captureException: vi.fn() };
    expect(
      initServerErrorReporting({ sdk, env: { GLITCHTIP_DSN: '  ' } }).enabled,
    ).toBe(false);
    expect(sdk.init).not.toHaveBeenCalled();
  });

  it('never touches the SDK without a browser DSN, and still handles errors', () => {
    const sdk = { init: vi.fn(), captureException: vi.fn() };
    const reporter = initBrowserErrorReporting({ sdk, env: {} });
    const handle = createHandleClientError(reporter);
    expect(handle({ error: new Error('x'), status: 500, message: '' })).toEqual(
      {
        message: 'An unexpected error occurred',
        errorId: undefined,
      },
    );
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.captureException).not.toHaveBeenCalled();
  });
});

describe('configuration', () => {
  it('server init uses the minimal option set', () => {
    const sdk = { init: vi.fn(), captureException: vi.fn() };
    initServerErrorReporting({
      sdk,
      env: { GLITCHTIP_DSN: FAKE_DSN, SENTRY_RELEASE: 'ignored' },
      release: 'r1',
    });
    const options = sdk.init.mock.calls[0][0];
    expect(options).toMatchObject({
      dsn: FAKE_DSN,
      release: 'r1',
      sendDefaultPii: false,
    });
    expect(options.tracesSampleRate).toBeUndefined();
    expect(options.beforeBreadcrumb()).toBeNull();
    expect(options.beforeSendTransaction()).toBeNull();
  });

  it('server init swaps the Http integration for one that skips bodies', () => {
    const httpIntegration = vi.fn(() => ({ name: 'Http' }));
    const sdk = { init: vi.fn(), captureException: vi.fn(), httpIntegration };
    initServerErrorReporting({ sdk, env: { GLITCHTIP_DSN: FAKE_DSN } });
    const defaults = [{ name: 'Http' }, { name: 'Other' }];
    const result = sdk.init.mock.calls[0][0].integrations(defaults);
    expect(httpIntegration).toHaveBeenCalledWith({
      maxIncomingRequestBodySize: 'none',
    });
    expect(result[1]).toBe(defaults[1]);
  });

  it('browser DSN honours envPrefix', () => {
    const sdk = { init: vi.fn(), captureException: vi.fn() };
    const env = {
      PUBLIC_GLITCHTIP_DSN: 'https://wrong@glitchtip.invalid/9',
      PUBLIC_ACME_GLITCHTIP_DSN: FAKE_DSN,
    };
    expect(initBrowserErrorReporting({ sdk, env }).enabled).toBe(true);
    expect(sdk.init.mock.calls[0][0].dsn).toBe(
      'https://wrong@glitchtip.invalid/9',
    );
    sdk.init.mockClear();
    expect(
      initBrowserErrorReporting({ sdk, env, envPrefix: 'ACME_' }).enabled,
    ).toBe(true);
    expect(sdk.init.mock.calls[0][0].dsn).toBe(FAKE_DSN);
    expect(sdk.init.mock.calls[0][0].sendDefaultPii).toBe(false);
  });
});

describe('server handleError', () => {
  const event = { request: { method: 'POST' }, route: { id: '/items/[id]' } };

  it('reports 5xx with route, method and status only', () => {
    const captureException = vi.fn();
    const handle = createHandleServerError({ enabled: true, captureException });
    const error = new Error('boom');
    expect(
      handle({ error, event, message: 'Internal Error', status: 500 }),
    ).toEqual({ message: 'Internal Error' });
    expect(captureException).toHaveBeenCalledWith(error, {
      method: 'POST',
      route: '/items/[id]',
      status: '500',
    });
  });

  it('ignores 4xx', () => {
    const captureException = vi.fn();
    const handle = createHandleServerError({ enabled: true, captureException });
    handle({ error: new Error('x'), event, message: 'Not found', status: 404 });
    expect(captureException).not.toHaveBeenCalled();
  });
});

describe('golden payload (real SDK, fake transport)', () => {
  it('server: only the redacted exception leaves the process', async () => {
    const { envelopes, transport } = fakeTransport();
    const reporter = initServerErrorReporting({
      sdk: Sentry as never,
      env: { GLITCHTIP_DSN: FAKE_DSN, NODE_ENV: 'production' },
      transport,
    });

    Sentry.addBreadcrumb({
      message: 'GET /secret?token=abc',
      category: 'http',
    });
    Sentry.setUser({
      id: 'u-1',
      email: 'person@example.invalid',
      ip_address: '1.2.3.4',
    });
    Sentry.setContext('request-ish', { cookie: 'session=abc' });
    Sentry.setExtra('body', 'password=hunter2');
    Sentry.setTag('customer', 'acme');

    createHandleServerError(reporter)({
      error: new Error('failed for person@example.invalid with token abc'),
      event: { request: { method: 'POST' }, route: { id: '/api/[id]' } },
      message: 'Internal Error',
      status: 500,
    });
    await Sentry.flush(1000);

    const [payload] = events(envelopes);
    expect(payload).toBeDefined();
    for (const key of [
      'request',
      'user',
      'breadcrumbs',
      'contexts',
      'extra',
      'server_name',
      'modules',
      'message',
    ]) {
      expect(payload).not.toHaveProperty(key);
    }
    expect(payload.tags).toEqual({
      method: 'POST',
      route: '/api/[id]',
      status: '500',
    });
    const serialised = JSON.stringify(payload);
    for (const leak of [
      'person@example',
      'hunter2',
      'session=abc',
      '1.2.3.4',
      'token abc',
      'secret?token',
    ]) {
      expect(serialised).not.toContain(leak);
    }
    const [exception] = (
      payload.exception as { values: Array<Record<string, unknown>> }
    ).values;
    expect(exception.type).toBe('Error');
    expect(exception.value).toBe('[redacted]');
  });

  it('browser: only the redacted exception leaves the process', async () => {
    const { envelopes, transport } = fakeTransport();
    const reporter = initBrowserErrorReporting({
      sdk: Sentry as never,
      env: { PUBLIC_GLITCHTIP_DSN: FAKE_DSN },
      transport,
    });
    Sentry.addBreadcrumb({ message: 'click #pay', category: 'ui.click' });
    Sentry.setUser({ id: 'u-2', email: 'other@example.invalid' });
    createHandleClientError(reporter)({
      error: new Error('card 4242 declined'),
      status: 500,
      message: '',
    });
    await Sentry.flush(1000);

    const [payload] = events(envelopes);
    expect(payload).toBeDefined();
    for (const key of ['request', 'user', 'breadcrumbs', 'contexts', 'extra']) {
      expect(payload).not.toHaveProperty(key);
    }
    const serialised = JSON.stringify(payload);
    for (const leak of ['other@example', 'click #pay', '4242']) {
      expect(serialised).not.toContain(leak);
    }
  });
});

describe('frame filename redaction', () => {
  it('strips query strings and fragments from frame filenames', () => {
    const event = {
      exception: {
        values: [
          {
            stacktrace: {
              frames: [
                {
                  filename: 'https://x.invalid/a.js?token=abc#frag',
                  lineno: 1,
                },
                { filename: '/srv/app/b.js?session=zzz', lineno: 2 },
              ],
            },
          },
        ],
      },
    };
    const out = JSON.stringify(sanitizeErrorEvent(event));
    expect(out).not.toMatch(/token=abc|session=zzz|frag/);
    expect(out).toContain('https://x.invalid/a.js');
  });

  it('real SDK server and browser payloads carry no frame query', async () => {
    for (const kind of ['server', 'browser'] as const) {
      const { envelopes, transport } = fakeTransport();
      const err = new Error('boom');
      err.stack =
        'Error: boom\n    at fn (https://x.invalid/app.js?token=SECRETQ#h:3:4)';
      if (kind === 'server') {
        const r = initServerErrorReporting({
          sdk: Sentry as never,
          env: { GLITCHTIP_DSN: FAKE_DSN },
          transport,
        });
        r.captureException(err);
      } else {
        const r = initBrowserErrorReporting({
          sdk: Sentry as never,
          env: { PUBLIC_GLITCHTIP_DSN: FAKE_DSN },
          transport,
        });
        r.captureException(err);
      }
      await Sentry.flush(1000);
      const serialised = JSON.stringify(events(envelopes));
      expect(serialised).not.toMatch(/SECRETQ|token=/);
    }
  });
});

describe('sanitizeErrorEvent', () => {
  it('strips frame variables and keeps location only', () => {
    const event = {
      exception: {
        values: [
          {
            value: 'secret',
            raw_stacktrace: {},
            mechanism: { data: { a: 1 } },
            stacktrace: {
              frames: [
                {
                  filename: 'a.js',
                  lineno: 3,
                  vars: { pw: 'x' },
                  context_line: 'code',
                },
              ],
            },
          },
        ],
      },
      tags: { route: '/a', customer: 'acme' },
    };
    const out = sanitizeErrorEvent(event);
    expect(out.exception.values[0]).toEqual({
      value: '[redacted]',
      mechanism: {},
      stacktrace: { frames: [{ filename: 'a.js', lineno: 3 }] },
    });
    expect(out.tags).toEqual({ route: '/a' });
  });
});
