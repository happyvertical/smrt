// @vitest-environment jsdom
/** A page's form actions as WebMCP tools a person confirms (#6587). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PageActionError,
  type PageActionHost,
  type PageActionResult,
  type PageActionTool,
  pageActionToolSchema,
  planPageAction,
  runPageAction,
} from '../page-action-tool.js';

let sections = [{ id: 's1', title: 'Launch plan', version: 3 }];
let data: Record<string, unknown>;
const fetchMock = vi.fn<typeof fetch>();

const remove = (over: Partial<PageActionTool> = {}): PageActionTool => ({
  name: 'remove_section',
  description: 'Remove a section.',
  action: '?/remove',
  args: {
    section: {
      label: 'Section',
      choices: sections.map(({ id, title }) => ({ value: id, label: title })),
    },
    reason: { label: 'Reason', optional: true, maxLength: 20 },
  },
  confirm: { action: 'Remove section', label: 'Remove', destructive: true },
  plan: ({ section }) => {
    const row = sections.find(({ id }) => id === section);
    if (!row) throw new PageActionError('not_found', 'No such section.');
    return {
      target: row.title,
      fields: { sectionId: row.id, version: row.version },
    };
  },
  ...over,
});

const HERE = '/projects/p1?tab=plan';
const DONE = JSON.stringify({ type: 'success', status: 200, location: HERE });

/** The server's answer, from this page's own action unless it says otherwise. */
function answer(
  result: { type: string; status: number } & Record<string, unknown>,
  status = 200,
) {
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify({ location: HERE, ...result }), { status }),
  );
}

function hostFor(tool: PageActionTool | (() => PageActionTool | undefined)) {
  const host = {
    tool: typeof tool === 'function' ? tool : () => tool,
    kit: {
      deserialize: vi.fn((text: string) => JSON.parse(text)),
      applyAction: vi.fn(async () => {}),
      invalidateAll: vi.fn(async () => {
        data = { ...data };
      }),
      goto: vi.fn(async (url: string) => history.replaceState(null, '', url)),
      pageData: () => data,
    },
    ask: vi.fn(async (_request: unknown) => true),
    reload: vi.fn(async () => {}),
  };
  return host satisfies PageActionHost;
}

const sent = () => fetchMock.mock.calls[0] as [string, RequestInit];
const sentHeaders = () => new Headers(sent()[1].headers);
const fields = () => [...(sent()[1].body as FormData).entries()];

beforeEach(() => {
  sections = [{ id: 's1', title: 'Launch plan', version: 3 }];
  data = { loaded: true };
  history.replaceState(null, '', '/projects/p1?tab=plan');
  fetchMock.mockReset();
  answer({ type: 'success', status: 200, data: { shareLink: 'secret' } });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('the schema', () => {
  it('names choices by value and never by their record text', () => {
    const schema = pageActionToolSchema(remove());
    expect(schema).toEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        section: { type: 'string', description: 'Section', enum: ['s1'] },
        reason: { type: 'string', description: 'Reason', maxLength: 20 },
      },
      required: ['section'],
    });
    expect(JSON.stringify(schema)).not.toContain('Launch plan');
  });
});

describe('the arguments', () => {
  it.each([
    ['an unknown argument', { section: 's1', force: true }, /Unknown argument/],
    ['an inherited name', { section: 's1', toString: 'x' }, /Unknown argument/],
    ['a missing argument', {}, /section is required/],
    ['a value that is no choice', { section: 's9' }, /not one of the choices/],
    ['the wrong type', { section: 7 }, /must be a valid string/],
    ['a value too long', { section: 's1', reason: 'x'.repeat(21) }, /longer/],
    ['no object', 'remove it', /must be an object/],
    ['a list', ['s1'], /must be an object/],
  ])('refuses %s before asking anyone', async (_what, input, message) => {
    const host = hostFor(remove());
    const call = runPageAction(host, input);
    await expect(call).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(call).rejects.toThrow(message);
    await expect(call).rejects.not.toThrow(/Launch plan/);
    expect(host.ask).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks numbers, whole numbers and booleans', () => {
    const tool = remove({
      args: {
        count: { label: 'Count', type: 'integer' },
        price: { label: 'Price', type: 'number' },
        notify: { label: 'Notify', type: 'boolean' },
      },
      plan: (args) => ({ target: 'x', fields: args }),
    });
    const good = { count: 2, price: 1.5, notify: false };
    expect(planPageAction(tool, good)).toMatchObject({
      details: [
        { label: 'Count', value: '2' },
        { label: 'Price', value: '1.5' },
        { label: 'Notify', value: 'No' },
      ],
      fields: [
        ['count', '2'],
        ['price', '1.5'],
        ['notify', 'false'],
      ],
    });
    for (const bad of [
      { count: 1.5 },
      { price: Number.NaN },
      { price: Number.POSITIVE_INFINITY },
      { notify: 'yes' },
    ]) {
      expect(() => planPageAction(tool, { ...good, ...bad })).toThrow(/valid/);
    }
  });
});

describe('what the person sees', () => {
  it('shows the target, page facts and every argument', async () => {
    const tool = remove();
    const host = hostFor({
      ...tool,
      plan: (args) => ({
        ...tool.plan(args),
        details: [{ label: 'Open items', value: '3' }],
      }),
    });
    await runPageAction(host, { section: 's1', reason: 'Launch plan' });
    expect(host.ask).toHaveBeenCalledWith({
      action: 'Remove section',
      target: 'Launch plan',
      // The choice repeats the target and is left out. The agent's own text
      // is listed even though it says the same.
      details: [
        { label: 'Open items', value: '3' },
        { label: 'Reason', value: 'Launch plan' },
      ],
      confirmLabel: 'Remove',
      destructive: true,
      signal: undefined,
    });
  });

  it('tells apart two choices that share a name', () => {
    const tool = remove({
      args: {
        to: {
          label: 'Send to',
          choices: [
            { value: 'u1', label: 'Alex' },
            { value: 'u2', label: 'Alex' },
          ],
        },
      },
      plan: () => ({ target: 'Report' }),
    });
    expect(planPageAction(tool, { to: 'u2' }).details).toEqual([
      { label: 'Send to', value: 'Alex (u2)' },
    ]);
  });
});

describe('a confirmed call', () => {
  it("posts what the person saw to the page's own action", async () => {
    const host = hostFor(remove());
    await expect(runPageAction(host, { section: 's1' })).resolves.toEqual({
      status: 'done',
    });
    const [url, init] = sent();
    expect(url).toBe('http://localhost:3000/projects/p1?/remove');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
    });
    expect(sentHeaders().get('x-sveltekit-action')).toBe('true');
    expect(fields()).toEqual([
      ['sectionId', 's1'],
      ['version', '3'],
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes the page and shows the result before it returns', async () => {
    const order: string[] = [];
    const host = hostFor(remove());
    host.ask.mockImplementation(async () => {
      order.push('ask');
      return true;
    });
    host.kit.invalidateAll.mockImplementation(async () => {
      order.push('refresh');
      data = { ...data };
    });
    host.reload.mockImplementation(async () => {
      order.push('reload');
    });
    host.kit.applyAction.mockImplementation(async () => {
      order.push('show');
    });
    fetchMock.mockImplementation(async () => {
      order.push('post');
      return new Response(DONE);
    });
    await runPageAction(host, { section: 's1' });
    expect(order).toEqual([
      'ask',
      'refresh',
      'reload',
      'post',
      'refresh',
      'show',
      'reload',
    ]);
  });

  it('gives each call its own one-time key', async () => {
    const plan = () => ({
      target: 'x',
      fields: { idempotencyKey: 'from-page', requestId: 'from-page' },
    });
    for (const idempotent of [true, true, 'requestId']) {
      await runPageAction(hostFor(remove({ idempotent, plan })), {
        section: 's1',
      });
    }
    const bodies = fetchMock.mock.calls.map(([, init]) =>
      Object.fromEntries((init as { body: FormData }).body.entries()),
    );
    const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/);
    expect(bodies[0]).toEqual({ idempotencyKey: uuid, requestId: 'from-page' });
    expect(bodies[1].idempotencyKey).not.toBe(bodies[0].idempotencyKey);
    expect(bodies[2]).toEqual({ idempotencyKey: 'from-page', requestId: uuid });
  });

  it.each(['POST', 'PATCH'] as const)('sends a JSON %s', async (method) => {
    const host = hostFor(
      remove({
        action: '/api/sections',
        method,
        plan: () => ({ target: 'x', json: { version: 3 } }),
      }),
    );
    fetchMock.mockImplementation(
      async () => new Response('{"token":"secret"}', { status: 200 }),
    );
    await expect(runPageAction(host, { section: 's1' })).resolves.toEqual({
      status: 'done',
    });
    const [url, init] = sent();
    expect(url).toBe('http://localhost:3000/api/sections');
    expect(init.method).toBe(method);
    expect(init.body).toBe('{"version":3}');
    expect(sentHeaders().get('content-type')).toBe('application/json');
    expect(sentHeaders().get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(sentHeaders().has('x-sveltekit-action')).toBe(false);
    expect(host.kit.deserialize).not.toHaveBeenCalled();
    expect(host.kit.applyAction).not.toHaveBeenCalled();
  });

  it('still reports success when only the refresh after it failed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const host = hostFor(remove());
    host.kit.applyAction.mockRejectedValue(new Error('offline'));
    await expect(runPageAction(host, { section: 's1' })).resolves.toEqual({
      status: 'done',
    });
    warn.mockRestore();
  });

  it('is not stopped by an abort after the yes was acted on', async () => {
    const controller = new AbortController();
    const host = hostFor(remove());
    fetchMock.mockImplementation(async () => {
      controller.abort();
      return new Response(DONE);
    });
    await runPageAction(host, { section: 's1' }, controller.signal);
    expect(sent()[1].signal).toBeUndefined();
  });
});

describe('a call that must not happen', () => {
  const refused = async (
    host: PageActionHost,
    code: string,
    signal?: AbortSignal,
  ) => {
    await expect(
      runPageAction(host, { section: 's1' }, signal),
    ).rejects.toMatchObject({ code });
    expect(fetchMock).not.toHaveBeenCalled();
  };

  it('stops when the person refuses, or the host answers anything but true', async () => {
    for (const reply of [false, undefined, 1, 'yes']) {
      const host = hostFor(remove());
      host.ask.mockResolvedValue(reply as boolean);
      await refused(host, 'cancelled_by_person');
    }
  });

  it('stops when the call was aborted while the page refreshed', async () => {
    const controller = new AbortController();
    const host = hostFor(remove());
    host.reload.mockImplementation(async () => controller.abort());
    await refused(host, 'cancelled', controller.signal);
  });

  it.each([
    [
      'a field',
      () => ({
        plan: () => ({
          target: 'Launch plan',
          fields: { sectionId: 's1', version: 4 },
        }),
      }),
    ],
    [
      'the target',
      () => ({
        plan: () => ({
          target: 'Budget',
          fields: { sectionId: 's1', version: 3 },
        }),
      }),
    ],
    [
      'a page fact',
      () => ({
        plan: () => ({
          target: 'Launch plan',
          fields: { sectionId: 's1', version: 3 },
          details: [{ label: 'Items', value: '9' }],
        }),
      }),
    ],
    ['the action', () => ({ action: '?/removeAll' })],
    [
      'the confirm',
      () => ({ confirm: { action: 'Hide section', label: 'Hide' } }),
    ],
    ['the name', () => ({ name: 'remove_everything' })],
    ['the method', () => ({ method: 'POST' as const })],
    ['an argument', () => ({ args: {} })],
  ])('stops when %s changed under the open confirm', async (_what, next) => {
    let tool = remove();
    const host = hostFor(() => tool);
    host.ask.mockImplementation(async () => {
      tool = remove(next());
      return true;
    });
    await refused(host, 'conflict');
  });

  it('stops when the record changed and only the refresh shows it', async () => {
    const host = hostFor(() => remove());
    host.reload.mockImplementation(async () => {
      sections = [{ ...sections[0], version: 4 }];
    });
    await refused(host, 'conflict');
  });

  it('stops when the page no longer offers the tool', async () => {
    let tool: PageActionTool | undefined = remove();
    const host = hostFor(() => tool);
    host.ask.mockImplementation(async () => {
      tool = undefined;
      return true;
    });
    await refused(host, 'conflict');
    await refused(host, 'not_found');
  });

  it.each([
    '/projects/p2?tab=plan',
    '/projects/p1?tab=other',
  ])('stops when the person moved to %s', async (url) => {
    const host = hostFor(remove());
    host.ask.mockImplementation(async () => {
      history.replaceState(null, '', url);
      return true;
    });
    await refused(host, 'conflict');
  });

  it('stops when the page data did not refresh', async () => {
    const host = hostFor(remove());
    host.kit.invalidateAll.mockResolvedValue(undefined);
    await refused(host, 'conflict');
    host.kit.invalidateAll.mockRejectedValue(new Error('SELECT secret'));
    await expect(runPageAction(host, { section: 's1' })).rejects.not.toThrow(
      /SELECT/,
    );
  });

  it("keeps a failed reload's own words from the agent", async () => {
    const host = hostFor(remove());
    host.reload.mockRejectedValue(
      Object.assign(new Error('GET /internal/7 failed'), {
        code: 'EFETCH',
        status: 500,
      }),
    );
    await refused(host, 'conflict');
    await expect(runPageAction(host, { section: 's1' })).rejects.not.toThrow(
      /internal/,
    );
  });

  it('ignores edits to the arguments after the person was asked', async () => {
    sections.push({ id: 's2', title: 'Budget', version: 1 });
    const input = { section: 's1' };
    const host = hostFor(remove());
    host.ask.mockImplementation(async () => {
      input.section = 's2';
      return true;
    });
    await runPageAction(host, input);
    expect(fields()[0]).toEqual(['sectionId', 's1']);
  });

  it.each([
    'https://evil.example/take',
    '//evil.example/take',
    '/\\evil.example/take',
    '\\\\evil.example/take',
    'http://localhost:3001/take',
    'http://person:pw@localhost:3000/take',
    'javascript:alert(1)',
    'http://[bad',
  ])('never posts to %s, nor asks', async (action) => {
    for (const method of [undefined, 'POST'] as const) {
      const host = hostFor(remove({ action, method }));
      await refused(host, 'operation_failed');
      expect(host.ask).not.toHaveBeenCalled();
    }
  });

  it('hides an unexpected error from the plan, and keeps an authored one', async () => {
    const broken = remove({
      plan: () => {
        throw new TypeError('Launch plan is undefined');
      },
    });
    await expect(
      runPageAction(hostFor(broken), { section: 's1' }),
    ).rejects.toThrow('This page cannot do that now.');
    const authored = remove({
      plan: () => {
        throw new PageActionError('not_found', 'No such section.', 404);
      },
    });
    await expect(
      runPageAction(hostFor(authored), { section: 's1' }),
    ).rejects.toMatchObject({ code: 'not_found', status: 404 });
  });
});

describe('the scope the person confirmed in', () => {
  const scoped = (scope: () => string) => ({
    ...hostFor(remove()),
    scope,
    scopeHeaders: (confirmed: unknown) => ({
      'x-confirmed-scope': String(confirmed),
      // Neither may replace what this module sends.
      'x-sveltekit-action': 'false',
      'content-type': 'text/plain',
    }),
    isScopeConflict: (response: Response) => response.status === 412,
  });

  it('is named to the server without replacing the call headers', async () => {
    await runPageAction(
      scoped(() => 'w1'),
      { section: 's1' },
    );
    expect(sentHeaders().get('x-confirmed-scope')).toBe('w1');
    expect(sentHeaders().get('x-sveltekit-action')).toBe('true');
    expect(sentHeaders().get('content-type')).toBeNull();
  });

  it('stops the call when it changed under the confirm', async () => {
    let scope = 'w1';
    const host = scoped(() => scope);
    host.ask.mockImplementation(async () => {
      scope = 'w2';
      return true;
    });
    await expect(runPageAction(host, { section: 's1' })).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['success', { type: 'success', status: 200 }],
    ['a failure', { type: 'failure', status: 409, data: { error: 'Taken.' } }],
    ['a redirect', { type: 'redirect', status: 303, location: '/w1/plans' }],
    [
      "another route's success",
      { type: 'success', status: 200, location: '/x' },
    ],
  ])('drops %s from the page when it changed during the post', async (_what, result) => {
    for (const when of ['post', 'refresh', 'goto']) {
      let scope = 'w1';
      const host = scoped(() => scope);
      answer(result);
      const reply = fetchMock.getMockImplementation();
      fetchMock.mockImplementation(async (...args) => {
        if (when === 'post') scope = 'w2';
        if (when === 'goto') history.replaceState(null, '', '/elsewhere');
        return (reply as typeof fetch)(...args);
      });
      let refreshes = 0;
      host.kit.invalidateAll.mockImplementation(async () => {
        data = { ...data };
        refreshes += 1;
        if (when === 'refresh' && refreshes === 2) scope = 'w2';
      });
      host.kit.goto.mockImplementation(async (url: string) => {
        history.replaceState(null, '', url);
        scope = 'w2';
      });
      const outcome = await runPageAction(host, { section: 's1' }).then(
        ({ status }) => status,
        ({ code }) => code,
      );
      // The write happened, so the agent hears how it really ended.
      expect(outcome).toBe(
        { success: 'done', failure: 'conflict', redirect: 'redirected' }[
          result.type
        ],
      );
      if (when === 'refresh' && result.type === 'redirect') continue;
      expect(host.kit.applyAction).not.toHaveBeenCalled();
      // Another route is reached first, and only then found to be out of scope.
      const travels = when === 'refresh' && 'location' in result;
      if (when !== 'goto' && !travels) {
        expect(host.kit.goto).not.toHaveBeenCalled();
      }
      history.replaceState(null, '', HERE);
    }
  });

  it('reads the response the app calls a scope conflict', async () => {
    fetchMock.mockResolvedValue(new Response('nope', { status: 412 }));
    const host = scoped(() => 'w1');
    await expect(runPageAction(host, { section: 's1' })).rejects.toMatchObject({
      code: 'conflict',
      status: 412,
    });
    expect(host.kit.applyAction).not.toHaveBeenCalled();
  });
});

describe('a call that did not work', () => {
  const failing = async (
    result: Parameters<typeof answer>[0],
    over: Partial<PageActionTool> = {},
  ) => {
    answer(result);
    const host = hostFor(remove(over));
    const error: PageActionError = await runPageAction(host, {
      section: 's1',
    }).then(
      () => {
        throw new Error('the call reported success');
      },
      (reason) => reason,
    );
    return { error, host };
  };

  it.each([
    [400, 'invalid_request'],
    [401, 'forbidden'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [422, 'invalid_request'],
    [429, 'operation_failed'],
  ])('maps fail(%i) to %s and shows it on the page', async (status, code) => {
    const { error, host } = await failing({
      type: 'failure',
      status,
      data: { formError: 'Pick another name.', token: 'secret' },
    });
    expect(error).toMatchObject({
      name: 'PageActionError',
      code,
      status,
      message: 'Pick another name.',
    });
    expect(host.kit.applyAction).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ errors: ['One.', 'Two.'] }, 'One. Two.'],
    [{ error: { message: 'Nested.' } }, 'Nested.'],
    [{ message: 'x'.repeat(900) }, 'x'.repeat(300)],
    [{ token: 'secret' }, 'The change could not be saved.'],
  ])('reads the message of %j', async (body, message) => {
    const { error } = await failing({
      type: 'failure',
      status: 400,
      data: body,
    });
    expect(error.message).toBe(message);
  });

  it('keeps an unexpected error to itself and off the page', async () => {
    const { error, host } = await failing({
      type: 'error',
      status: 500,
      error: { message: 'SELECT secret' },
    });
    expect(error).toMatchObject({ code: 'operation_failed', status: 500 });
    expect(error.message).toBe('The change could not be saved.');
    expect(host.kit.applyAction).not.toHaveBeenCalled();
  });

  it('reads a redirect as an unknown outcome unless the tool knows it', async () => {
    const result: PageActionResult = {
      type: 'redirect',
      status: 303,
      location: '/sign-in',
    };
    const { error, host } = await failing(result);
    expect(error).toMatchObject({ code: 'redirected', status: 303 });
    expect(error.message).toContain('not known');
    expect(host.kit.applyAction).toHaveBeenCalledWith(result);

    const redirected = (location: string) => location.startsWith('/projects');
    expect((await failing(result, { redirected })).error.code).toBe(
      'redirected',
    );
    answer({ ...result, location: '/projects' });
    await expect(
      runPageAction(hostFor(remove({ redirected })), { section: 's1' }),
    ).resolves.toEqual({ status: 'done' });
  });

  it('lets the tool read a 200 that did not work', async () => {
    const { error } = await failing(
      { type: 'success', status: 200, data: { sent: false } },
      { failure: (body) => (body.sent ? undefined : 'The mail bounced.') },
    );
    expect(error).toMatchObject({
      code: 'operation_failed',
      message: 'The mail bounced.',
    });
  });

  it('says the outcome is unknown when the connection dropped', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const host = hostFor(remove());
    await expect(runPageAction(host, { section: 's1' })).rejects.toMatchObject({
      code: 'operation_failed',
      message: expect.stringContaining('not known'),
    });
    expect(host.kit.invalidateAll).toHaveBeenCalledTimes(2);
  });

  it('does not show the page an answer of an unknown kind', async () => {
    answer({ type: 'surprise', status: 200 });
    const host = hostFor(remove());
    await expect(runPageAction(host, { section: 's1' })).rejects.toMatchObject({
      code: 'operation_failed',
    });
    expect(host.kit.applyAction).not.toHaveBeenCalled();
  });

  it('refuses an answer that is not an action result', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 502 }));
    await expect(
      runPageAction(hostFor(remove()), { section: 's1' }),
    ).rejects.toMatchObject({ code: 'operation_failed', status: 502 });
  });

  it('maps a JSON failure and hides the text of a server error', async () => {
    const tool = remove({
      method: 'POST',
      plan: () => ({ target: 'x', json: {} }),
    });
    fetchMock.mockResolvedValueOnce(
      new Response('{"message":"Taken."}', { status: 409 }),
    );
    await expect(
      runPageAction(hostFor(tool), { section: 's1' }),
    ).rejects.toMatchObject({ code: 'conflict', message: 'Taken.' });
    fetchMock.mockResolvedValueOnce(
      new Response('{"message":"SELECT secret"}', { status: 500 }),
    );
    await expect(
      runPageAction(hostFor(tool), { section: 's1' }),
    ).rejects.toMatchObject({ message: 'The change could not be saved.' });
  });

  it.each([
    ['a success', { type: 'success', status: 200 }],
    ['a failure', { type: 'failure', status: 400 }],
  ])("shows %s of another route's action on that route", async (_what, result) => {
    for (const location of ['/mail?box=in', undefined]) {
      history.replaceState(null, '', HERE);
      answer({ ...result, location });
      const host = hostFor(remove({ action: '/mail?box=in&/approve' }));
      const shownOn: string[] = [];
      host.kit.applyAction.mockImplementation(async () => {
        shownOn.push(`${window.location.pathname}${window.location.search}`);
      });
      await runPageAction(host, { section: 's1' }).catch(() => undefined);
      expect(host.kit.goto.mock.calls).toEqual([['/mail?box=in']]);
      expect(shownOn).toEqual(['/mail?box=in']);
    }
  });

  it("shows another route's result although the launching page is gone", async () => {
    answer({ type: 'success', status: 200, location: '/projects' });
    const host = hostFor(remove({ action: '/projects?/remove' }));
    const order: string[] = [];
    let refreshes = 0;
    host.kit.invalidateAll.mockImplementation(async () => {
      data = { ...data };
      refreshes += 1;
      if (refreshes === 1) return;
      order.push(`refresh ${window.location.pathname}`);
      // The record of the launching page was deleted: its load redirects.
      if (window.location.pathname === '/projects/p1') {
        history.replaceState(null, '', '/gone');
      }
    });
    host.kit.applyAction.mockImplementation(async () => {
      order.push(`show ${window.location.pathname}`);
    });
    await runPageAction(host, { section: 's1' });
    expect(order).toEqual(['show /projects', 'refresh /projects']);
  });

  it("drops another route's result when that route is not reached", async () => {
    answer({ type: 'success', status: 200, location: '/mail' });
    const host = hostFor(remove({ action: '/mail?/approve' }));
    host.kit.goto.mockImplementation(async () =>
      history.replaceState(null, '', '/sign-in'),
    );
    await runPageAction(host, { section: 's1' });
    expect(host.kit.applyAction).not.toHaveBeenCalled();
  });

  it('leaves a person alone who went elsewhere before a redirect or another route', async () => {
    for (const result of [
      { type: 'redirect', status: 303, location: '/plans' },
      { type: 'success', status: 200, location: '/mail' },
    ]) {
      history.replaceState(null, '', HERE);
      const host = hostFor(remove({ action: '/mail?/approve' }));
      fetchMock.mockImplementation(async () => {
        history.replaceState(null, '', '/elsewhere');
        return new Response(JSON.stringify(result));
      });
      await runPageAction(host, { section: 's1' }).catch(() => undefined);
      expect(host.kit.goto).not.toHaveBeenCalled();
      expect(host.kit.applyAction).not.toHaveBeenCalled();
    }
  });

  it('stays put when only the order of the query differs', async () => {
    history.replaceState(null, '', '/projects/p1?a=1&b=2');
    answer({ type: 'success', status: 200, location: '/projects/p1?b=2&a=1' });
    const host = hostFor(remove());
    await runPageAction(host, { section: 's1' });
    expect(host.kit.goto).not.toHaveBeenCalled();
    expect(host.kit.applyAction).toHaveBeenCalledTimes(1);
  });

  it('brings the person back to the page the result belongs to', async () => {
    const host = hostFor(remove());
    fetchMock.mockImplementation(async () => {
      history.replaceState(null, '', '/elsewhere');
      return new Response(DONE);
    });
    await runPageAction(host, { section: 's1' });
    expect(host.kit.goto).toHaveBeenCalledWith('/projects/p1?tab=plan');
    expect(host.kit.applyAction).toHaveBeenCalledTimes(1);

    host.kit.applyAction.mockClear();
    host.kit.goto.mockImplementation(async () => {
      history.replaceState(null, '', '/elsewhere');
    });
    history.replaceState(null, '', '/projects/p1?tab=plan');
    await runPageAction(host, { section: 's1' });
    expect(host.kit.applyAction).not.toHaveBeenCalled();
  });
});
