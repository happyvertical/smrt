// @vitest-environment jsdom

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SUPPORT_API_BASE_PATH,
  SUPPORT_ATTACHMENT_MIME_TYPES,
  SUPPORT_CATEGORIES,
  SUPPORT_LIMITS,
  SUPPORT_PRODUCT_HEADER,
  SUPPORT_SIGNATURE_HEADER,
  SUPPORT_TIMESTAMP_HEADER,
  verifySupportSignature,
} from '@happyvertical/smrt-support-contract';
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { messageCatalog } from '../i18n/catalog.js';
import { MAX_SUPPORT_REQUEST_BODY_BYTES } from '../support/body.js';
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
import {
  RECORDING_LIMIT_MS,
  SUPPORT_AUDIO_TYPES,
  SUPPORT_VOICE_MAX_BYTES,
} from './voice-media.js';

const SECRET = 'fake-secret-value';
const PRODUCT = 'example-product';
const env = {
  WORK_SUPPORT_URL: 'https://work.example.test',
  WORK_SUPPORT_PRODUCT_KEY: PRODUCT,
  WORK_SUPPORT_SECRET: SECRET,
};

/** A fake Work that checks the kit's signature, backed by the in-memory harness. */
function createFakeWork(
  transcriptionFailure?: number,
  backgroundTranscripts?: ReadonlyMap<number, string>,
) {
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
    if (method === 'POST' && rel === '/transcribe') {
      if (transcriptionFailure)
        return ok({ error: 'transcription unavailable' }, transcriptionFailure);
      return ok(
        await memory.client.transcribe(body as Uint8Array, {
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
      const detail = await memory.client.getSubmission(
        decodeURIComponent(m[1] as string),
        { externalUserId: url.searchParams.get('externalUserId') ?? undefined },
      );
      if (!backgroundTranscripts) return ok(detail);
      // Simulate the Work background worker completing the linked audio jobs.
      return ok({
        ...detail,
        timeline: detail.timeline.map((entry) => ({
          ...entry,
          attachments: entry.attachments?.map((attachment) => {
            const transcript = backgroundTranscripts.get(attachment.bytes);
            return attachment.kind === 'audio' && transcript
              ? { ...attachment, transcript }
              : attachment;
          }),
        })),
      });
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
function createApp(
  transcriptionFailure?: number,
  loseAcknowledgement?: (request: Request) => boolean,
  rejectBeforeRelay?: (request: Request) => Response | undefined,
  backgroundTranscripts?: ReadonlyMap<number, string>,
) {
  const work = createFakeWork(transcriptionFailure, backgroundTranscripts);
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
    const response = rejectBeforeRelay?.(request) ?? (await handler(request));
    if (response?.ok && loseAcknowledgement?.(request)) {
      throw new Error('Lost acknowledgement after persistence');
    }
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

function audioFile(size = 7, type = 'audio/webm') {
  return new File([new Uint8Array(size)], 'voice.webm', { type });
}

const audioPicker = () => screen.getByLabelText('Choose audio file');

function renderSupport(
  api: ReturnType<typeof createSupportApi>,
  view: 'report' | 'panel' | 'requests',
) {
  return render(LocalizedSupport, {
    props: { view, store: createI18nContext(snapshot('en')), api },
  });
}

describe('support Svelte client against the real kit handlers', () => {
  it('keeps the browser voice formats and limits within the relay contract', () => {
    expect([...SUPPORT_AUDIO_TYPES].sort()).toEqual(
      SUPPORT_ATTACHMENT_MIME_TYPES.filter((type) =>
        type.startsWith('audio/'),
      ).sort(),
    );
    expect(RECORDING_LIMIT_MS).toBe(SUPPORT_LIMITS.transcribeMaxSeconds * 1000);
    expect(SUPPORT_VOICE_MAX_BYTES).toBeLessThanOrEqual(
      SUPPORT_LIMITS.transcribeMaxBytes,
    );
    const base64Bytes =
      4 *
      (Math.ceil(SUPPORT_LIMITS.attachmentMaxBytes / 3) +
        Math.ceil(SUPPORT_VOICE_MAX_BYTES / 3));
    expect(
      base64Bytes +
        6 * SUPPORT_LIMITS.descriptionMax +
        SUPPORT_LIMITS.diagnosticsMaxBytes,
    ).toBeLessThan(MAX_SUPPORT_REQUEST_BODY_BYTES);
  });

  it('sends a voice-only report and a voice reply through the signed relay', async () => {
    const { api, work, browser } = createApp();
    const store = createI18nContext(snapshot('en'));
    render(LocalizedSupport, { props: { api, store, view: 'panel' } });
    expect(
      screen.getAllByRole('option').map((option) => option.textContent),
    ).toEqual(['Bug', 'Suggestion']);
    expect(
      screen.queryByRole('button', { name: /record voice note/i }),
    ).toBeNull();
    await userEvent.upload(audioPicker(), audioFile());
    expect(browser).toHaveLength(0);
    const sendReport = screen.getByRole('button', { name: 'Send report' });
    expect(sendReport).toHaveAccessibleDescription(
      /transcrib.*text.*support case/i,
    );
    const description = screen.getByLabelText('What happened?');
    await userEvent.type(description, 'Use my own words.');
    expect(sendReport).toHaveAccessibleDescription(
      /transcrib.*text.*support case/i,
    );
    await userEvent.clear(description);
    expect(sendReport).toHaveAccessibleDescription(
      /transcrib.*text.*support case/i,
    );
    store.snapshot = snapshot('es');
    await tick();
    expect(sendReport).toHaveAccessibleDescription(
      /transcrib.*texto.*solicitud/i,
    );
    store.snapshot = snapshot('en');
    await tick();
    await userEvent.click(sendReport);
    await flush();
    expect(screen.getByRole('status').textContent).toContain('Thanks');
    await userEvent.click(screen.getByRole('button', { name: 'My requests' }));
    await flush();
    await userEvent.click(
      screen.getByRole('button', { name: /Transcribed voice note/ }),
    );
    await flush();
    expect(screen.getByText('Voice note attached')).toBeTruthy();
    await userEvent.upload(audioPicker(), audioFile(12));
    const sendReply = screen.getByRole('button', { name: 'Send reply' });
    expect(sendReply).toHaveAccessibleDescription(
      /transcrib.*text.*conversation/i,
    );
    const reply = screen.getByLabelText('Reply');
    await userEvent.type(reply, 'My own reply text.');
    expect(sendReply).toHaveAccessibleDescription(
      /transcrib.*text.*conversation/i,
    );
    await userEvent.clear(reply);
    store.snapshot = snapshot('es');
    await tick();
    expect(sendReply).toHaveAccessibleDescription(
      /transcrib.*texto.*conversación/i,
    );
    store.snapshot = snapshot('en');
    await tick();
    await userEvent.click(sendReply);
    await flush();
    const {
      submissions: [item],
    } = await api.list();
    expect(item).toBeDefined();
    if (!item) throw new Error('Expected a support case');
    const { timeline } = await api.get(item.submissionId);
    expect(timeline.map(({ body }) => body)).toEqual([
      'Transcribed voice note.',
      'Transcribed voice note.',
    ]);
    expect(timeline.map((entry) => entry.attachments?.[0]?.bytes)).toEqual([
      7, 12,
    ]);
    expect(screen.getAllByText('Voice note attached')).toHaveLength(2);
    expect(
      work.upstream.filter(({ path }) => path.endsWith('/transcribe')),
    ).toHaveLength(2);
    expect(work.upstream.every(({ signed }) => signed)).toBe(true);
    expect(
      browser.every(({ headers }) => !headers.has(SUPPORT_SIGNATURE_HEADER)),
    ).toBe(true);
  });

  it('shows background audio transcripts separately from typed reports and replies', async () => {
    const reportText = 'A typed support report.';
    const replyText = 'A typed support reply.';
    const reportTranscript = 'Audio from the report.';
    const replyTranscript = 'Audio from the reply.';
    const transcripts = new Map<number, string>();
    const { api, work } = createApp(
      undefined,
      undefined,
      undefined,
      transcripts,
    );
    renderSupport(api, 'panel');

    await userEvent.type(screen.getByLabelText('What happened?'), reportText);
    await userEvent.upload(audioPicker(), audioFile(7));
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await flush();
    transcripts.set(7, reportTranscript);

    await userEvent.click(screen.getByRole('button', { name: 'My requests' }));
    await flush();
    const caseButton = screen.getByRole('button', {
      name: /A typed support report/,
    });
    await userEvent.click(caseButton);
    await flush();
    expect(screen.getByText(reportTranscript)).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Reply'), replyText);
    await userEvent.upload(audioPicker(), audioFile(12));
    await userEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    await flush();
    expect(screen.getByText(replyText)).toBeTruthy();
    expect(screen.queryByText(replyTranscript)).toBeNull();
    transcripts.set(12, replyTranscript);

    const [item] = (await api.list()).submissions;
    if (!item) throw new Error('Expected a support case');
    const detail = await api.get(item.submissionId);
    expect(detail.timeline.map(({ body }) => body)).toEqual([
      reportText,
      replyText,
    ]);
    expect(
      detail.timeline.map(({ attachments }) => attachments?.[0]?.transcript),
    ).toEqual([reportTranscript, replyTranscript]);
    const currentCaseButton = screen.getByRole('button', {
      name: /A typed support report/,
    });
    await userEvent.click(currentCaseButton);
    await flush();
    await userEvent.click(currentCaseButton);
    await flush();
    expect(screen.getByText(replyTranscript)).toBeTruthy();
    expect(work.upstream.every(({ signed }) => signed)).toBe(true);
    expect(work.upstream.some(({ path }) => path.endsWith('/transcribe'))).toBe(
      false,
    );
  });

  it('inserts a draft transcript only after an explicit request and removes the clip on demand', async () => {
    const { api, work, browser } = createApp();
    class PreviewURL extends URL {
      static createObjectURL = vi.fn(() => 'blob:voice-preview');
      static revokeObjectURL = vi.fn();
    }
    vi.stubGlobal('URL', PreviewURL);
    try {
      renderSupport(api, 'report');
      await userEvent.upload(audioPicker(), audioFile());
      expect(browser).toHaveLength(0);
      expect(
        screen.getByLabelText('Voice note preview').getAttribute('src'),
      ).toBe('blob:voice-preview');
      await userEvent.click(
        screen.getByRole('button', { name: 'Add transcript to draft' }),
      );
      await flush();
      expect(
        screen.getByLabelText<HTMLTextAreaElement>('What happened?').value,
      ).toBe('Transcribed voice note.');
      expect(
        work.upstream.filter(
          ({ path, signed }) => path.endsWith('/transcribe') && signed,
        ),
      ).toHaveLength(1);
      await userEvent.click(
        screen.getByRole('button', { name: 'Remove voice note' }),
      );
      expect(screen.queryByLabelText('Voice note preview')).toBeNull();
      expect(PreviewURL.revokeObjectURL).toHaveBeenCalledWith(
        'blob:voice-preview',
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'Send report' }),
      );
      await flush();
      const submit = browser.find(({ url }) => url.endsWith('/requests'));
      expect(JSON.parse(submit?.body ?? '{}')).not.toHaveProperty('voiceNote');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    404, 503,
  ])('preserves upload and typed report after a %i transcription response', async (status) => {
    const { api, work } = createApp(status);
    renderSupport(api, 'report');
    await userEvent.upload(
      audioPicker(),
      audioFile(SUPPORT_VOICE_MAX_BYTES + 1),
    );
    expect(screen.getByRole('alert').textContent).toContain('2 MiB');
    await userEvent.upload(audioPicker(), audioFile());
    await userEvent.click(
      screen.getByRole('button', { name: 'Add transcript to draft' }),
    );
    await flush();
    expect(screen.getByRole('alert').textContent).toContain(
      'You can still send it.',
    );
    expect(
      screen.getByRole('button', { name: 'Remove voice note' }),
    ).toBeTruthy();
    await userEvent.type(
      screen.getByLabelText('What happened?'),
      'There is a sound and a blank screen.',
    );
    await userEvent.upload(
      screen.getByLabelText('Screenshot (optional)'),
      new File(
        [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])],
        'shot.png',
        { type: 'image/png' },
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await flush();
    expect(screen.getByRole('status').textContent).toContain('Thanks');
    const {
      submissions: [item],
    } = await api.list();
    if (!item) throw new Error('Expected a support case');
    const { timeline } = await api.get(item.submissionId);
    expect(timeline[0]?.body).toBe('There is a sound and a blank screen.');
    expect(timeline[0]?.attachments?.map(({ kind }) => kind)).toEqual([
      'image',
      'audio',
    ]);
    expect(
      work.upstream.filter(({ path }) => path.endsWith('/transcribe')),
    ).toHaveLength(1);
  });

  it.each([
    'report',
    'requests',
  ] as const)('preserves audio and blocks a %s send when switching to a legacy client', async (view) => {
    const { api } = createApp();
    const legacy = {
      status: api.status,
      list: api.list,
      get: api.get,
      reply: vi.fn(api.reply),
      submit: vi.fn(api.submit),
    };
    const isReport = view === 'report';
    if (!isReport) {
      await api.submit({ category: 'bug', description: 'Case for a reply.' });
    }
    const rendered = renderSupport(api, view);
    if (!isReport) {
      await flush();
      await userEvent.click(
        screen.getByRole('button', { name: /Case for a reply/ }),
      );
      await flush();
    }
    await userEvent.upload(audioPicker(), audioFile());
    await userEvent.type(
      screen.getByLabelText(isReport ? 'What happened?' : 'Reply'),
      'A text draft.',
    );
    await rendered.rerender({ api: legacy });
    await flush();
    expect(screen.queryByLabelText('Choose audio file')).toBeNull();
    const send = () =>
      screen.getByRole('button', {
        name: isReport ? 'Send report' : 'Send reply',
      });
    expect(send()).toBeDisabled();
    expect(send()).toHaveAccessibleDescription(
      /remove the voice note to send/i,
    );
    const form = send().closest('form');
    if (!form) throw new Error('Expected a support form');
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    expect(legacy.submit).not.toHaveBeenCalled();
    expect(legacy.reply).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove voice note' }),
    );
    expect(send()).toBeEnabled();
    await userEvent.click(send());
    await flush();
    if (isReport) {
      expect(legacy.submit).toHaveBeenCalledTimes(1);
      expect(legacy.submit.mock.calls[0]?.[0]).not.toHaveProperty('voiceNote');
    } else {
      expect(legacy.reply).toHaveBeenCalledTimes(1);
      expect(legacy.reply.mock.calls[0]?.[1]).toBe('A text draft.');
    }
  });

  it('replays the whole report after a lost acknowledgement and gives changed or later reports fresh IDs', async () => {
    let loseReport = true;
    let rejectReplay = false;
    let diagnosticsCaptures = 0;
    const { api, browser } = createApp(
      undefined,
      (request) => {
        if (
          !loseReport ||
          request.method !== 'POST' ||
          !request.url.endsWith('/requests')
        )
          return false;
        loseReport = false;
        return true;
      },
      (request) => {
        if (
          rejectReplay &&
          request.method === 'POST' &&
          request.url.endsWith('/requests')
        ) {
          rejectReplay = false;
          return Response.json({ error: 'Body is too large' }, { status: 413 });
        }
      },
    );
    const retryScope = {};
    const rendered = render(LocalizedSupport, {
      props: {
        api: { ...api, retryScope },
        view: 'report',
        store: createI18nContext(snapshot('en')),
        diagnosticsExtra: () => ({ hostCapture: ++diagnosticsCaptures }),
      },
    });
    const description = 'There is a persistent bug.';
    const fill = async (text: string) => {
      const field = screen.getByLabelText('What happened?');
      await userEvent.clear(field);
      await userEvent.type(field, text);
    };
    const send = async () => {
      await userEvent.click(
        screen.getByRole('button', { name: 'Send report' }),
      );
      await flush();
    };
    const posts = () =>
      browser.filter(({ url, body }) => url.endsWith('/requests') && body);
    await fill(description);
    await send();
    expect(screen.getByRole('alert')).toBeTruthy();
    const initialDiagnostics = JSON.parse(
      posts().at(-1)?.body ?? '{}',
    ).diagnostics;
    const preview = () =>
      JSON.parse(
        rendered.container.querySelector('[data-smrt-part="diagnostics"]')
          ?.textContent ?? '{}',
      );
    expect(preview()).toEqual(initialDiagnostics);
    await rendered.rerender({
      api: { ...api, retryScope },
      diagnosticsExtra: () => ({ hostCapture: 'refreshed' }),
    });
    expect(preview()).toEqual(initialDiagnostics);
    rejectReplay = true;
    await send();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(preview()).toEqual(initialDiagnostics);
    await send();
    const [, first, rejected, replay] = posts(); // The first request mints the guest session after a 401.
    expect(first?.body).toBeTruthy();
    expect(rejected?.body).toBe(first?.body);
    expect(replay?.body).toBe(first?.body);
    expect(JSON.parse(first?.body ?? '{}').diagnostics.capturedAt).toBeTruthy();
    expect((await api.list()).submissions).toHaveLength(1);

    await userEvent.click(
      screen.getByRole('button', { name: 'Report another problem' }),
    );
    await fill(description);
    loseReport = true;
    await send();
    expect(screen.getByRole('alert')).toBeTruthy();
    const repeated = JSON.parse(posts().at(-1)?.body ?? '{}');
    expect(repeated.submissionId).not.toBe(
      JSON.parse(first?.body ?? '{}').submissionId,
    );
    await fill('An edited report is a different intent.');
    await send();
    const changed = JSON.parse(posts().at(-1)?.body ?? '{}');
    expect(changed.submissionId).not.toBe(repeated.submissionId);
    expect(changed.description).toBe('An edited report is a different intent.');
    expect((await api.list()).submissions).toHaveLength(3);

    await userEvent.click(
      screen.getByRole('button', { name: 'Report another problem' }),
    );
    await fill(description);
    const attach = (lastByte: number) =>
      userEvent.upload(
        screen.getByLabelText('Screenshot (optional)'),
        new File(
          [new Uint8Array([0x89, 0x50, 0x4e, 0x47, lastByte])],
          'image.png',
          { type: 'image/png' },
        ),
      );
    await attach(1);
    loseReport = true;
    await send();
    expect(screen.getByRole('alert')).toBeTruthy();
    const beforeMediaChange = JSON.parse(posts().at(-1)?.body ?? '{}');
    await attach(2);
    await send();
    const afterMediaChange = JSON.parse(posts().at(-1)?.body ?? '{}');
    expect(afterMediaChange.submissionId).not.toBe(
      beforeMediaChange.submissionId,
    );
    expect(afterMediaChange.description).toBe(beforeMediaChange.description);
    expect(afterMediaChange.screenshot.base64).not.toBe(
      beforeMediaChange.screenshot.base64,
    );
  });

  it('replays a lost reply once and sends the same words again after success as a new reply', async () => {
    let loseReply = true;
    const { api, browser } = createApp(undefined, (request) => {
      if (
        !loseReply ||
        request.method !== 'POST' ||
        !request.url.endsWith('/messages')
      )
        return false;
      loseReply = false;
      return true;
    });
    const item = await api.submit({
      category: 'bug',
      description: 'Case for reply replay.',
    });
    const retryScope = {};
    const rendered = renderSupport({ ...api, retryScope }, 'requests');
    await flush();
    await userEvent.click(
      screen.getByRole('button', { name: /Case for reply replay/ }),
    );
    await flush();
    const replyText = 'The issue remains.';
    const send = () => screen.getByRole('button', { name: 'Send reply' });
    const posts = () =>
      browser.filter(({ url, body }) => url.endsWith('/messages') && body);
    await userEvent.type(screen.getByLabelText('Reply'), replyText);
    const form = send().closest('form');
    if (!form) throw new Error('Expected reply form');
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    await flush();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(posts()).toHaveLength(1);
    await rendered.rerender({ api: { ...api, retryScope } });
    await flush();
    await userEvent.click(send());
    await flush();
    expect(posts()).toHaveLength(2);
    expect(posts()[1]?.body).toBe(posts()[0]?.body);
    expect((await api.get(item.submissionId)).timeline).toHaveLength(2);
    await userEvent.type(screen.getByLabelText('Reply'), replyText);
    await userEvent.click(send());
    await flush();
    expect(posts()).toHaveLength(3);
    expect(JSON.parse(posts()[2]?.body ?? '{}').messageId).not.toBe(
      JSON.parse(posts()[0]?.body ?? '{}').messageId,
    );
    expect((await api.get(item.submissionId)).timeline).toHaveLength(3);
  });

  it.each([
    'report',
    'requests',
  ] as const)('uses a fresh intent after the requester retry scope changes in %s', async (view) => {
    const isReport = view === 'report';
    const route = isReport ? '/requests' : '/messages';
    let drop = false;
    const { api, browser } = createApp(undefined, (request) => {
      if (!drop || request.method !== 'POST' || !request.url.endsWith(route))
        return false;
      drop = false;
      return true;
    });
    if (!isReport)
      await api.submit({
        category: 'bug',
        description: 'Case for changed requester.',
      });
    const rendered = renderSupport({ ...api, retryScope: {} }, view);
    if (!isReport) {
      await flush();
      await userEvent.click(
        screen.getByRole('button', { name: /Case for changed requester/ }),
      );
      await flush();
    }
    await userEvent.type(
      screen.getByLabelText(isReport ? 'What happened?' : 'Reply'),
      'Draft for a distinct requester.',
    );
    const send = async () => {
      await userEvent.click(
        screen.getByRole('button', {
          name: isReport ? 'Send report' : 'Send reply',
        }),
      );
      await flush();
    };
    const lastPost = () =>
      JSON.parse(
        browser.filter(({ url, body }) => url.endsWith(route) && body).at(-1)
          ?.body ?? '{}',
      );
    const key = isReport ? 'submissionId' : 'messageId';
    drop = true;
    await send();
    expect(screen.getByRole('alert')).toBeTruthy();
    const first = lastPost()[key];
    expect(first).toBeTruthy();
    await rendered.rerender({ api: { ...api, retryScope: {} } });
    await flush();
    await send();
    expect(lastPost()[key]).toBeTruthy();
    expect(lastPost()[key]).not.toBe(first);
  });

  it.each([
    400, 413,
  ])('recaptures corrected report diagnostics after a definite %i rejection', async (status) => {
    let invalid = true;
    const { api, browser, work } = createApp(
      undefined,
      undefined,
      (request) => {
        if (
          status === 413 &&
          invalid &&
          request.method === 'POST' &&
          request.url.endsWith('/requests')
        ) {
          return Response.json({ code: 'invalid_request' }, { status: 413 });
        }
      },
    );
    const rendered = render(LocalizedSupport, {
      props: {
        api,
        view: 'report',
        store: createI18nContext(snapshot('en')),
        diagnosticsExtra: () => ({
          route: '/too-big',
          note: 'x'.repeat(SUPPORT_LIMITS.diagnosticsMaxBytes),
        }),
      },
    });
    await userEvent.type(
      screen.getByLabelText('What happened?'),
      'A report with corrected diagnostics.',
    );
    const lastPost = () =>
      JSON.parse(
        browser
          .filter(({ url, body }) => url.endsWith('/requests') && body)
          .at(-1)?.body ?? '{}',
      );
    const preview = () =>
      JSON.parse(
        rendered.container.querySelector('[data-smrt-part="diagnostics"]')
          ?.textContent ?? '{}',
      );
    const send = async () => {
      await userEvent.click(
        screen.getByRole('button', { name: 'Send report' }),
      );
      await flush();
    };
    await send();
    expect(screen.getByRole('alert')).toBeTruthy();
    const failed = lastPost();
    expect(failed.diagnostics.product.route).toBe('/too-big');
    expect(
      work.upstream.filter(({ method }) => method === 'POST'),
    ).toHaveLength(0);
    invalid = false;
    await rendered.rerender({
      diagnosticsExtra: () => ({ route: '/corrected' }),
    });
    expect(preview().product).toEqual({ route: '/corrected' });
    await send();
    const corrected = lastPost();
    expect(corrected.submissionId).not.toBe(failed.submissionId);
    expect(corrected.diagnostics.product).toEqual({ route: '/corrected' });
    expect(screen.getByRole('status').textContent).toContain('Thanks');
  });

  it('stops the recorder at 60 seconds and releases the mic when leaving the report', async () => {
    const { api } = createApp();
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn(async () => ({
      getTracks: () => [{ stop: stopTrack }],
    }));
    const mediaDevices = Object.getOwnPropertyDescriptor(
      navigator,
      'mediaDevices',
    );
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    class TestRecorder {
      static isTypeSupported = () => true;
      mimeType = 'audio/webm';
      state = 'inactive';
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: audioFile() });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', TestRecorder);
    vi.useFakeTimers();
    try {
      const rendered = renderSupport(api, 'panel');
      const record = () => screen.getByRole('button', { name: /^record/i });
      record().click();
      await vi.advanceTimersByTimeAsync(0);
      await tick();
      expect(screen.getByRole('button', { name: /^stop/i })).toBeTruthy();
      await vi.advanceTimersByTimeAsync(59_999);
      expect(stopTrack).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(stopTrack).toHaveBeenCalledTimes(1);
      screen.getByRole('button', { name: 'Remove voice note' }).click();
      await tick();
      record().click();
      await vi.advanceTimersByTimeAsync(0);
      await tick();
      screen.getByRole('button', { name: 'My requests' }).click();
      await tick();
      expect(stopTrack).toHaveBeenCalledTimes(2);
      screen.getByRole('button', { name: 'Report a problem' }).click();
      await tick();
      expect(
        screen.queryByRole('button', { name: 'Remove voice note' }),
      ).toBeNull();
      record().click();
      await vi.advanceTimersByTimeAsync(0);
      await tick();
      rendered.unmount();
      expect(stopTrack).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
      hidden.mockRestore();
      vi.unstubAllGlobals();
      if (mediaDevices)
        Object.defineProperty(navigator, 'mediaDevices', mediaDevices);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
    }
  });

  it.each([
    'report',
    'requests',
  ] as const)('releases live and late microphone tracks when a mounted panel closes in %s', async (view) => {
    const { api } = createApp();
    if (view === 'requests') {
      await api.submit({
        category: 'bug',
        description: 'The reply recording test case.',
      });
    }
    const stopTrack = vi.fn();
    const stopLateTrack = vi.fn();
    const late = Promise.withResolvers<{
      getTracks: () => { stop: () => void }[];
    }>();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce({ getTracks: () => [{ stop: stopTrack }] })
      .mockReturnValueOnce(late.promise);
    const startRecorder = vi.fn();
    class Recorder {
      static isTypeSupported = () => true;
      state = 'inactive';
      start() {
        this.state = 'recording';
        startRecorder();
      }
      stop() {
        this.state = 'inactive';
      }
    }
    const devices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.stubGlobal('MediaRecorder', Recorder);
    try {
      const rendered = renderSupport(api, 'panel');
      if (view === 'requests') {
        await userEvent.click(
          screen.getByRole('button', { name: 'My requests' }),
        );
        await flush();
        await userEvent.click(
          screen.getByRole('button', { name: /reply recording test case/i }),
        );
        await flush();
      }
      const record = () => screen.getByRole('button', { name: /^record/i });
      await userEvent.click(record());
      expect(startRecorder).toHaveBeenCalledTimes(1);
      await rendered.rerender({ open: false });
      expect(stopTrack).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: /^record/i })).toBeNull();
      await rendered.rerender({ open: true });
      await userEvent.click(record());
      expect(
        screen.getByRole('button', { name: 'Cancel microphone request' }),
      ).toBeTruthy();
      await rendered.rerender({ open: false });
      await rendered.rerender({ open: true });
      late.resolve({ getTracks: () => [{ stop: stopLateTrack }] });
      await flush();
      expect(stopLateTrack).toHaveBeenCalledTimes(1);
      expect(startRecorder).toHaveBeenCalledTimes(1);
      expect(record()).toBeTruthy();
      expect(
        screen.queryByRole('button', { name: 'Remove voice note' }),
      ).toBeNull();
    } finally {
      hidden.mockRestore();
      vi.unstubAllGlobals();
      if (devices) Object.defineProperty(navigator, 'mediaDevices', devices);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
    }
  });

  it('switches the support panel from a draft report to its signed request history', async () => {
    const { work, api, browser } = createApp();
    render(LocalizedSupport, {
      props: { view: 'panel', store: createI18nContext(snapshot('en')), api },
    });
    const report = screen.getByRole('button', { name: 'Report a problem' });
    const history = screen.getByRole('button', { name: 'My requests' });
    expect(report.getAttribute('aria-pressed')).toBe('true');
    expect(browser).toHaveLength(0);

    const subject = 'The account screen is frozen.';
    await userEvent.type(screen.getByLabelText('What happened?'), subject);
    await userEvent.click(history);
    await flush();
    expect(
      screen.queryByRole('textbox', { name: 'What happened?' }),
    ).toBeNull();
    expect(
      screen.getByText('You have not sent any requests yet.'),
    ).toBeTruthy();
    await userEvent.click(report);
    expect(
      screen.getByLabelText<HTMLTextAreaElement>('What happened?').value,
    ).toBe(subject);
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await flush();

    const {
      submissions: [request],
    } = await api.list();
    expect(request?.subject).toBe(subject);
    if (!request) throw new Error('Expected one persisted support request');
    work.memory.pushSupportReply(
      request.submissionId,
      'Please retry the account screen.',
    );
    await userEvent.click(history);
    await flush();
    expect(history.getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(
      screen.getByRole('button', { name: /account screen is frozen/ }),
    );
    await flush();
    expect(screen.getByText('Please retry the account screen.')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Reply'), 'It opens now.');
    await userEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    await flush();
    expect(screen.getByText('It opens now.')).toBeTruthy();
    expect(work.upstream.every(({ signed }) => signed)).toBe(true);
    for (const entry of browser) {
      expect(entry.headers.has(SUPPORT_SIGNATURE_HEADER)).toBe(false);
      expect(entry.headers.has(SUPPORT_PRODUCT_HEADER)).toBe(false);
    }
  });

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
