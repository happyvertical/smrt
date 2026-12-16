import {
  createOperationRestClient,
  createOperationSurface,
  createOperationWebMcpTools,
  type HostOperationDefinition,
  type OperationContext,
  parseOperationCommand,
} from '@happyvertical/smrt-core/operation-surface';
import { describe, expect, it, vi } from 'vitest';
import {
  createDefaultProjectTypeRegistry,
  createProjectTypeRegistry,
  JOB_PROJECT_TYPE,
  PROJECT_QUESTIONS_RECIPE_ID,
  type ProjectCapability,
  type ProjectTab,
  type ProjectType,
  type ProjectTypePermit,
  type ProjectTypeSelection,
} from '../project-types.js';
import { PROJECT_QUESTION_OPERATIONS } from '../questions/operations.js';

const allow = () => true;
const operation = {
  name: 'publish',
  permission: 'job.publish',
  description: 'Publish the job report.',
  tool: 'publish_job_report',
  effect: 'write',
  openWorld: false,
  idempotent: false,
  http: { method: 'POST', path: '/publish' },
  cli: { command: ['job-report', 'publish'] },
  inputSchema: { type: 'object', additionalProperties: false },
} as const satisfies HostOperationDefinition;
const reports = {
  key: 'job-reports',
  permission: 'job.read',
  tabs: [{ key: 'reports', label: 'Reports', permission: 'job.read' }],
  recipes: [{ id: 'jobs.reports', permission: 'job.recipe' }],
  operations: [operation],
} as const satisfies ProjectCapability;
const planning = { key: 'planning', permission: 'job.plan' };
const type = {
  key: 'dispatch',
  label: 'Dispatch',
  capabilities: ['planning', 'job-reports'],
} as const satisfies ProjectType;

describe('project type registry', () => {
  it('composes immutable metadata and evaluates each surface permission', async () => {
    const tab: { -readonly [Key in keyof ProjectTab]: ProjectTab[Key] } = {
      ...reports.tabs[0],
    };
    const declaredOperation = { name: 'publish', permission: 'job.publish' };
    const declaredType = { ...type, capabilities: ['planning', 'job-reports'] };
    const registry = createProjectTypeRegistry({
      capabilities: [
        planning,
        { ...reports, tabs: [tab], operations: [declaredOperation] },
      ],
      types: [declaredType],
    });
    tab.permission = 'job.publish';
    declaredOperation.permission = 'job.read';
    declaredType.capabilities.pop();

    const selection = {
      projectTypeKey: type.key,
      capabilityOverrides: { disable: ['planning'] },
    };
    const permit: ProjectTypePermit = async ({ permission }) =>
      permission === 'job.read';
    const result = await registry.resolve(selection, permit);
    expect(result).toEqual({
      projectType: { key: 'dispatch', label: 'Dispatch' },
      capabilities: [
        {
          key: 'job-reports',
          permission: 'job.read',
          tabs: reports.tabs,
          recipes: [],
          operations: [],
        },
      ],
    });
    expect(
      await registry.permitOperation(selection, reports.key, operation, permit),
    ).toBe(false);
    expect(
      await registry.permitOperation(
        selection,
        reports.key,
        declaredOperation,
        allow,
      ),
    ).toBe(false);
    expect(
      await registry.permitOperation(
        selection,
        reports.key,
        { name: 'unknown', permission: 'job.publish' },
        allow,
      ),
    ).toBe(false);
    expect(await registry.resolve(selection)).toMatchObject({
      capabilities: [],
    });
    const truthy = (() => 'yes') as unknown as ProjectTypePermit;
    expect(
      await registry.permitOperation(selection, reports.key, operation, truthy),
    ).toBe(false);
  });

  it.each([
    [
      { capabilities: [{ ...reports, key: 'Project:Class' }] },
      'invalid capability key',
    ],
    [{ capabilities: [reports, reports] }, 'duplicate capability key'],
    [
      { capabilities: [reports, { ...reports, key: 'other' }] },
      'duplicate tab key',
    ],
    [
      { capabilities: [reports, { ...reports, key: 'other', tabs: [] }] },
      'duplicate recipe ID',
    ],
    [
      { capabilities: [{ ...reports, operations: [operation, operation] }] },
      'duplicate operation name',
    ],
    [{ types: [type] }, 'unknown preset capability'],
    [
      {
        types: [{ ...type, capabilities: [planning.key, planning.key] }],
        capabilities: [planning],
      },
      'duplicate preset capability',
    ],
    [
      { types: [type, type], capabilities: [planning, reports] },
      'duplicate project type key',
    ],
  ] as const)('rejects invalid or ambiguous host declarations %#', (declarations, message) => {
    expect(() => createProjectTypeRegistry(declarations)).toThrow(message);
  });

  it('isolates host registries and scopes operation names to their capability', async () => {
    const registry = createProjectTypeRegistry({
      capabilities: [
        reports,
        {
          ...planning,
          operations: [{ name: 'publish', permission: 'job.plan' }],
        },
      ],
      types: [type],
    });
    const selection = { projectTypeKey: type.key };
    expect(
      await registry.permitOperation(selection, reports.key, operation, allow),
    ).toBe(true);
    expect(
      await registry.permitOperation(selection, planning.key, operation, allow),
    ).toBe(false);
    expect(() =>
      createProjectTypeRegistry().validateSelection(selection),
    ).toThrow('unknown project type key');
  });

  it.each([
    {
      projectTypeKey: 'future-type',
      capabilityOverrides: { enable: [reports.key] },
    },
    { projectTypeKey: '@app/work:Project' },
    { projectTypeKey: 'client' },
    { projectTypeKey: 42 },
    {
      projectTypeKey: type.key,
      capabilityOverrides: { enable: ['future-capability'] },
    },
    {
      projectTypeKey: type.key,
      capabilityOverrides: { disable: [reports.key], enable: [reports.key] },
    },
    {
      projectTypeKey: type.key,
      capabilityOverrides: { permission: 'job.publish' },
    },
    { projectTypeKey: type.key, capabilityOverrides: { enable: reports.key } },
    { projectTypeKey: type.key, capabilityOverrides: [] },
  ])('rejects the local write and renders the base for stored input %#', async (selection) => {
    const registry = createProjectTypeRegistry({
      capabilities: [planning, reports],
      types: [type],
    });
    expect(() => registry.validateSelection(selection)).toThrow(TypeError);
    const permit = vi.fn(allow);
    expect(await registry.resolve(selection, permit)).toEqual({
      projectType: null,
      capabilities: [],
    });
    expect(
      await registry.permitOperation(selection, reports.key, operation, permit),
    ).toBe(false);
    expect(permit).not.toHaveBeenCalled();
  });

  it('accepts registered local keys, nullable fields, and independent base overrides', async () => {
    const registry = createProjectTypeRegistry({
      capabilities: [planning, reports],
      types: [type],
    });
    expect(registry.validateSelection({})).toEqual({
      projectTypeKey: null,
      capabilityOverrides: null,
    });
    expect(
      registry.validateSelection({
        projectTypeKey: type.key,
        capabilityOverrides: { enable: [reports.key], disable: [planning.key] },
      }),
    ).toEqual({
      projectTypeKey: type.key,
      capabilityOverrides: { enable: [reports.key], disable: [planning.key] },
    });
    expect(await registry.resolve({}, allow)).toEqual({
      projectType: null,
      capabilities: [],
    });
    const selection = { capabilityOverrides: { enable: [reports.key] } };
    expect((await registry.resolve(selection, allow)).capabilities[0].key).toBe(
      reports.key,
    );
    expect(
      await registry.permitOperation(selection, reports.key, operation, allow),
    ).toBe(true);
    expect(
      await registry.permitOperation(
        selection,
        reports.key,
        operation,
        () => false,
      ),
    ).toBe(false);
  });

  it('includes the trades-neutral job preset and reuses the questions recipe and permissions', async () => {
    const registry = createDefaultProjectTypeRegistry({
      capabilities: [reports, planning],
      types: [
        {
          ...type,
          capabilities: [
            ...JOB_PROJECT_TYPE.capabilities,
            ...type.capabilities,
          ],
        },
      ],
    });
    const result = await registry.resolve({ projectTypeKey: type.key }, allow);
    expect(result.capabilities.map(({ key }) => key)).toEqual([
      'questions',
      'work-orders',
      'materials',
      'supplier-rfqs',
      'time',
      'job-costing',
      reports.key,
      planning.key,
    ]);
    expect(result.capabilities[0].recipes).toEqual([
      { id: PROJECT_QUESTIONS_RECIPE_ID, permission: 'projectquestions.list' },
    ]);
    expect(result.capabilities[0].operations).toEqual(
      PROJECT_QUESTION_OPERATIONS.map(({ name, permission }) => ({
        name,
        permission,
      })),
    );
    expect(
      registry.validateSelection({ projectTypeKey: 'job' }).projectTypeKey,
    ).toBe('job');
  });
});

describe.each(['Work', 'SMRT cookbook'])('%s operation host', (host) => {
  it('uses the current actor and project authorization on every transport', async () => {
    const registry =
      host === 'Work'
        ? createProjectTypeRegistry({
            capabilities: [reports],
            types: [{ ...type, capabilities: [] }],
          })
        : createDefaultProjectTypeRegistry({ capabilities: [reports] });
    const project = {
      id: 'customer-job',
      tenantId: 'tenant-a',
      ownerId: 'owner',
      projectTypeKey: host === 'Work' ? type.key : JOB_PROJECT_TYPE.key,
      capabilityOverrides: { enable: [reports.key] },
    };
    let selection: ProjectTypeSelection = project;
    let context: OperationContext = {
      tenantId: project.tenantId,
      actor: { type: 'user', id: project.ownerId },
    };
    let canPublish = true;
    const authorize =
      (actor: OperationContext): ProjectTypePermit =>
      ({ permission }) =>
        actor.tenantId === project.tenantId &&
        actor.actor.id === project.ownerId &&
        (permission !== operation.permission || canPublish);
    const run = vi.fn(async () => ({ projectId: project.id }));
    const surface = createOperationSurface({
      operations: [operation],
      run,
      permit: ({ operation, context }) =>
        registry.permitOperation(
          selection,
          reports.key,
          operation,
          authorize(context),
        ),
    });
    const client = createOperationRestClient([operation], {
      basePath: 'https://example.test/project',
      fetch: async (url, init) =>
        surface.rest(new Request(url, init), { path: '/publish', context }),
    });
    const [mcp] = surface.mcpTools({ context: () => context });
    const [webMcp] = createOperationWebMcpTools([operation], {
      call: client,
      confirm: allow,
    });
    const calls = [
      () => client('publish'),
      () =>
        mcp.handler({
          arguments: {},
          principal: { tenantId: context.tenantId },
        }),
      async () => {
        const command = await parseOperationCommand([operation], ['publish']);
        return surface.invoke(command.operation.name, context, command.input);
      },
      () => webMcp.execute({}),
    ];
    for (const call of calls) {
      await call();
      expect(run).toHaveBeenLastCalledWith('publish', context, {});
    }
    expect(run).toHaveBeenCalledTimes(calls.length);

    for (const deniedContext of [
      { ...context, actor: { type: 'user', id: 'other-user' } },
      { ...context, tenantId: 'tenant-b' },
    ] as const) {
      context = deniedContext;
      for (const call of calls)
        await expect(call()).rejects.toMatchObject({ code: 'forbidden' });
    }
    context = {
      tenantId: project.tenantId,
      actor: { type: 'user', id: project.ownerId },
    };
    canPublish = false;
    const visible = await registry.resolve(project, authorize(context));
    expect(
      visible.capabilities.find(({ key }) => key === reports.key),
    ).toMatchObject({ tabs: reports.tabs, operations: [] });
    for (const call of calls)
      await expect(call()).rejects.toMatchObject({ code: 'forbidden' });
    canPublish = true;
    selection = { ...project, capabilityOverrides: { disable: [reports.key] } };
    for (const call of calls)
      await expect(call()).rejects.toMatchObject({ code: 'forbidden' });
    selection = { ...project, projectTypeKey: 'unknown' };
    for (const call of calls)
      await expect(call()).rejects.toMatchObject({ code: 'forbidden' });
    expect(run).toHaveBeenCalledTimes(calls.length);
  });
});
