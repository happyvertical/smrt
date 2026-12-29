import {
  getTestDatabase,
  ObjectRegistry,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import {
  backgroundEligible,
  type JobExecutionContext,
  TaskRunner,
} from '@happyvertical/smrt-jobs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMcpAppServer, type McpAppPrincipal } from '../server.js';
import { mountMcpRoute } from '../sveltekit.js';

@smrt({
  mcp: { include: ['slow', 'needsInput'], tasks: ['slow', 'needsInput'] },
})
class AppTaskProbe extends SmrtObject {
  name = '';

  @backgroundEligible()
  async slow(options: { value: string }) {
    await new Promise((resolve) => setTimeout(resolve, 15));
    return { value: options.value };
  }

  @backgroundEligible()
  async needsInput(
    _options: Record<string, never>,
    context?: JobExecutionContext,
  ): Promise<{ answer: unknown }> {
    const response = await context?.task?.requestInput({
      answer: { type: 'string', description: 'A required answer' },
    });
    return { answer: response?.answer };
  }
}

class AppTaskProbeCollection extends SmrtCollection<AppTaskProbe> {
  static readonly _itemClass = AppTaskProbe;
}

@smrt({ mcp: { include: ['slow'], tasks: ['slow'] } })
class ExcludedTaskProbe extends SmrtObject {
  @backgroundEligible()
  async slow() {
    return { source: 'excluded-core-action' };
  }
}

class ExcludedTaskProbeCollection extends SmrtCollection<ExcludedTaskProbe> {
  static readonly _itemClass = ExcludedTaskProbe;
}

// The action each task tool runs, on the permission its routes ask for.
const SCOPES = [
  'apptaskprobes.slow',
  'apptaskprobes.needsInput',
  'excludedtaskprobes.slow',
];

afterEach(() => {
  ObjectRegistry.clearCollectionCache?.();
});

function taskEvent(
  method: string,
  params: Record<string, unknown>,
  principal: McpAppPrincipal | null = { id: 'principal-a', scopes: SCOPES },
  options: {
    mcpMethod?: string | null;
    mcpName?: string | null;
    protocolVersionHeader?: string | null;
    taskCapability?: boolean;
    meta?: Record<string, unknown>;
  } = {},
) {
  const url = new URL('https://example.com/api/mcp');
  return {
    locals: { principal },
    url,
    request: new Request(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(options.protocolVersionHeader === null
          ? {}
          : {
              'mcp-protocol-version':
                options.protocolVersionHeader ?? '2026-07-28',
            }),
        ...(options.mcpMethod === null
          ? {}
          : { 'mcp-method': options.mcpMethod ?? method }),
        ...(options.mcpName === null
          ? {}
          : method === 'tools/call' && typeof params.name === 'string'
            ? { 'mcp-name': options.mcpName ?? params.name }
            : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...params,
          _meta: options.meta ?? {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': {
              name: 'app-task-test',
              version: '0.0.0',
            },
            'io.modelcontextprotocol/clientCapabilities': {
              extensions:
                options.taskCapability === false
                  ? {}
                  : { 'io.modelcontextprotocol/tasks': {} },
            },
          },
        },
      }),
    }),
  };
}

async function waitForTaskStatus(
  handler: ReturnType<typeof mountMcpRoute>,
  taskId: string,
  status: string,
) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const response = await handler(taskEvent('tasks/get', { taskId }));
    const body = (await response.json()) as {
      result?: { status?: string; result?: unknown };
    };
    if (body.result?.status === status) return body.result;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for app MCP task completion');
}

function waitForCompleted(
  handler: ReturnType<typeof mountMcpRoute>,
  taskId: string,
) {
  return waitForTaskStatus(handler, taskId, 'completed');
}

describe('app MCP Tasks extension', () => {
  it('executes a workflow collision normally instead of queueing an excluded generated task', async () => {
    ObjectRegistry.registerCollection('AppTaskProbe', AppTaskProbeCollection);
    ObjectRegistry.registerCollection(
      'ExcludedTaskProbe',
      ExcludedTaskProbeCollection,
    );
    const execute = vi.fn(async () => ({
      content: [{ type: 'text' as const, text: 'workflow result' }],
      structuredContent: { source: 'workflow' },
    }));
    const handler = mountMcpRoute(
      createMcpAppServer({
        smrtOptions: () => ({}),
        serverInfo: { name: 'app-task-test', version: '0.0.0' },
        // This enables Tasks while keeping ExcludedTaskProbe out of the
        // generated application catalog.
        allowedClassNames: ['AppTaskProbe'],
        workflowTools: [
          {
            name: 'excludedtaskprobe_slow',
            description: 'Run the app-owned workflow',
            inputSchema: { type: 'object' },
            outputSchema: { type: 'object' },
            effect: 'write',
            idempotent: false,
            openWorld: false,
            execute,
          },
        ],
      }),
      {
        resolvePrincipal: (event) =>
          event.locals?.principal as { id: string } | undefined,
      },
    );

    const response = await handler(
      taskEvent('tools/call', {
        name: 'excludedtaskprobe_slow',
        arguments: {},
      }),
    );
    const body = (await response.json()) as {
      result?: { resultType?: string; structuredContent?: unknown };
    };

    expect(body.result).toMatchObject({
      structuredContent: { source: 'workflow' },
    });
    expect(body.result).not.toMatchObject({ resultType: 'task' });
    expect(execute).toHaveBeenCalledOnce();
  });

  it('advertises only when enabled and completes a task over stateless HTTP', async () => {
    ObjectRegistry.registerCollection('AppTaskProbe', AppTaskProbeCollection);
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['AppTaskProbe', 'SmrtJob', 'SmrtJobEvent', 'SmrtWorker'],
    });
    const collection = await AppTaskProbeCollection.create({ db });
    const probe = await collection.create({ name: 'app task probe' });
    const appServer = createMcpAppServer({
      smrtOptions: () => ({ db }),
      serverInfo: { name: 'app-task-test', version: '0.0.0' },
      allowedClassNames: ['AppTaskProbe'],
    });
    const handler = mountMcpRoute(appServer, {
      resolvePrincipal: (event) =>
        event.locals?.principal as { id: string } | undefined,
    });
    const runner = new TaskRunner({
      authorizeMcpTask: async (authority) =>
        authority.ownerId === JSON.stringify([null, 'principal-a']) &&
        authority.tenantId === null,
      queues: ['mcp-tasks'],
      pollInterval: 5,
      concurrency: 1,
    });
    await runner.initialize(db);
    await runner.start();
    try {
      const discover = await handler(taskEvent('server/discover', {}));
      expect((await discover.json()).result).toMatchObject({
        capabilities: {
          extensions: { 'io.modelcontextprotocol/tasks': {} },
        },
      });

      const createdResponse = await handler(
        taskEvent('tools/call', {
          name: 'apptaskprobe_slow',
          arguments: { id: probe.id, options: { value: 'finished' } },
        }),
      );
      const created = (await createdResponse.json()) as {
        result: { resultType: string; taskId: string; status: string };
      };
      expect(created.result).toMatchObject({
        resultType: 'task',
        status: 'working',
      });

      const completed = await waitForCompleted(handler, created.result.taskId);
      expect(completed).toMatchObject({
        resultType: 'complete',
        result: { structuredContent: { data: { value: 'finished' } } },
      });

      const inputCreatedResponse = await handler(
        taskEvent('tools/call', {
          name: 'apptaskprobe_needsinput',
          arguments: { id: probe.id, _options: {} },
        }),
      );
      const inputCreated = (await inputCreatedResponse.json()) as {
        result: { taskId: string };
      };
      await waitForTaskStatus(
        handler,
        inputCreated.result.taskId,
        'input_required',
      );
      const update = await handler(
        taskEvent('tasks/update', {
          taskId: inputCreated.result.taskId,
          inputResponses: { ignored: 'no', answer: 'yes' },
        }),
      );
      expect((await update.json()).result).toEqual({ resultType: 'complete' });
      const inputCompleted = await waitForCompleted(
        handler,
        inputCreated.result.taskId,
      );
      expect(inputCompleted).toMatchObject({
        result: { structuredContent: { data: { answer: 'yes' } } },
      });

      const jobs = await db.query(
        'SELECT task_id, status, args FROM _smrt_jobs WHERE task_id = ?',
        created.result.taskId,
      );
      expect(jobs.rows).toHaveLength(1);
      expect(jobs.rows[0]).toMatchObject({
        task_id: created.result.taskId,
        status: 'completed',
      });
      const persistedArgs =
        typeof jobs.rows[0].args === 'string'
          ? JSON.parse(jobs.rows[0].args)
          : jobs.rows[0].args;
      expect(persistedArgs._mcpTask.authorizationRequired).toBe(true);
    } finally {
      await runner.stop();
    }
  });

  it('cancels the correlated pending job through tasks/cancel', async () => {
    ObjectRegistry.registerCollection('AppTaskProbe', AppTaskProbeCollection);
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['AppTaskProbe', 'SmrtJob', 'SmrtJobEvent', 'SmrtWorker'],
    });
    const collection = await AppTaskProbeCollection.create({ db });
    const probe = await collection.create({ name: 'cancel task probe' });
    const handler = mountMcpRoute(
      createMcpAppServer({
        smrtOptions: () => ({ db }),
        serverInfo: { name: 'app-task-test', version: '0.0.0' },
        allowedClassNames: ['AppTaskProbe'],
      }),
      {
        resolvePrincipal: (event) =>
          event.locals?.principal as { id: string } | undefined,
      },
    );
    const createdResponse = await handler(
      taskEvent('tools/call', {
        name: 'apptaskprobe_slow',
        arguments: { id: probe.id, options: { value: 'cancelled' } },
      }),
    );
    const created = (await createdResponse.json()) as {
      result: { taskId: string };
    };
    const cancelled = await handler(
      taskEvent('tasks/cancel', { taskId: created.result.taskId }),
    );
    expect((await cancelled.json()).result).toEqual({ resultType: 'complete' });
    const task = await handler(
      taskEvent('tasks/get', { taskId: created.result.taskId }),
    );
    expect((await task.json()).result).toMatchObject({ status: 'cancelled' });
  });

  it('scopes task lifecycle lookups to the originating tenant and principal', async () => {
    ObjectRegistry.registerCollection('AppTaskProbe', AppTaskProbeCollection);
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['AppTaskProbe', 'SmrtJob', 'SmrtJobEvent', 'SmrtWorker'],
    });
    const collection = await AppTaskProbeCollection.create({ db });
    const probe = await collection.create({ name: 'tenant task probe' });
    const handler = mountMcpRoute(
      createMcpAppServer({
        smrtOptions: () => ({ db }),
        serverInfo: { name: 'app-task-test', version: '0.0.0' },
        allowedClassNames: ['AppTaskProbe'],
      }),
      {
        resolvePrincipal: (event) =>
          event.locals?.principal as McpAppPrincipal | undefined,
      },
    );
    const tenantA = { id: 'principal-a', scopes: SCOPES, tenantId: 'tenant-a' };
    const createdResponse = await handler(
      taskEvent(
        'tools/call',
        {
          name: 'apptaskprobe_slow',
          arguments: { id: probe.id, options: { value: 'tenant' } },
        },
        tenantA,
      ),
    );
    const created = (await createdResponse.json()) as {
      result: { taskId: string };
    };
    const persisted = await db.query(
      'SELECT task_owner_id FROM _smrt_jobs WHERE task_id = ?',
      created.result.taskId,
    );
    expect(persisted.rows).toEqual([
      { task_owner_id: JSON.stringify(['tenant-a', 'principal-a']) },
    ]);
    const inaccessible = await handler(
      taskEvent(
        'tasks/get',
        { taskId: created.result.taskId },
        { id: 'principal-a', scopes: SCOPES, tenantId: 'tenant-b' },
      ),
    );
    expect((await inaccessible.json()).error).toMatchObject({ code: -32602 });
  });

  it('requires a stable principal id before creating a task', async () => {
    ObjectRegistry.registerCollection('AppTaskProbe', AppTaskProbeCollection);
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['AppTaskProbe', 'SmrtJob', 'SmrtJobEvent', 'SmrtWorker'],
    });
    const collection = await AppTaskProbeCollection.create({ db });
    const probe = await collection.create({ name: 'anonymous task probe' });
    const handler = mountMcpRoute(
      createMcpAppServer({
        smrtOptions: () => ({ db }),
        serverInfo: { name: 'app-task-test', version: '0.0.0' },
        allowedClassNames: ['AppTaskProbe'],
      }),
      {
        resolvePrincipal: (event) =>
          event.locals?.principal as McpAppPrincipal | undefined,
      },
    );
    const anonymousPrincipal = {};
    const discover = await handler(
      taskEvent('server/discover', {}, anonymousPrincipal),
    );
    const discovered = (await discover.json()) as {
      result: { capabilities: { extensions?: unknown } };
    };
    expect(discovered.result.capabilities.extensions).toBeUndefined();
    const created = await handler(
      taskEvent(
        'tools/call',
        {
          name: 'apptaskprobe_slow',
          arguments: { id: probe.id, options: { value: 'protected' } },
        },
        anonymousPrincipal,
      ),
    );
    expect((await created.json()).error).toMatchObject({
      code: -32600,
      message: 'Authentication is required for MCP tasks.',
    });
  });

  it('retains modern routing and client-capability gates for task requests', async () => {
    ObjectRegistry.registerCollection('AppTaskProbe', AppTaskProbeCollection);
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['AppTaskProbe', 'SmrtJob', 'SmrtJobEvent', 'SmrtWorker'],
    });
    const collection = await AppTaskProbeCollection.create({ db });
    const probe = await collection.create({ name: 'header task probe' });
    const handler = mountMcpRoute(
      createMcpAppServer({
        smrtOptions: () => ({ db }),
        serverInfo: { name: 'app-task-test', version: '0.0.0' },
        allowedClassNames: ['AppTaskProbe'],
      }),
      {
        resolvePrincipal: (event) => event.locals?.principal as { id: string },
      },
    );

    const requests = [
      {
        event: taskEvent(
          'tools/call',
          {
            name: 'apptaskprobe_slow',
            arguments: { id: probe.id, options: {} },
          },
          { id: 'principal-a', scopes: SCOPES },
          { mcpName: null },
        ),
        code: -32020,
      },
      {
        event: taskEvent(
          'tools/call',
          {
            name: 'apptaskprobe_slow',
            arguments: { id: probe.id, options: {} },
          },
          { id: 'principal-a', scopes: SCOPES },
          { mcpMethod: 'tasks/get' },
        ),
        code: -32020,
      },
      {
        event: taskEvent(
          'tasks/get',
          { taskId: 'missing' },
          { id: 'principal-a', scopes: SCOPES },
          { taskCapability: false },
        ),
        code: -32021,
      },
      {
        event: taskEvent(
          'tools/call',
          {
            name: 'apptaskprobe_slow',
            arguments: { id: probe.id, options: {} },
          },
          { id: 'principal-a', scopes: SCOPES },
          {
            meta: {
              'io.modelcontextprotocol/clientCapabilities': {
                extensions: { 'io.modelcontextprotocol/tasks': {} },
              },
            },
          },
        ),
        code: -32602,
      },
      {
        event: taskEvent(
          'tools/call',
          {
            name: 'apptaskprobe_slow',
            arguments: { id: probe.id, options: {} },
          },
          { id: 'principal-a', scopes: SCOPES },
          { protocolVersionHeader: '2025-06-18' },
        ),
        code: -32020,
      },
    ];

    for (const { event, code } of requests) {
      const response = await handler(event);
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe(code);
    }
    const taskJobs = await db.query(
      'SELECT task_id FROM _smrt_jobs WHERE task_id IS NOT NULL',
    );
    expect(taskJobs.rows).toEqual([]);
  });

  it('accepts standard whitespace and Base64-encoded MCP task headers', async () => {
    ObjectRegistry.registerCollection('AppTaskProbe', AppTaskProbeCollection);
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['AppTaskProbe', 'SmrtJob', 'SmrtJobEvent', 'SmrtWorker'],
    });
    const collection = await AppTaskProbeCollection.create({ db });
    const probe = await collection.create({
      name: 'encoded header task probe',
    });
    const handler = mountMcpRoute(
      createMcpAppServer({
        smrtOptions: () => ({ db }),
        serverInfo: { name: 'app-task-test', version: '0.0.0' },
        allowedClassNames: ['AppTaskProbe'],
      }),
      {
        resolvePrincipal: (event) => event.locals?.principal as { id: string },
      },
    );
    const response = await handler(
      taskEvent(
        'tools/call',
        {
          name: 'apptaskprobe_slow',
          arguments: { id: probe.id, options: {} },
        },
        { id: 'principal-a', scopes: SCOPES },
        {
          mcpMethod: ' \ttools/call ',
          mcpName: ' =?base64?YXBwdGFza3Byb2JlX3Nsb3c=?= ',
        },
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      result: { resultType: 'task', status: 'working' },
    });
  });
});
