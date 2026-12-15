import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import {
  createMcpAppServer,
  toMcpWorkflowTool,
} from '@happyvertical/smrt-app-mcp';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultProjectTypeRegistry } from '../project-types.js';
import {
  parseProjectQuestionCommand,
  projectQuestionCliUsage,
  runProjectQuestionCommand,
} from '../questions/cli.js';
import {
  PROJECT_QUESTION_OPERATIONS,
  type ProjectQuestionOperationName,
} from '../questions/operations.js';
import { ProjectQuestionsService } from '../questions/service.js';
import {
  createProjectQuestionSurface,
  matchProjectQuestionRoute,
  type ProjectQuestionSurface,
  type ProjectQuestionSurfaceOptions,
} from '../questions/surface.js';
import type {
  ProjectQuestionAuthorizer,
  ProjectQuestionContext,
  ProjectQuestionRecord,
  ProjectQuestionsServiceOptions,
} from '../questions/types.js';
import { createProjectQuestionsRestClient } from '../svelte/questions/client.js';
import { createProjectQuestionWebMcpTools } from '../svelte/questions/tools.js';

const alice: ProjectQuestionContext = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  actor: { type: 'user', id: '33333333-3333-4333-8333-333333333333' },
};
const intruder: ProjectQuestionContext = {
  tenantId: '99999999-9999-4999-8999-999999999999',
  actor: { type: 'user', id: '44444444-4444-4444-8444-444444444444' },
};
const target = { type: '@acme/app:Asset', id: randomUUID() };

type Result = Record<string, any>;
type Call = (
  name: ProjectQuestionOperationName,
  input: Result,
  as?: ProjectQuestionContext | null,
) => Promise<{ ok: boolean; code?: string; body: Result }>;

const operation = (name: string) => {
  const found = PROJECT_QUESTION_OPERATIONS.find((e) => e.name === name);
  if (!found) throw new Error(name);
  return found;
};

function restCall(surface: ProjectQuestionSurface): Call {
  return async (name, input, as = alice) => {
    const { http } = operation(name);
    const rest = { ...input };
    const path = http.path.replace(':questionId', () => {
      const id = encodeURIComponent(rest.questionId);
      delete rest.questionId;
      return id;
    });
    const url = new URL(`https://host.test/api${path}`);
    if (http.method === 'GET')
      for (const [key, value] of Object.entries(rest))
        url.searchParams.set(
          key,
          typeof value === 'string' ? value : JSON.stringify(value),
        );
    const response = await surface.rest(
      new Request(url, {
        method: http.method,
        ...(http.method === 'POST'
          ? {
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(rest),
            }
          : {}),
      }),
      { path, context: as },
    );
    const body = (await response.json()) as Result;
    return { ok: response.ok, code: body.error?.code, body };
  };
}

function mcpCall(surface: ProjectQuestionSurface): Call {
  let current: ProjectQuestionContext | null = alice;
  const server = createMcpAppServer({
    serverInfo: { name: 'test', version: '1.0.0' },
    smrtOptions: () => ({}),
    auditSink: { record: async () => {} },
    allowedClassNames: [],
    workflowTools: surface
      .mcpTools({ context: () => current })
      .map((tool) => toMcpWorkflowTool(tool as never)),
    toolScopes: surface.toolScopes(),
    toolPolicy: () => true,
  });
  return async (name, input, as = alice) => {
    current = as;
    const principal = as
      ? {
          id: as.actor.id,
          tenantId: as.tenantId,
          scopes: PROJECT_QUESTION_OPERATIONS.map((e) => e.permission),
        }
      : null;
    try {
      const response = await server.callTool({
        name: operation(name).tool,
        arguments: input,
        principal,
      } as never);
      const body = response.structuredContent as Result;
      return {
        ok: !response.isError,
        code: response.isError ? body?.error?.code : undefined,
        body,
      };
    } catch (error) {
      return { ok: false, code: String((error as Error).message), body: {} };
    }
  };
}

/** The command line, sent to the MCP server as a terminal CLI would. */
function cliCall(surface: ProjectQuestionSurface): Call {
  const mcp = mcpCall(surface);
  return async (name, input, as = alice) => {
    const argv = [operation(name).cli.command[1]];
    for (const [key, value] of Object.entries(input))
      argv.push(
        `--${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
        typeof value === 'string' ? value : JSON.stringify(value),
      );
    return (await runProjectQuestionCommand(argv, (tool, parsed) => {
      expect(tool).toBe(operation(name).tool);
      return mcp(name, parsed, as);
    })) as Awaited<ReturnType<Call>>;
  };
}

/**
 * The page's WebMCP tool, over the screens' REST client and the host's REST
 * mount, with the person allowing every write.
 */
function webMcpCall(surface: ProjectQuestionSurface): Call {
  return async (name, input, as = alice) => {
    const client = createProjectQuestionsRestClient({
      basePath: 'https://host.test/api',
      fetch: async (url, init) =>
        surface.rest(new Request(url as string, init as RequestInit), {
          path: new URL(url as string).pathname.slice('/api'.length),
          context: as,
        }),
    });
    const tool = createProjectQuestionWebMcpTools({
      client: () => client,
      confirm: () => true,
    }).find((entry) => entry.name === operation(name).tool);
    try {
      const body = JSON.parse(await tool!.execute(input)) as Result;
      return { ok: true, body };
    } catch (error) {
      return { ok: false, code: (error as { code: string }).code, body: {} };
    }
  };
}

const SURFACES = {
  rest: restCall,
  mcp: mcpCall,
  cli: cliCall,
  webmcp: webMcpCall,
};

describe('every action the question screens take', () => {
  const folder = new URL('../svelte/questions/', import.meta.url);
  // What the screens (and their badge counts) call on the host's client.
  const taken = new Set(
    readdirSync(folder)
      .filter((file) => /\.(svelte|ts)$/.test(file) && file !== 'client.ts')
      .flatMap((file) => [
        ...readFileSync(new URL(file, folder), 'utf8').matchAll(
          /\bclient(?:\(\))?\.([a-zA-Z]+)\(/g,
        ),
      ])
      .map((match) => match[1])
      .filter((name) => name !== 'call'),
  );

  it('has REST, MCP, CLI and WebMCP', () => {
    // `ask` has no screen control: asking needs a record the screens cannot pick.
    expect([...taken].sort()).toEqual([
      'answer',
      'assign',
      'count',
      'dismiss',
      'get',
      'history',
      'list',
      'reopen',
      'retryEffect',
    ]);
    const surface = createProjectQuestionSurface({
      service: () => {
        throw new Error('not used');
      },
    });
    const mcp = surface.mcpTools({ context: () => null }).map((t) => t.name);
    const web = createProjectQuestionWebMcpTools({
      client: () => undefined,
      confirm: () => false,
    });
    for (const name of [...taken, 'ask']) {
      const entry = operation(name);
      expect(
        matchProjectQuestionRoute(
          entry.http.method,
          entry.http.path.replace(':questionId', 'x'),
        )?.operation,
      ).toBe(entry);
      expect(mcp).toContain(entry.tool);
      expect(
        parseProjectQuestionCommand([entry.cli.command[1]]).operation,
      ).toBe(entry);
      const tool = web.find((candidate) => candidate.name === entry.tool);
      expect(tool?.annotations.readOnlyHint).toBe(entry.effect === 'read');
      expect(tool?.annotations.destructiveHint).toBe(false);
      expect(entry.confirmation).toBe(
        entry.effect === 'read' ? 'none' : 'user',
      );
    }
  });

  it('sends no write an agent made without the person allowing it', async () => {
    const client = new Proxy({} as never, {
      get: () => () => {
        throw new Error('must not be called');
      },
    });
    for (const answer of [false, 'yes' as unknown as boolean]) {
      const confirm = vi.fn(() => answer);
      const tools = createProjectQuestionWebMcpTools({
        client: () => client,
        confirm,
      });
      const writes = PROJECT_QUESTION_OPERATIONS.filter(
        (entry) => entry.effect === 'write',
      );
      for (const entry of writes) {
        const input = {
          ask: { target, prompt: 'p' },
          retryEffect: { questionId: 'q' },
          answer: { questionId: 'q', expectedRevision: 1 },
          dismiss: { questionId: 'q', expectedRevision: 1, note: 'n' },
          reopen: { questionId: 'q', expectedRevision: 1 },
          assign: { questionId: 'q', expectedRevision: 1, owner: null },
        }[entry.name as 'ask'];
        const tool = tools.find((candidate) => candidate.name === entry.tool)!;
        await expect(tool.execute(input)).rejects.toMatchObject({
          code: 'forbidden',
        });
        // Input the server would refuse is refused before anyone is asked.
        confirm.mockClear();
        await expect(
          tool.execute({ ...input, tenantId: intruder.tenantId }),
        ).rejects.toMatchObject({ code: 'invalid' });
        expect(confirm).not.toHaveBeenCalled();
      }
    }
  });
});

describe('project question operation registry', () => {
  it('covers every service operation with distinct names on every surface', () => {
    const names = PROJECT_QUESTION_OPERATIONS.map((e) => e.name);
    expect(names).toEqual([
      'ask',
      'get',
      'list',
      'count',
      'answer',
      'retryEffect',
      'dismiss',
      'reopen',
      'assign',
      'history',
    ]);
    for (const name of names)
      expect(typeof ProjectQuestionsService.prototype[name]).toBe('function');
    for (const key of [
      (e: (typeof PROJECT_QUESTION_OPERATIONS)[number]) => e.tool,
      (e: (typeof PROJECT_QUESTION_OPERATIONS)[number]) => e.permission,
      (e: (typeof PROJECT_QUESTION_OPERATIONS)[number]) =>
        e.cli.command.join(' '),
      (e: (typeof PROJECT_QUESTION_OPERATIONS)[number]) =>
        `${e.http.method} ${e.http.path}`,
    ])
      expect(new Set(PROJECT_QUESTION_OPERATIONS.map(key)).size).toBe(
        names.length,
      );
    expect(
      PROJECT_QUESTION_OPERATIONS.filter((e) => e.effect === 'read').map(
        (e) => e.name,
      ),
    ).toEqual(['get', 'list', 'count', 'history']);
    for (const entry of PROJECT_QUESTION_OPERATIONS) {
      const match = matchProjectQuestionRoute(
        entry.http.method,
        entry.http.path.replace(':questionId', 'abc'),
      );
      expect(match?.operation.name).toBe(entry.name);
      expect(
        parseProjectQuestionCommand([entry.cli.command[1]]).operation,
      ).toBe(entry);
      // Authority is never an accepted input.
      for (const key of ['tenantId', 'actor', 'principal'])
        expect(entry.inputSchema.properties).not.toHaveProperty(key);
      expect(entry.inputSchema.additionalProperties).toBe(false);
    }
    expect(projectQuestionCliUsage()).toHaveLength(names.length);
  });

  it('parses command flags and refuses unknown or repeated ones', () => {
    expect(
      parseProjectQuestionCommand([
        'list',
        '--waiting-only',
        '--limit=5',
        '--target',
        JSON.stringify(target),
      ]).input,
    ).toEqual({ waitingOnly: true, limit: 5, target });
    for (const argv of [
      ['nope'],
      ['get', '--tenant-id', 'x'],
      ['get', '--question-id'],
      ['get', '--question-id', 'a', '--question-id', 'b'],
      ['get', 'stray'],
    ])
      expect(() => parseProjectQuestionCommand(argv)).toThrow(TypeError);
  });
});

describe.each(
  Object.keys(SURFACES) as (keyof typeof SURFACES)[],
)('project questions over %s', (surfaceName) => {
  let db: DatabaseInterface;
  let fail = false;
  const onAnswer = vi.fn(async () => {
    if (fail) throw new Error('down');
  });

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    enableTenancy();
    fail = false;
    onAnswer.mockClear();
  });
  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });

  const build = async (
    surface: Partial<ProjectQuestionSurfaceOptions> = {},
    service: ProjectQuestionsServiceOptions = {},
  ) => {
    const questions = await ProjectQuestionsService.create(
      { db },
      { authorize: () => true, onAnswer, ...service },
    );
    return SURFACES[surfaceName](
      createProjectQuestionSurface({
        service: () => questions,
        permit: () => true,
        ...surface,
      }),
    );
  };
  const ask = {
    target,
    prompt: 'Approve?',
    options: [{ id: 'approve', label: 'Approve' }],
  };
  const inputs = (
    questionId: string,
  ): Record<ProjectQuestionOperationName, Result> => ({
    ask,
    get: { questionId },
    list: { status: 'all', limit: 10 },
    count: { target },
    answer: {
      questionId,
      expectedRevision: 1,
      selectedOptionId: 'approve',
    },
    retryEffect: { questionId },
    dismiss: { questionId, expectedRevision: 1, note: 'n' },
    reopen: { questionId, expectedRevision: 1 },
    assign: { questionId, expectedRevision: 1, owner: null },
    history: { questionId },
  });
  const created = async (call: Call) => {
    const asked = await call('ask', ask);
    expect(asked.ok, JSON.stringify(asked)).toBe(true);
    return asked.body.question as ProjectQuestionRecord;
  };

  it('executes every operation', async () => {
    const audited: string[] = [];
    const call = await build({
      around: async ({ operation: op }, run) => {
        audited.push(op.name);
        return run();
      },
    });
    const run = async (name: ProjectQuestionOperationName, input: Result) => {
      const result = await call(name, input);
      expect(result, name).toMatchObject({ ok: true });
      return result.body;
    };
    const { id } = await created(call);
    expect((await run('get', { questionId: id })).question.id).toBe(id);
    expect((await run('list', { target, waitingOnly: false })).total).toBe(1);
    expect(await run('count', {})).toEqual({ questions: 1, waiting: 0 });
    const owner = { type: 'user', id: alice.actor.id };
    expect(
      (await run('assign', { questionId: id, expectedRevision: 1, owner }))
        .question.owner,
    ).toEqual(owner);
    await run('assign', { questionId: id, expectedRevision: 2, owner: null });
    await run('dismiss', {
      questionId: id,
      expectedRevision: 3,
      note: 'Later',
    });
    await run('reopen', { questionId: id, expectedRevision: 4 });
    fail = true;
    const answered = await run('answer', {
      questionId: id,
      expectedRevision: 5,
      selectedOptionId: 'approve',
    });
    expect(answered.question.effect.status).toBe('failed');
    fail = false;
    expect(
      (await run('retryEffect', { questionId: id })).question.effect.status,
    ).toBe('done');
    expect((await run('history', { questionId: id })).entries.length).toBe(6);
    expect(new Set(audited).size).toBe(PROJECT_QUESTION_OPERATIONS.length);
  });

  it('refuses every operation without permission, authorization or identity', async () => {
    const open = await build();
    const { id } = await created(open);
    const closed = [
      await build({ permit: undefined }),
      await build({ permit: () => 'yes' as unknown as boolean }),
      await build({
        permit: ({ operation: op }) => op.permission === 'something.else',
      }),
      await build({}, { authorize: undefined }),
      await build({}, { authorize: () => false }),
    ];
    for (const entry of PROJECT_QUESTION_OPERATIONS) {
      for (const call of closed)
        expect(await call(entry.name, inputs(id)[entry.name])).toMatchObject({
          ok: false,
          code: 'forbidden',
        });
      const anonymous = await open(entry.name, inputs(id)[entry.name], null);
      expect(anonymous.ok, entry.name).toBe(false);
    }
    expect((await open('get', { questionId: id })).body.question.revision).toBe(
      1,
    );
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('keeps another tenant out of every operation', async () => {
    const call = await build();
    const { id } = await created(call);
    for (const entry of PROJECT_QUESTION_OPERATIONS) {
      if (['ask', 'list', 'count'].includes(entry.name)) continue;
      expect(
        await call(entry.name, inputs(id)[entry.name], intruder),
      ).toMatchObject({ ok: false, code: 'not_found' });
    }
    expect((await call('list', { status: 'all' }, intruder)).body).toEqual({
      items: [],
      total: 0,
    });
    expect((await call('count', {}, intruder)).body).toEqual({
      questions: 0,
      waiting: 0,
    });
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('round-trips authorized external project correlation and denies authority or correlation changes', async () => {
    const externalProjectRef = {
      product: 'destination-app',
      tenantId: intruder.tenantId,
      projectId: randomUUID(),
      projectTypeKey: 'future-destination-type',
    };
    const otherRef = { ...externalProjectRef, projectId: randomUUID() };
    const restricted = {
      ...alice,
      actor: { ...alice.actor, id: randomUUID() },
    };
    const authorize = vi.fn<ProjectQuestionAuthorizer>(
      ({ actor }) => actor.id !== restricted.actor.id,
    );
    const registry = createDefaultProjectTypeRegistry();
    const project = { tenantId: alice.tenantId, projectTypeKey: 'job' };
    const permit: NonNullable<ProjectQuestionSurfaceOptions['permit']> = ({
      operation,
      context,
    }) =>
      registry.permitOperation(
        project,
        'questions',
        operation,
        () => context.tenantId === project.tenantId,
      );
    const call = await build({ permit }, { authorize });
    const legacy = await created(call);
    expect(
      (await call('get', { questionId: legacy.id })).body.question,
    ).not.toHaveProperty('externalProjectRef');

    const correlatedAsk = {
      ...ask,
      externalProjectRef,
      requestKey: 'fixture-correlation',
    };
    const denied = await build({
      permit: ({ operation }) =>
        registry.permitOperation(
          project,
          'questions',
          operation,
          ({ permission }) => permission !== 'projectquestions.ask',
        ),
    });
    expect(await denied('ask', correlatedAsk)).toMatchObject({
      ok: false,
      code: 'forbidden',
    });
    const disabled = await build({
      permit: ({ operation }) =>
        registry.permitOperation(
          {
            ...project,
            capabilityOverrides: { disable: ['questions'] },
          },
          'questions',
          operation,
          () => true,
        ),
    });
    expect(await disabled('ask', correlatedAsk)).toMatchObject({
      ok: false,
      code: 'forbidden',
    });
    expect((await call('ask', correlatedAsk, null)).ok).toBe(false);
    authorize.mockClear();

    const result = await call('ask', correlatedAsk);
    expect(result).toMatchObject({
      ok: true,
      body: { question: { externalProjectRef } },
    });
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ask', externalProjectRef }),
    );
    const { id } = result.body.question;
    const byId = { questionId: id };

    expect(await call('ask', correlatedAsk)).toMatchObject({
      ok: true,
      body: { question: { id, externalProjectRef } },
    });
    expect(
      await call('ask', { ...correlatedAsk, externalProjectRef: otherRef }),
    ).toMatchObject({
      ok: false,
      code: 'conflict',
    });
    expect(await call('get', byId, intruder)).toMatchObject({
      ok: false,
      code: 'forbidden',
    });
    expect(await call('get', byId, restricted)).toMatchObject({
      ok: false,
      code: 'forbidden',
    });
    const tenantWide = await build(
      {
        permit: ({ operation }) =>
          registry.permitOperation(project, 'questions', operation, () => true),
      },
      { authorize },
    );
    expect(await tenantWide('get', byId, intruder)).toMatchObject({
      ok: false,
      code: 'not_found',
    });
    expect(
      await call('ask', {
        ...ask,
        externalProjectRef: { product: externalProjectRef.product },
      }),
    ).toMatchObject({
      ok: false,
      code: 'invalid',
    });
    expect(
      await call('ask', {
        ...ask,
        externalProjectRef,
        target: { ...target, tenantId: intruder.tenantId },
      }),
    ).toMatchObject({
      ok: false,
      code: 'invalid',
    });

    const answerWithRef = {
      ...inputs(id).answer,
      externalProjectRef: otherRef,
    };
    if (surfaceName === 'cli') {
      await expect(call('answer', answerWithRef)).rejects.toThrow(TypeError);
    } else {
      expect(await call('answer', answerWithRef)).toMatchObject({
        ok: false,
        code: 'invalid',
      });
    }
    expect(await call('get', byId)).toMatchObject({
      ok: true,
      body: { question: { id, revision: 1, externalProjectRef } },
    });
    expect((await call('count', { target })).body.questions).toBe(2);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(await call('answer', inputs(id).answer)).toMatchObject({
      ok: true,
      body: {
        question: { id, status: 'answered', revision: 2, externalProjectRef },
      },
    });
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it('refuses invalid input, supplied authority and absent media support', async () => {
    const call = await build();
    const { id } = await created(call);
    for (const [name, input] of [
      ['ask', { ...ask, prompt: '' }],
      ['ask', { ...ask, target: { ...target, tenantId: intruder.tenantId } }],
      ['ask', { ...ask, options: [{ id: 'a', label: 'A', extra: true }] }],
      [
        'ask',
        {
          ...ask,
          options: [{ id: 'a', label: 'A', media: { assetId: 'x' } }],
        },
      ],
      ['answer', { questionId: id, expectedRevision: 0, answer: 'x' }],
      ['dismiss', { questionId: id, expectedRevision: 1 }],
      ['list', { limit: 5000 }],
    ] as [ProjectQuestionOperationName, Result][])
      expect(await call(name, input), JSON.stringify(input)).toMatchObject({
        ok: false,
        code: 'invalid',
      });
    // The command line cannot even express an unknown flag.
    if (surfaceName !== 'cli')
      for (const extra of [
        { tenantId: intruder.tenantId },
        { actor: intruder.actor },
      ])
        expect(
          await call('answer', {
            questionId: id,
            expectedRevision: 1,
            answer: 'x',
            ...extra,
          }),
        ).toMatchObject({ ok: false, code: 'invalid' });
    expect((await call('get', { questionId: id })).body.question.revision).toBe(
      1,
    );
  });
});

describe('project question MCP tool scopes', () => {
  const surface = createProjectQuestionSurface({
    service: () => {
      throw new Error('must not be reached');
    },
    permit: () => true,
  });
  const server = createMcpAppServer({
    serverInfo: { name: 'test', version: '1.0.0' },
    smrtOptions: () => ({}),
    auditSink: { record: async () => {} },
    allowedClassNames: [],
    workflowTools: surface
      .mcpTools({ context: () => alice })
      .map((tool) => toMcpWorkflowTool(tool as never)),
    toolScopes: surface.toolScopes(),
  });
  const call = async (name: string, principal: unknown) => {
    try {
      const response = await server.callTool({
        name,
        arguments: {},
        principal,
      } as never);
      return JSON.stringify(response.structuredContent);
    } catch (error) {
      return (error as Error).message;
    }
  };

  it('needs the operation permission as a scope, in the principal tenant', async () => {
    for (const entry of PROJECT_QUESTION_OPERATIONS) {
      const others = PROJECT_QUESTION_OPERATIONS.filter(
        (other) => other !== entry,
      ).map((other) => other.permission);
      const principal = { id: alice.actor.id, tenantId: alice.tenantId };
      expect(
        await call(entry.tool, { ...principal, scopes: others }),
        entry.tool,
      ).toMatch(/unknown mcp tool|scope|denied|forbidden/i);
      // The identity the host mapped is in another tenant than the principal.
      expect(
        await call(entry.tool, {
          ...principal,
          tenantId: intruder.tenantId,
          scopes: [entry.permission],
        }),
        entry.tool,
      ).toContain('unauthenticated');
    }
  });
});

describe('project question REST transport', () => {
  const surface = createProjectQuestionSurface({
    service: () => {
      throw new Error('secret connection string');
    },
    permit: () => true,
  });
  const send = (path: string, init: RequestInit = {}) =>
    surface.rest(new Request(`https://host.test${path}`, init), {
      path: path.split('?')[0],
      context: alice,
    });

  it('requires JSON writes, one source per field and known routes', async () => {
    const json = { 'content-type': 'application/json' };
    for (const response of [
      await send('/questions', { method: 'POST', body: '{}' }),
      await send('/questions/a/retry-effect', { method: 'POST' }),
      await send('/questions/a/answer', {
        method: 'POST',
        headers: json,
        body: '{"questionId":"b","expectedRevision":1}',
      }),
      await send('/questions?limit=1&limit=2'),
      await send('/questions?__proto__=1'),
      await send('/questions', {
        method: 'POST',
        headers: json,
        body: '{"__proto__":{"a":1}}',
      }),
      await send('/questions', { method: 'POST', headers: json, body: '[]' }),
      await send('/questions', {
        method: 'POST',
        headers: json,
        body: ' '.repeat(300_000),
      }),
    ])
      expect(response.status).toBe(400);
    expect((await send('/elsewhere')).status).toBe(404);
    expect((await send('/questions', { method: 'DELETE' })).status).toBe(404);
  });

  it('hides unexpected failures and is never cached', async () => {
    const response = await send('/questions');
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).not.toContain('secret');
  });
});
