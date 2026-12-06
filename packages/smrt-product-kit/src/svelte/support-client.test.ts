// @vitest-environment jsdom

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SUPPORT_API_BASE_PATH,
  SUPPORT_CATEGORIES,
  SUPPORT_PRODUCT_HEADER,
  SUPPORT_SIGNATURE_HEADER,
  SUPPORT_TIMESTAMP_HEADER,
  verifySupportSignature,
} from '@happyvertical/smrt-support-contract';
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { messageCatalog } from '../i18n/catalog.js';
import { createSupportHandler } from '../support/handler.js';
import { createInMemorySupportClient } from '../support/testing.js';
import LocalizedSupport from './__tests__/localized-support-harness.svelte';
import {
  createMemoryTokenStore,
  createSupportApi,
  SUPPORT_CATEGORY_VALUES,
} from './api.js';
import MyRequests from './MyRequests.svelte';
import ReportProblem from './ReportProblem.svelte';

const SECRET = 'fake-secret-value';
const PRODUCT = 'example-product';
const env = {
  WORK_SUPPORT_URL: 'https://work.example.test',
  WORK_SUPPORT_PRODUCT_KEY: PRODUCT,
  WORK_SUPPORT_SECRET: SECRET,
};

/** A fake Work that checks the kit's signature, backed by the in-memory harness. */
function createFakeWork() {
  const memory = createInMemorySupportClient();
  const upstream: Array<{ method: string; path: string; signed: boolean }> = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const body = init?.body as string | Uint8Array | undefined;
    const signed =
      headers.get(SUPPORT_PRODUCT_HEADER) === PRODUCT &&
      verifySupportSignature({
        secrets: [SECRET],
        method,
        pathWithQuery: `${url.pathname}${url.search}`,
        body,
        timestampHeader: headers.get(SUPPORT_TIMESTAMP_HEADER),
        signatureHeader: headers.get(SUPPORT_SIGNATURE_HEADER),
        now: new Date(),
      });
    upstream.push({ method, path: url.pathname, signed });
    if (!signed)
      return Response.json({ error: 'bad signature' }, { status: 401 });
    const rel = url.pathname.slice(SUPPORT_API_BASE_PATH.length);
    const ok = (data: unknown, status = 200) => Response.json(data, { status });
    if (method === 'POST' && rel === '') {
      return ok(await memory.client.submit(JSON.parse(String(body))), 201);
    }
    if (method === 'POST' && rel === '/attachments') {
      return ok(
        await memory.client.uploadAttachment(body as Uint8Array, {
          contentType: headers.get('content-type') ?? '',
        }),
      );
    }
    let m = /^\/users\/([^/]+)\/submissions$/.exec(rel);
    if (method === 'GET' && m) {
      return ok(
        await memory.client.listUserSubmissions(
          decodeURIComponent(m[1] as string),
        ),
      );
    }
    m = /^\/submissions\/([^/]+)$/.exec(rel);
    if (method === 'GET' && m) {
      return ok(
        await memory.client.getSubmission(decodeURIComponent(m[1] as string), {
          externalUserId: url.searchParams.get('externalUserId') ?? undefined,
        }),
      );
    }
    m = /^\/submissions\/([^/]+)\/messages$/.exec(rel);
    if (method === 'POST' && m) {
      return ok(
        await memory.client.replyToSubmission(
          decodeURIComponent(m[1] as string),
          JSON.parse(String(body)),
        ),
      );
    }
    return ok({ error: 'not found' }, 404);
  };
  return { memory, fetchFn, upstream };
}

/** The browser's fetch, routed straight into the real kit handler. */
function createApp() {
  const work = createFakeWork();
  const handler = createSupportHandler({ env, fetch: work.fetchFn });
  const browser: Array<{ url: string; headers: Headers; body: string }> = [];
  const browserFetch: typeof fetch = async (input, init) => {
    const request = new Request(
      new URL(String(input), 'https://app.test'),
      init,
    );
    browser.push({
      url: String(input),
      headers: request.headers,
      body: init?.body ? String(init.body) : '',
    });
    const response = await handler(request);
    return response ?? new Response('not found', { status: 404 });
  };
  const api = createSupportApi({
    fetch: browserFetch,
    tokenStore: createMemoryTokenStore(),
  });
  return { work, api, browser };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) {
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

function snapshot(locale: 'en' | 'es', edits: Record<string, string> = {}) {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((entry) => entry.locale === locale)
          .map((entry) => [entry.key, entry.template]),
      ),
      ...edits,
    },
  };
}

describe('support Svelte client against the real kit handlers', () => {
  it('submits a report with a screenshot and diagnostics, then shows it with its reply', async () => {
    const { work, api, browser } = createApp();

    const onsubmitted = (r: { caseNumber: string }) => {
      submitted.push(r.caseNumber);
    };
    const submitted: string[] = [];
    const store = createI18nContext(snapshot('en'));
    render(LocalizedSupport, {
      props: {
        view: 'report',
        store,
        api,
        clientInfo: { version: '1.2.3', platform: 'web' },
        diagnosticsExtra: () => ({ route: '/settings' }),
        onsubmitted,
      },
    });
    await userEvent.selectOptions(
      screen.getByLabelText('What is this about?'),
      'bug',
    );
    await userEvent.type(
      screen.getByLabelText('What happened?'),
      'The save button does nothing on the profile page.',
    );
    const png = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])],
      'shot.png',
      {
        type: 'image/png',
      },
    );
    await userEvent.upload(screen.getByLabelText('Screenshot (optional)'), png);
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await flush();

    expect(screen.getByRole('status').textContent).toContain('Thanks');
    expect(submitted).toHaveLength(1);
    const [caseNumber] = submitted;
    expect(caseNumber).toBeTruthy();
    const sentCount = browser.length;
    for (const [locale, prefix] of [
      ['es', 'Tu caso:'],
      ['en', 'Your case:'],
    ] as const) {
      store.snapshot = snapshot(locale, {
        'product_kit.report.confirmation': `${prefix} {caseNumber}`,
      });
      await tick();
      expect(screen.getByRole('status').textContent).toBe(
        `${prefix} ${caseNumber}`,
      );
      expect(submitted).toEqual([caseNumber]);
      expect(browser).toHaveLength(sentCount);
    }

    // Work received the screenshot, the diagnostics and the version, signed.
    const posted = work.upstream.filter((c) => c.method === 'POST');
    expect(posted.length).toBeGreaterThanOrEqual(2);
    expect(work.upstream.every((c) => c.signed)).toBe(true);

    // My requests shows it; support then replies and the reply appears.
    const listed = await api.list();
    expect(listed.submissions).toHaveLength(1);
    const first = listed.submissions[0];
    expect(first?.category).toBe('bug');
    work.memory.pushSupportReply(
      first?.submissionId as string,
      'We fixed the save button.',
    );

    render(MyRequests, { props: { api } });
    await flush();
    const row = screen.getByRole('button', {
      name: /The save button does nothing/,
    });
    expect(row.textContent).toContain('Support replied');
    await userEvent.click(row);
    await flush();
    expect(screen.getByText('We fixed the save button.')).toBeTruthy();

    // The person can reply too.
    await userEvent.type(screen.getByLabelText('Reply'), 'Thanks, confirmed.');
    await userEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    await flush();
    expect(screen.getByText('Thanks, confirmed.')).toBeTruthy();

    // Diagnostics and screenshot travelled in the browser's one submit request.
    const submit = browser.find(
      (c) => c.url.endsWith('/requests') && c.body.includes('screenshot'),
    );
    const sent = JSON.parse(submit?.body ?? '{}');
    expect(sent.screenshot).toMatchObject({ mimeType: 'image/png' });
    expect(sent.diagnostics.product).toEqual({ route: '/settings' });
    expect(sent.diagnostics.userAgent).toBeTruthy();
    expect(sent.clientInfo).toEqual({ version: '1.2.3', platform: 'web' });
  });

  it('never sends or shows the product secret or signing headers', async () => {
    const { api, browser } = createApp();
    const { container } = render(ReportProblem, { props: { api } });
    await userEvent.type(
      screen.getByLabelText('What happened?'),
      'Something is wrong with the page layout.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await flush();
    for (const call of browser) {
      expect(JSON.stringify([...call.headers.entries()])).not.toContain(SECRET);
      expect(call.headers.get(SUPPORT_SIGNATURE_HEADER)).toBeNull();
      expect(call.headers.get(SUPPORT_PRODUCT_HEADER)).toBeNull();
      expect(call.body).not.toContain(SECRET);
    }
    expect(container.innerHTML).not.toContain(SECRET);
  });

  it('shows an error and keeps the text when the kit is not configured', async () => {
    const handler = createSupportHandler({ env: {} });
    const responses: Array<{ status: number; body: unknown }> = [];
    const api = createSupportApi({
      tokenStore: createMemoryTokenStore(),
      fetch: async (input, init) => {
        const response = await handler(
          new Request(new URL(String(input), 'https://app.test'), init),
        );
        if (!response) throw new Error('Expected support route');
        responses.push({
          status: response.status,
          body: await response.clone().json(),
        });
        return response;
      },
    });
    render(ReportProblem, { props: { api } });
    const box = screen.getByLabelText('What happened?') as HTMLTextAreaElement;
    await userEvent.type(box, 'Please keep this text.');
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toBe(
      'Support is temporarily unavailable. Try again later.',
    );
    expect(box.value).toBe('Please keep this text.');
    expect(responses).toEqual([
      {
        status: 503,
        body: {
          error: 'Support is not configured',
          code: 'support_unavailable',
        },
      },
    ]);
    expect(
      screen.getByRole('button', { name: 'Send report' }),
    ).not.toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await flush();
    expect(responses).toHaveLength(2);
    expect(box.value).toBe('Please keep this text.');
  });

  it.each([
    { view: 'report', english: 'Support team maintenance.' },
    { view: 'requests', english: 'Sign in to continue.' },
  ] as const)('updates an edited $view alert without making another request', async ({
    view,
    english,
  }) => {
    const handler = createSupportHandler({ env: {} });
    const responses: Array<{ status: number; body: unknown }> = [];
    const api = createSupportApi({
      tokenStore: createMemoryTokenStore(),
      fetch: async (input, init) => {
        const response = await handler(
          new Request(new URL(String(input), 'https://app.test'), init),
        );
        if (!response) throw new Error('Expected support route');
        responses.push({
          status: response.status,
          body: await response.clone().json(),
        });
        return response;
      },
    });
    const key = 'product_kit.error.support_unavailable';
    const spanish = 'El equipo de soporte está haciendo mantenimiento.';
    const store = createI18nContext(snapshot('en', { [key]: english }));
    const heading = 'product_kit.my_requests.my_requests';
    render(LocalizedSupport, { props: { api, heading, store, view } });
    const text = 'Keep this host-authored draft.';
    if (view === 'report') {
      await userEvent.type(screen.getByLabelText('What happened?'), text);
      await userEvent.click(
        screen.getByRole('button', { name: 'Send report' }),
      );
    }
    await flush();
    expect(screen.getByRole('alert').textContent).toBe(english);
    for (const [locale, alert] of [
      ['es', spanish],
      ['en', english],
    ] as const) {
      store.snapshot = snapshot(locale, { [key]: alert });
      await tick();
      expect.soft(screen.getByRole('alert').textContent).toBe(alert);
      expect(screen.getByRole('heading', { name: heading })).toBeTruthy();
      if (view === 'report')
        expect(screen.getByRole('textbox')).toHaveValue(text);
      expect(responses).toEqual([
        {
          status: 503,
          body: {
            error: 'Support is not configured',
            code: 'support_unavailable',
          },
        },
      ]);
    }
  });

  it('keeps unknown support and transport errors on their existing generic paths', async () => {
    const opaque = {
      code: 'product_kit.error.support_unavailable',
      error: 'Sign in to continue.',
    };
    let requests = 0;
    const api = createSupportApi({
      fetch: async () => {
        requests++;
        if (requests === 1) return Response.json(opaque, { status: 502 });
        throw new Error(opaque.error);
      },
    });
    const store = createI18nContext(snapshot('es'));
    const { unmount } = render(LocalizedSupport, {
      props: { api, store, view: 'requests' },
    });
    await flush();
    expect(screen.getByRole('alert').textContent).toBe(
      'La solicitud de soporte ha fallado. Vuelve a intentarlo.',
    );
    unmount();
    render(LocalizedSupport, { props: { api, store, view: 'requests' } });
    await flush();
    expect(screen.getByRole('alert').textContent).toBe(
      'No se han podido cargar tus solicitudes.',
    );
    expect(requests).toBe(2);
  });

  it('retires only the unused confirmation fragments from the owning catalog', () => {
    const retired = [
      'product_kit.report_problem.thanks_your_report_is',
      'product_kit.report_problem.you_can_follow_it_under_my_requests',
    ];
    expect(
      messageCatalog.messages.filter(({ key }) => retired.includes(key)),
    ).toEqual([]);
    expect(
      messageCatalog.messages
        .filter(({ key }) => key === 'product_kit.report.confirmation')
        .map(({ locale, template }) => [
          locale,
          template.includes('{caseNumber}'),
        ]),
    ).toEqual([
      ['en', true],
      ['es', true],
    ]);
  });

  it('honours a custom base path', async () => {
    const work = createFakeWork();
    const handler = createSupportHandler({
      env,
      fetch: work.fetchFn,
      basePath: '/help/api',
    });
    const urls: string[] = [];
    const api = createSupportApi({
      basePath: '/help/api/',
      tokenStore: createMemoryTokenStore(),
      fetch: async (input, init) => {
        urls.push(String(input));
        return (await handler(
          new Request(new URL(String(input), 'https://app.test'), init),
        )) as Response;
      },
    });
    render(MyRequests, { props: { api } });
    await flush();
    expect(urls[0]).toBe('/help/api/requests');
    expect(
      screen.getByText('You have not sent any requests yet.'),
    ).toBeTruthy();
  });
});

describe('support Svelte client hygiene', () => {
  it('offers exactly the contract categories', () => {
    expect([...SUPPORT_CATEGORY_VALUES]).toEqual([...SUPPORT_CATEGORIES]);
  });

  it('does not reference the product secret or import the contract runtime', () => {
    const dir = __dirname;
    const files = readdirSync(dir).filter(
      (f) =>
        (f.endsWith('.ts') || f.endsWith('.svelte')) && !f.endsWith('.test.ts'),
    );
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      const text = readFileSync(join(dir, file), 'utf8');
      expect(text, file).not.toMatch(/WORK_SUPPORT|x-hv-support|createHmac/i);
      expect(text, file).not.toMatch(
        /import\s+(?!type)[^;]*from '@happyvertical\/smrt-support-contract'/,
      );
    }
  });
});
