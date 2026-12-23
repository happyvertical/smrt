import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  compareVersions,
  createDesktopErrorReporter,
  createDesktopSupport,
  createMemoryOptInStore,
  createUpdateAwareness,
  type DesktopErrorReport,
  normalizeRelayUrl,
} from './index.js';

const RELAY = 'https://relay.example.test';

/** A fake relay: 401 until a guest session exists, then accepts reports. */
function fakeRelay() {
  const calls: Array<{
    url: string;
    method: string;
    headers: Record<string, string>;
    body: unknown;
  }> = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status });
    if (url.endsWith('/guest-session')) {
      return json({ guestToken: 'guest-token-fake' });
    }
    if (!headers['x-support-guest-token']) return json({ error: 'no' }, 401);
    return json({ submissionId: 'sub-1', status: 'received' });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

const SECRET_HEADERS = /signature|timestamp|product|secret|authorization|key/i;

describe('desktop report a problem', () => {
  it('submits to the relay with app diagnostics and no secret headers', async () => {
    const relay = fakeRelay();
    const update = createUpdateAwareness({
      currentVersion: '1.2.0',
      platform: 'darwin',
      getLatestVersion: async () => '1.3.0',
    });
    await update.check();
    const support = createDesktopSupport({
      relayUrl: RELAY,
      fetch: relay.fetch,
      update,
    });

    await support.report({
      category: 'bug',
      description: 'It broke',
      extra: { screen: 'editor' },
    });

    const submits = relay.calls.filter((c) => c.url.endsWith('/requests'));
    expect(submits).toHaveLength(2); // 401, guest session, retry
    for (const call of relay.calls) {
      expect(call.url.startsWith(`${RELAY}/api/support/`)).toBe(true);
      for (const name of Object.keys(call.headers)) {
        if (name === 'x-support-guest-token') continue;
        expect(name).not.toMatch(SECRET_HEADERS);
      }
    }
    const sent = submits[1].body as Record<string, unknown>;
    expect(sent.clientInfo).toEqual({ version: '1.2.0', platform: 'darwin' });
    expect(sent.diagnostics).toEqual({
      app: {
        appVersion: '1.2.0',
        platform: 'darwin',
        updateStatus: 'update_available',
        latestVersion: '1.3.0',
      },
      product: { screen: 'editor' },
    });
    expect(submits[1].headers['x-support-guest-token']).toBe(
      'guest-token-fake',
    );
  });

  it('accepts no secret option and refuses unsafe relay urls', () => {
    expect(() => normalizeRelayUrl('http://relay.example.test')).toThrow(
      /https/,
    );
    expect(() =>
      normalizeRelayUrl('https://user:pw@relay.example.test'),
    ).toThrow();
    expect(() =>
      normalizeRelayUrl('https://relay.example.test/?k=v'),
    ).toThrow();
    expect(normalizeRelayUrl('http://localhost:3000/')).toBe(
      'http://localhost:3000',
    );
  });

  it('desktop sources never reference the secret or signing', () => {
    const dir = __dirname;
    const sources = readdirSync(dir).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts'),
    );
    for (const file of sources) {
      const text = readFileSync(join(dir, file), 'utf8');
      expect(text, file).not.toMatch(
        /WORK_SUPPORT|signRequest|createHmac|x-work|productKey|signingKey/i,
      );
    }
  });
});

function boom() {
  const error = new Error('card 4111 for jane@example.test failed');
  error.stack = [
    'Error: card 4111 for jane@example.test failed',
    '    at charge (/Users/jane/App/src/pay.ts:10:5)',
    '    at /Users/jane/App/src/main.ts:3:1',
  ].join('\n');
  return error;
}

describe('desktop error reporter', () => {
  it('skips over-long stack lines without matching them', async () => {
    const sent: DesktopErrorReport[] = [];
    const optIn = createMemoryOptInStore();
    optIn.set(true);
    const error = new Error('x');
    error.stack = [
      'Error: x',
      `    at ${' ('.repeat(100_000)}`,
      '    at run (/app/main.ts:3:7)',
    ].join('\n');

    const started = performance.now();
    await createDesktopErrorReporter({
      optIn,
      sink: (report) => {
        sent.push(report);
      },
    }).captureException(error);

    expect(performance.now() - started).toBeLessThan(2_000);
    expect(sent[0]?.exception.values[0]?.stacktrace?.frames).toMatchObject([
      { filename: 'main.ts', lineno: 3, colno: 7 },
    ]);
  }, 120_000);

  it('sends nothing by default', async () => {
    const sink = vi.fn();
    expect(
      await createDesktopErrorReporter({ sink }).captureException(boom()),
    ).toBe(false);
    const off = createMemoryOptInStore();
    await createDesktopErrorReporter({ optIn: off, sink }).captureException(
      boom(),
    );
    expect(sink).not.toHaveBeenCalled();
  });

  it('after opt-in sends only the redacted exception, then stops on opt-out', async () => {
    const sent: DesktopErrorReport[] = [];
    const optIn = createMemoryOptInStore();
    const reporter = createDesktopErrorReporter({
      optIn,
      sink: (report) => {
        sent.push(report);
      },
    });

    optIn.set(true);
    expect(await reporter.captureException(boom())).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      exception: {
        values: [
          {
            type: 'Error',
            value: '[redacted]',
            stacktrace: {
              frames: [
                {
                  filename: 'main.ts',
                  lineno: 3,
                  colno: 1,
                  in_app: true,
                },
                {
                  function: 'charge',
                  filename: 'pay.ts',
                  lineno: 10,
                  colno: 5,
                  in_app: true,
                },
              ],
            },
          },
        ],
      },
    });
    const text = JSON.stringify(sent[0]);
    expect(text).not.toMatch(/jane|4111|Users/);

    optIn.set(false);
    expect(await reporter.captureException(boom())).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('never throws into the app when the sink or store fails', async () => {
    const reporter = createDesktopErrorReporter({
      optIn: createMemoryOptInStore(true),
      sink: () => {
        throw new Error('sink down');
      },
    });
    expect(await reporter.captureException('plain string')).toBe(false);
  });

  it('reports a non-Error value without leaking it', async () => {
    const sent: DesktopErrorReport[] = [];
    const reporter = createDesktopErrorReporter({
      optIn: createMemoryOptInStore(true),
      sink: (report) => {
        sent.push(report);
      },
    });
    await reporter.captureException({ secretish: 'private data' });
    expect(JSON.stringify(sent)).not.toContain('private');
  });
});

describe('desktop frame url redaction', () => {
  it('drops query strings and fragments from frame filenames', async () => {
    const sent: DesktopErrorReport[] = [];
    const reporter = createDesktopErrorReporter({
      optIn: createMemoryOptInStore(true),
      sink: (report) => {
        sent.push(report);
      },
    });
    const error = new Error('x');
    error.stack = [
      'Error: x',
      '    at run (app://bundle/main.js?token=SECRETQ#frag:3:1)',
    ].join('\n');
    await reporter.captureException(error);
    const text = JSON.stringify(sent);
    expect(text).not.toMatch(/SECRETQ|token|frag/);
    expect(text).toContain('main.js');
  });
});

describe('update awareness', () => {
  it('compares versions', () => {
    expect(compareVersions('1.2.0', '1.10.0')).toBeLessThan(0);
    expect(compareVersions('2.0', '2.0.0')).toBe(0);
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.10')).toBeLessThan(0);
    expect(compareVersions('nope', '1.0.0')).toBeNull();
  });

  it('reports status from an injected source', async () => {
    const latest = { value: '1.0.0' as string | null };
    const update = createUpdateAwareness({
      currentVersion: '1.0.0',
      platform: 'win32',
      getLatestVersion: async () => latest.value,
    });
    expect(update.snapshot().status).toBe('not_checked');
    expect((await update.check()).status).toBe('up_to_date');
    latest.value = '1.0.1';
    expect((await update.check()).status).toBe('update_available');
    latest.value = null;
    expect((await update.check()).status).toBe('unknown');
    expect(update.diagnostics()).toEqual({
      appVersion: '1.0.0',
      platform: 'win32',
      updateStatus: 'unknown',
    });
  });

  it('treats a failing source as unknown', async () => {
    const update = createUpdateAwareness({
      currentVersion: '1.0.0',
      platform: 'linux',
      getLatestVersion: async () => {
        throw new Error('offline');
      },
    });
    expect((await update.check()).status).toBe('unknown');
  });
});
