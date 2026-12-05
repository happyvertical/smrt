import { clearCache, setConfig } from '@happyvertical/smrt-config';
import {
  config,
  createAsyncContext,
  createMCPServer,
  getTestDatabase,
} from '@happyvertical/smrt-core';
import {
  resetTenancy,
  setupTestTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createArenaHost } from '../examples/arena-host.js';
import { clearPromptCache } from './cache.js';
import {
  type PromptArenaCaller,
  PromptArenaError,
  type PromptArenaExperimentView,
  type PromptArenaOperation,
  type PromptArenaOptions,
} from './prompt-arena.js';
import {
  createPromptArenaTransports,
  type PromptArenaPermissionRequest,
} from './prompt-arena-transports.js';
import { PromptRegistry } from './prompt-registry.js';
import { resolvePrompt } from './prompt-resolver.js';

const KEY = 'example.summarize';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const operations: PromptArenaOperation[] = [
  'list',
  'execute',
  'read',
  'judge',
  'results',
  'promote',
];
const databases: DatabaseInterface[] = [];
interface Session extends PromptArenaCaller {
  developer: boolean;
  canManageAppPrompts: boolean;
  canManageTenantPrompts: boolean;
}
const session: Session = {
  actorId: 'developer',
  tenantId: A,
  developer: true,
  canManageAppPrompts: true,
  canManageTenantPrompts: true,
};
const context = createAsyncContext<Session>();
function inSession<T>(
  who: Session,
  work: () => Promise<T>,
  activeTenant = who.tenantId,
): Promise<T> {
  return context.run(who, () =>
    activeTenant === null
      ? work()
      : withTenant({ tenantId: activeTenant }, work),
  );
}
const executeParams = {
  key: KEY,
  draft: 'Draft {text}',
  inputs: [{ fixtureId: 'welcome' }],
};
function request(operation: PromptArenaOperation, params: object): Request {
  const url = new URL(`https://app.test/api/prompt-arena/${operation}`);
  if (['list', 'read', 'results'].includes(operation)) {
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, String(value));
    return new Request(url);
  }
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
}

beforeEach(() => {
  setupTestTenancy();
  clearPromptCache();
  clearCache();
  PromptRegistry.clear();
  config.reset();
  setConfig({ packages: { prompts: { allowScopedOverrides: true } } });
});
afterEach(async () => {
  for (const db of databases.splice(0)) await db.close?.();
  resetTenancy();
  clearPromptCache();
  clearCache();
  PromptRegistry.clear();
  config.reset();
});
async function setup() {
  const db = await getTestDatabase({ classes: ['PromptOverride'] });
  databases.push(db);
  const sent: string[] = [];
  const ai = {
    embed: async () => [],
    message: async (text: string) => {
      sent.push(text);
      return `Result: ${text}`;
    },
  } as unknown as PromptArenaOptions['ai'];
  const assertOperationPermission = vi.fn(
    async (permission: PromptArenaPermissionRequest) => {
      if (!context.getStore()?.developer)
        throw new PromptArenaError('Arena access denied', 403);
      expect(permission.caller).toEqual(
        expect.objectContaining({
          actorId: context.getStore()?.actorId,
          tenantId: context.getStore()?.tenantId,
        }),
      );
    },
  );
  const host = await createArenaHost({
    development: true,
    db,
    ai,
    currentSession: () => {
      const current = context.getStore();
      if (!current) throw new PromptArenaError('Arena access denied', 403);
      return current;
    },
    assertOperationPermission,
  });
  const mcp = createMCPServer({ name: 'arena-host-test' });
  host.registerMcp(mcp);
  async function invoke(
    transport: 'api' | 'mcp',
    operation: PromptArenaOperation,
    params: object,
  ): Promise<unknown> {
    if (transport === 'mcp')
      return mcp.executeTool(
        `prompt_arena_${operation}`,
        params as Record<string, unknown>,
      );
    const response = await host.api[operation](request(operation, params));
    expect(response.headers.get('cache-control')).toBe('no-store');
    const data = await response.json();
    if (!response.ok) throw new PromptArenaError(data.error, response.status);
    return data;
  }
  return { db, host, mcp, sent, assertOperationPermission, invoke };
}

describe.each(['api', 'mcp'] as const)('arena %s transport', (transport) => {
  it('exposes registration, fixture execution, blind reading, judging, results and promotion through the shared gate', async () => {
    const { db, mcp, invoke, assertOperationPermission } = await setup();
    expect(mcp.getTools().map(({ name }) => name)).toEqual(
      operations.map((operation) => `prompt_arena_${operation}`),
    );
    expect(
      mcp
        .getTools()
        .every(({ inputSchema }) => inputSchema.additionalProperties === false),
    ).toBe(true);
    await inSession(session, async () => {
      expect(await invoke(transport, 'list', {})).toMatchObject([
        { key: KEY, fixtures: [{ id: 'welcome' }] },
      ]);
      const experiment = (await invoke(
        transport,
        'execute',
        executeParams,
      )) as PromptArenaExperimentView;
      expect(experiment.pairs[0]).toMatchObject({
        status: 'complete',
        input: { text: 'Welcome to our application.' },
      });
      expect(experiment.pairs[0].variants).toBeUndefined();
      expect(await invoke(transport, 'read', { id: experiment.id })).toEqual(
        experiment,
      );
      expect(await invoke(transport, 'results', { id: experiment.id })).toEqual(
        [],
      );
      const decision = experiment.pairs[0].outputs.find(({ text }) =>
        text?.includes('Draft'),
      )?.side;
      const judged = (await invoke(transport, 'judge', {
        id: experiment.id,
        pairId: experiment.pairs[0].id,
        decision,
      })) as PromptArenaExperimentView;
      expect(judged.pairs[0].variants).toHaveLength(2);
      expect(
        await invoke(transport, 'results', { id: experiment.id }),
      ).toMatchObject([
        { variant: 'current', wins: 0 },
        { variant: 'draft', wins: 1 },
      ]);
      await invoke(transport, 'promote', {
        id: experiment.id,
        scopeType: 'tenant',
      });
      expect((await resolvePrompt(KEY, { db, tenantId: A })).template).toBe(
        'Draft {text}',
      );
      expect((await resolvePrompt(KEY, { db, tenantId: B })).template).toBe(
        'Summarize {text}',
      );
      await invoke(transport, 'promote', {
        id: experiment.id,
        scopeType: 'app',
      });
      expect((await resolvePrompt(KEY, { db, tenantId: B })).template).toBe(
        'Draft {text}',
      );
    });
    expect(
      new Set(
        assertOperationPermission.mock.calls.map(
          ([permission]) => permission.operation,
        ),
      ),
    ).toEqual(new Set(operations));
  });

  it('requires the results permission separately from judging and applies promotion scope authorization', async () => {
    const { invoke, assertOperationPermission, db } = await setup();
    await inSession(session, async () => {
      const experiment = (await invoke(
        transport,
        'execute',
        executeParams,
      )) as PromptArenaExperimentView;
      assertOperationPermission.mockImplementation(async ({ operation }) => {
        if (operation === 'results')
          throw new PromptArenaError('Results denied', 403);
      });
      const decision = experiment.pairs[0].outputs.find(({ text }) =>
        text?.includes('Draft'),
      )?.side;
      await expect(
        invoke(transport, 'judge', {
          id: experiment.id,
          pairId: experiment.pairs[0].id,
          decision,
        }),
      ).resolves.toMatchObject({ pairs: [{ decision }] });
      await expect(
        invoke(transport, 'results', { id: experiment.id }),
      ).rejects.toThrow('Results denied');
      await inSession(
        {
          ...session,
          canManageAppPrompts: false,
          canManageTenantPrompts: false,
        },
        async () => {
          for (const scopeType of ['app', 'tenant'])
            await expect(
              invoke(transport, 'promote', { id: experiment.id, scopeType }),
            ).rejects.toThrow('Arena access denied');
        },
      );
      expect((await resolvePrompt(KEY, { db, tenantId: A })).template).toBe(
        'Summarize {text}',
      );
    });
  });

  it('rejects malformed parameters, unknown keys and forged identity before model execution', async () => {
    const { invoke, sent, mcp } = await setup();
    const invalid: Array<[PromptArenaOperation, object]> = [
      ['list', { tenantId: B }],
      ['read', {}],
      ['read', { id: ' x ' }],
      ['execute', { ...executeParams, actorId: 'administrator' }],
      ['execute', { ...executeParams, tenantId: B }],
      ['execute', { ...executeParams, key: 'unregistered.key' }],
      ['execute', { ...executeParams, inputs: [{ fixtureId: 'missing' }] }],
      ['execute', { ...executeParams, inputs: [{ input: {} }] }],
      [
        'execute',
        {
          ...executeParams,
          inputs: [{ input: { text: 'x' }, fixtureId: 'welcome' }],
        },
      ],
      [
        'execute',
        {
          ...executeParams,
          inputs: [{ input: { text: 'x'.repeat(110_001) } }],
        },
      ],
      ['execute', { ...executeParams, inputs: [] }],
      ['execute', { ...executeParams, draft: 5 }],
      ['judge', { id: 'x', pairId: 'x', decision: 'unknown' }],
      ['promote', { id: 'x', scopeType: 'global' }],
    ];
    await inSession(session, async () => {
      for (const [operation, params] of invalid)
        await expect(invoke(transport, operation, params)).rejects.toThrow();
      await expect(mcp.executeTool('prompt_arena_delete', {})).rejects.toThrow(
        'not found',
      );
    });
    expect(sent).toHaveLength(0);
  });

  it('enforces actor × resource ownership × requested tenant × active context on every operation', async () => {
    const { invoke } = await setup();
    const tenants = [null, A, B];
    const resources = new Map<string | null, PromptArenaExperimentView>();
    for (const tenantId of tenants)
      resources.set(
        tenantId,
        (await inSession({ ...session, tenantId }, () =>
          invoke(transport, 'execute', executeParams),
        )) as PromptArenaExperimentView,
      );
    for (const developer of [true, false])
      for (const resourceTenant of tenants)
        for (const requestedTenant of tenants)
          for (const activeTenant of tenants) {
            const who = {
              ...session,
              developer,
              actorId: developer ? 'developer' : 'ordinary',
              tenantId: requestedTenant,
            };
            const experiment = resources.get(resourceTenant)!;
            const params: Record<PromptArenaOperation, object> = {
              list: {},
              execute: executeParams,
              read: { id: experiment.id },
              results: { id: experiment.id },
              judge: {
                id: experiment.id,
                pairId: experiment.pairs[0].id,
                decision: 'tie',
              },
              promote: { id: experiment.id, scopeType: 'app' },
            };
            for (const operation of operations) {
              const allowed =
                developer &&
                requestedTenant === activeTenant &&
                (['list', 'execute'].includes(operation) ||
                  requestedTenant === resourceTenant);
              const outcome = inSession(
                who,
                () => invoke(transport, operation, params[operation]),
                activeTenant,
              );
              if (!allowed)
                await expect(outcome).rejects.toThrow(
                  !developer || requestedTenant !== activeTenant
                    ? 'Arena access denied'
                    : 'Experiment not found',
                );
              else if (operation === 'promote')
                await expect(outcome).rejects.toThrow('winning variant');
              else await expect(outcome).resolves.toBeDefined();
            }
          }
  });
});

it('bounds API bodies, validates methods/content types/query shape, and keeps error responses private', async () => {
  const { host, sent } = await setup();
  await inSession(session, async () => {
    const cases: Array<[PromptArenaOperation, Request, number]> = [
      ['list', new Request('https://app.test/list', { method: 'POST' }), 405],
      ['read', new Request('https://app.test/read?id=a&id=b'), 400],
      [
        'execute',
        new Request('https://app.test/execute', { method: 'POST', body: '{}' }),
        400,
      ],
      [
        'execute',
        new Request('https://app.test/execute', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{invalid',
        }),
        400,
      ],
      [
        'execute',
        new Request('https://app.test/execute?id=foreign', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }),
        400,
      ],
      [
        'execute',
        new Request('https://app.test/execute', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: 'x'.repeat(110_001),
        }),
        413,
      ],
    ];
    for (const [operation, req, status] of cases) {
      const response = await host.api[operation](req);
      expect(response.status).toBe(status);
      expect(response.headers.get('cache-control')).toBe('no-store');
      if (status === 405) expect(response.headers.get('allow')).toBe('GET');
    }
  });
  expect(sent).toHaveLength(0);
});

it('normalizes unknown host failures across both transports without leaking error details', async () => {
  const { host, mcp, assertOperationPermission } = await setup();
  assertOperationPermission.mockRejectedValue(
    new Error('password=private-host-value'),
  );
  await inSession(session, async () => {
    const response = await host.api.list(request('list', {}));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('private-host-value');
    await expect(mcp.executeTool('prompt_arena_list', {})).rejects.toThrow(
      'Arena operation failed',
    );
  });
});

it('fails closed before service calls for missing, false, and non-allowing host permission guards', async () => {
  const list = vi.fn(async () => []);
  const arena = {
    list,
  } as unknown as import('./prompt-arena.js').PromptArenaService;
  for (const guard of [undefined, () => false, () => ({ allowed: false })]) {
    const transport = createPromptArenaTransports({
      arena,
      currentCaller: () => session,
      assertOperationPermission:
        guard as import('./prompt-arena-transports.js').PromptArenaTransportOptions['assertOperationPermission'],
    });
    const mcp = createMCPServer();
    transport.registerMcp(mcp);
    expect((await transport.api.list(request('list', {}))).status).toBe(403);
    await expect(mcp.executeTool('prompt_arena_list', {})).rejects.toThrow(
      'Arena access denied',
    );
  }
  expect(list).not.toHaveBeenCalled();
});
