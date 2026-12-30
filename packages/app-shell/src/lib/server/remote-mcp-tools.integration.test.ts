import type { McpAppPrincipal } from '@happyvertical/smrt-app-mcp';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { POST as createRecord } from '../../routes/api/shell/records/[model]/+server.ts';
import { applyOwnBatch } from './approvals.ts';
import { runCommand } from './builder.ts';
import { changesState, flushChecks } from './changes.ts';
import { type CloudHarness, openCloudShell } from './cloud-test-support.ts';
import { getHost } from './host.ts';
import { type Principal, runAs } from './owner.ts';
import { REMOTE_MCP_SCOPE } from './remote-mcp-contract.ts';
import { createRemoteMcpServer } from './remote-mcp-tools.ts';

const origin = 'https://workspace.example.test';
let harness: CloudHarness;

function remote(owner: Principal): McpAppPrincipal {
  return {
    ...owner,
    kind: 'human',
    tenantBinding: 'direct',
    scopes: [REMOTE_MCP_SCOPE],
    identity: { issuer: origin, subject: owner.id, clientId: 'chat-fixture' },
  };
}

async function applyWaiting(owner: Principal) {
  await runAs(owner, changesState);
  await flushChecks();
  await runAs(owner, async () => applyOwnBatch((await changesState()).digest));
}

beforeAll(async () => {
  harness = await openCloudShell();
  const { a, b } = harness;
  await runAs(b, getHost);
  await runAs(a, () =>
    runCommand(
      {
        type: 'defineModel',
        name: 'Order',
        fields: { units: { type: 'integer' } },
      },
      a,
      'live',
    ),
  );
  await applyWaiting(a);
  await runAs(a, () =>
    runCommand(
      {
        type: 'defineReport',
        name: 'sales',
        definition: {
          label: 'Sales',
          spec: {
            version: 1,
            title: 'Sales',
            source: 'Order',
            dimensions: [],
            measures: [{ fn: 'sum', field: 'units', as: 'total' }],
            filters: [],
            having: [],
            sort: [],
            limit: 100,
            chart: { type: 'table' },
          },
        },
      },
      a,
      'live',
    ),
  );
  await applyWaiting(a);
});

afterAll(async () => {
  await harness?.close();
});

it('discovers granted tools and reads the current live report after a browser write', async () => {
  const { a, b } = harness;
  const aGrant = vi.fn(() => true);
  const server = createRemoteMcpServer(aGrant, origin, [
    'https://attachments.example.test',
  ]);
  const workspace = await server.callTool({
    name: 'get_workspace',
    principal: remote(a),
  });
  expect(workspace.structuredContent).toEqual({
    workspace: { name: expect.any(String), url: `${origin}/` },
    reports: [
      { reportId: 'sales', title: 'Sales', url: `${origin}/reports/sales` },
    ],
    reportsTruncated: false,
  });
  const freshRead = (owner: Principal) =>
    server.callTool({
      name: 'run_report',
      arguments: { reportId: 'sales' },
      principal: remote(owner),
    });
  const previous = await freshRead(a);
  expect(previous.isError).toBeUndefined();
  const url = new URL('/api/shell/records/Order', origin);
  const response = await runAs(a, async () =>
    createRecord({
      url,
      params: { model: 'Order' },
      request: new Request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ units: 27 }),
      }),
      locals: { user: { id: a.id }, tenantId: a.tenantId, permissions: [] },
    } as never),
  );
  expect(response.status).toBe(201);

  expect((await freshRead(a)).structuredContent).toMatchObject({
    reportId: 'sales',
    columns: [
      { id: 'total', label: expect.any(String), type: expect.any(String) },
    ],
    rows: [[27]],
    rowCount: 1,
    truncated: false,
  });
  expect(previous.structuredContent).not.toMatchObject({ rows: [[27]] });
  expect(await freshRead(b)).toMatchObject({
    isError: true,
    structuredContent: { code: 'report_unavailable' },
  });
  expect(aGrant).toHaveBeenCalledWith({
    tenantId: a.tenantId,
    userId: a.id,
    toolName: 'run_report',
  });
});

it('denies missing grants and scopes and rejects malformed or extra inputs', async () => {
  const { a, b } = harness;
  const grant = vi.fn(
    ({ toolName }: { toolName: string }) => toolName === 'get_workspace',
  );
  const principal = remote(a);
  const server = createRemoteMcpServer(grant, origin);

  expect(
    (await server.listTools({ principal })).map(({ name }) => name),
  ).toEqual(['get_workspace']);
  expect(
    await server.listTools({
      principal: { ...principal, tenantId: b.tenantId },
    }),
  ).toEqual([]);
  expect(
    await server.listTools({ principal: { ...principal, scopes: [] } }),
  ).toEqual([]);
  await expect(
    server.callTool({
      name: 'run_report',
      principal,
      arguments: { reportId: 'sales' },
    }),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    await server.callTool({ name: 'get_workspace', principal }),
  ).toMatchObject({
    structuredContent: { reports: [] },
  });

  const withoutOrigins = createRemoteMcpServer(() => true, origin);
  expect(
    (await withoutOrigins.listTools({ principal })).map(({ name }) => name),
  ).not.toContain('start_workbook_import');
  await expect(
    withoutOrigins.callTool({
      name: 'start_workbook_import',
      principal,
    }),
  ).rejects.toMatchObject({ status: 403 });

  const enabled = createRemoteMcpServer(() => true, origin, [
    'https://attachments.example.test',
  ]);
  for (const [name, args, code] of [
    ['get_workspace', { tenantId: b.tenantId }, 'invalid_arguments'],
    ['run_report', {}, 'invalid_arguments'],
    ['run_report', { reportId: '..' }, 'invalid_arguments'],
    ['get_import_review', {}, 'invalid_arguments'],
    ['revise_import', { importId: 'i', revision: 'r' }, 'invalid_arguments'],
    ['start_workbook_import', { file: { file_id: 'f' } }, 'invalid_file'],
  ] as const)
    expect(
      await enabled.callTool({ name, principal, arguments: args }),
    ).toMatchObject({
      isError: true,
      structuredContent: { code },
    });
});

it('refuses a workbook before download when the cloud import target is unavailable', async () => {
  const fetch = vi.fn(() => {
    throw new Error('Unexpected attachment transfer');
  });
  vi.stubGlobal('fetch', fetch);
  try {
    const server = createRemoteMcpServer(() => true, origin, [
      'https://attachments.example.test',
    ]);
    const result = await server.callTool({
      name: 'start_workbook_import',
      principal: remote(harness.a),
      arguments: {
        file: {
          file_id: 'fixture',
          download_url:
            'https://attachments.example.test/workbook?token=secret',
        },
      },
    });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { code: 'import_unavailable' },
    });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
