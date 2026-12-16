import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as Sentry from '@sentry/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageCatalog } from '../i18n/catalog.js';
import {
  createHandleClientError,
  initBrowserErrorReporting,
} from './browser.js';
import { sanitizeErrorEvent } from './redaction.js';
import {
  createHandleServerError,
  getServerErrorReporter,
  initServerErrorReporting,
  installFatalErrorFlush,
  resetServerErrorReporting,
} from './server.js';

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
  resetServerErrorReporting();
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

describe('browser hook display fallbacks', () => {
  it('translates only owned stock fallbacks with the current explicit translator', () => {
    const captureWithId = vi.fn((_error: unknown) => 'reported-id');
    const error = new Error('Exception data is not page copy');
    let locale = 'es';
    const translate = vi.fn(
      (key: string) =>
        messageCatalog.messages.find(
          (entry) => entry.locale === locale && entry.key === key,
        )?.template,
    );
    const handle = createHandleClientError({ captureWithId }, translate);

    for (const message of ['', 'Private upstream 404 diagnostic']) {
      expect.soft(handle({ status: 404, message, error })).toEqual({
        message: 'No se encontró la página',
      });
    }
    expect(captureWithId).not.toHaveBeenCalled();
    expect.soft(handle({ status: 500, message: '', error })).toEqual({
      message: 'Se produjo un error inesperado',
      errorId: 'reported-id',
    });
    expect
      .soft(translate.mock.calls)
      .toEqual([
        ['product_kit.browser_error.not_found'],
        ['product_kit.browser_error.not_found'],
        ['product_kit.browser_error.unexpected'],
      ]);
    translate.mockClear();

    for (const message of [
      'product_kit.browser_error.not_found',
      'An unexpected error occurred',
      '  Custom page copy  ',
    ]) {
      expect(handle({ status: 500, message, error })).toEqual({
        message,
        errorId: 'reported-id',
      });
    }
    expect(translate).not.toHaveBeenCalled();
    expect(captureWithId.mock.calls).toEqual([
      [error],
      [error],
      [error],
      [error],
    ]);
    locale = 'en';
    expect(handle({ status: 404, message: 'Still private', error })).toEqual({
      message: 'Not found',
    });
  });

  it('keeps the legacy canned 404 and missing-message results', () => {
    const captureWithId = vi.fn((_error: unknown) => undefined);
    const error = new Error('Do not display');
    for (const translate of [undefined, () => undefined]) {
      const handle = createHandleClientError({ captureWithId }, translate);
      expect(handle({ status: 404, message: 'Do not promote', error })).toEqual(
        {
          message: 'Not found',
        },
      );
      expect(handle({ status: 400, message: '', error })).toEqual({
        message: 'An unexpected error occurred',
        errorId: undefined,
      });
    }
    expect(captureWithId.mock.calls).toEqual([[error], [error]]);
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
    const capturedAt = Date.now() / 1000;
    const { errorId } = createHandleClientError(reporter)({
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
    expect(payload).toHaveProperty('exception.values.0.value', '[redacted]');
    // SDK-generated values can coincidentally contain the synthetic card digits.
    const { event_id: eventId, timestamp, ...content } = payload;
    expect(errorId).toMatch(/^[a-f0-9]{32}$/);
    expect(eventId).toBe(errorId);
    expect(timestamp).toBeGreaterThanOrEqual(capturedAt - 1);
    expect(timestamp).toBeLessThanOrEqual(Date.now() / 1000 + 1);
    const serialised = JSON.stringify(content);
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

describe('process-wide initialisation guard', () => {
  it('a second init returns the first reporter and leaves the SDK alone', () => {
    const first = { init: vi.fn(), captureException: vi.fn() };
    const second = { init: vi.fn(), captureException: vi.fn() };
    const env = { GLITCHTIP_DSN: FAKE_DSN };
    const a = initServerErrorReporting({ sdk: first, env });
    const b = initServerErrorReporting({ sdk: second, env });
    expect(b).toBe(a);
    expect(getServerErrorReporter()).toBe(a);
    expect(first.init).toHaveBeenCalledTimes(1);
    expect(second.init).not.toHaveBeenCalled();
  });

  it('a disabled init records nothing, so a later enabled one still starts', () => {
    const sdk = { init: vi.fn(), captureException: vi.fn() };
    initServerErrorReporting({ sdk, env: {} });
    expect(getServerErrorReporter()).toBeUndefined();
    initServerErrorReporting({ sdk, env: { GLITCHTIP_DSN: FAKE_DSN } });
    expect(sdk.init).toHaveBeenCalledTimes(1);
  });
});

describe('excludeIntegrations', () => {
  it('drops the named SDK default integrations', () => {
    const sdk = { init: vi.fn(), captureException: vi.fn() };
    initServerErrorReporting({
      sdk,
      env: { GLITCHTIP_DSN: FAKE_DSN },
      excludeIntegrations: ['OnUncaughtException', 'OnUnhandledRejection'],
    });
    const defaults = [
      { name: 'OnUncaughtException' },
      { name: 'OnUnhandledRejection' },
      { name: 'Other' },
    ];
    expect(sdk.init.mock.calls[0][0].integrations(defaults)).toEqual([
      { name: 'Other' },
    ]);
  });
});

describe('flush', () => {
  it('is a resolved no-op when disabled', async () => {
    const reporter = initServerErrorReporting({
      sdk: { init: vi.fn(), captureException: vi.fn() },
      env: {},
    });
    await expect(reporter.flush?.()).resolves.toBe(true);
  });

  it('asks the SDK to flush with the default 2 s bound', async () => {
    const flush = vi.fn(async () => true);
    const reporter = initServerErrorReporting({
      sdk: { init: vi.fn(), captureException: vi.fn(), flush },
      env: { GLITCHTIP_DSN: FAKE_DSN },
    });
    await expect(reporter.flush?.()).resolves.toBe(true);
    expect(flush).toHaveBeenCalledWith(2000);
  });

  it('gives up on a stuck SDK at the bound and never rejects', async () => {
    const stuck = initServerErrorReporting({
      sdk: {
        init: vi.fn(),
        captureException: vi.fn(),
        flush: () => new Promise(() => {}),
      },
      env: { GLITCHTIP_DSN: FAKE_DSN },
    });
    const started = Date.now();
    await expect(stuck.flush?.(50)).resolves.toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);

    resetServerErrorReporting();
    const failing = initServerErrorReporting({
      sdk: {
        init: vi.fn(),
        captureException: vi.fn(),
        flush: () => Promise.reject(new Error('down')),
      },
      env: { GLITCHTIP_DSN: FAKE_DSN },
    });
    await expect(failing.flush?.()).resolves.toBe(false);
  });
});

describe('installFatalErrorFlush', () => {
  function fakeProcess() {
    const listeners: Array<(error: unknown) => void> = [];
    return {
      listeners,
      on: (_: string, fn: (error: unknown) => void) => {
        listeners.push(fn);
      },
      off: (_: string, fn: (error: unknown) => void) => {
        listeners.splice(listeners.indexOf(fn), 1);
      },
    };
  }

  it('does nothing for a disabled reporter', () => {
    const proc = fakeProcess();
    const reporter = initServerErrorReporting({
      sdk: { init: vi.fn(), captureException: vi.fn() },
      env: {},
    });
    installFatalErrorFlush(reporter, { process: proc as never });
    expect(proc.listeners).toHaveLength(0);
  });

  it('captures, waits for the flush, then exits 1', async () => {
    const order: string[] = [];
    let release: (value: boolean) => void = () => {};
    const sdk = {
      init: vi.fn(),
      captureException: vi.fn(() => void order.push('capture')),
      flush: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            order.push('flush');
            release = resolve;
          }),
      ),
    };
    const reporter = initServerErrorReporting({
      sdk,
      env: { GLITCHTIP_DSN: FAKE_DSN },
    });
    const proc = fakeProcess();
    const exit = vi.fn((code: number) => void order.push(`exit ${code}`));
    const log = vi.fn();
    installFatalErrorFlush(reporter, { process: proc as never, exit, log });

    const crash = new Error('boom');
    proc.listeners[0](crash);
    proc.listeners[0](crash); // a second fault while flushing is ignored
    expect(exit).not.toHaveBeenCalled();
    release(true);
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    expect(order).toEqual(['capture', 'flush', 'exit 1']);
    expect(sdk.captureException).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain('boom');
  });

  it('still exits 1 when the flush times out', async () => {
    const reporter = initServerErrorReporting({
      sdk: {
        init: vi.fn(),
        captureException: vi.fn(),
        flush: () => new Promise(() => {}),
      },
      env: { GLITCHTIP_DSN: FAKE_DSN },
    });
    const proc = fakeProcess();
    const exit = vi.fn();
    installFatalErrorFlush(reporter, {
      process: proc as never,
      exit,
      log: vi.fn(),
      flushTimeoutMs: 30,
    });
    proc.listeners[0](new Error('x'));
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
  });

  it('uninstall removes the listener', () => {
    const reporter = initServerErrorReporting({
      sdk: { init: vi.fn(), captureException: vi.fn() },
      env: { GLITCHTIP_DSN: FAKE_DSN },
    });
    const proc = fakeProcess();
    const off = installFatalErrorFlush(reporter, { process: proc as never });
    off();
    expect(proc.listeners).toHaveLength(0);
  });
});

describe('crash exit code with a stuck flush (real process)', () => {
  it('exits 1 at the deadline even when nothing else holds the event loop', () => {
    const server = fileURLToPath(new URL('./server.ts', import.meta.url));
    const script = `
      import { initServerErrorReporting, installFatalErrorFlush } from ${JSON.stringify(server)};
      const reporter = initServerErrorReporting({
        env: { GLITCHTIP_DSN: 'https://fakekey@glitchtip.invalid/1' },
        sdk: { init() {}, captureException() {}, flush: () => new Promise(() => {}) },
      });
      installFatalErrorFlush(reporter, { flushTimeoutMs: 300, log: () => {} });
      throw new Error('crash');
    `;
    const started = Date.now();
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      { encoding: 'utf8', timeout: 20_000 },
    );
    expect(result.status, result.stderr).toBe(1);
    expect(Date.now() - started).toBeLessThan(15_000);
  });
});
