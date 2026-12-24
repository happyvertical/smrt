// Only network responses are fake. Session storage, owner discovery,
// preferences and the fenced job all run for real.
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSmrtSvelteKitRuntime,
  type SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import { resolveApplicationRuntime } from '@happyvertical/smrt-config';
import { getAiRun, getRunTrajectory } from '@happyvertical/smrt-core';
import type { TaskRunner } from '@happyvertical/smrt-jobs';
import {
  createSheet,
  createWorkbook,
  getSpreadsheets,
} from '@happyvertical/spreadsheets';
import { afterEach, expect, it, vi } from 'vitest';
import {
  businessBytes,
  businessWorkbook,
} from '../../../test-support/import-workbook.ts';
import type {
  WorkbookBindings,
  WorkbookIntent,
} from '../../engine/workbook-intent.ts';
import { hostOwner } from '../../test/engine-principal.ts';
import { AppImportCollection } from '../objects/AppImport.ts';
import {
  asSettingsOwner,
  assistantSettings,
  configureAgentCli,
} from './agent-cli/service.ts';
import { applyOwnBatch } from './approvals.ts';
import { changesState, flushChecks } from './changes.ts';
import { chatgptConnection, setChatGPTConnection } from './chatgpt.ts';
import { configureShell, getDraftSlot, getHost, resetShell } from './host.ts';
import { createShellImportService } from './import-workflow.ts';
import { installShellInference, resetShellInference } from './inference.ts';
import { runAs } from './owner.ts';
import { prepareShellSchema } from './schema.ts';
import './registry.ts';

const binding = vi.hoisted(() => ({
  runtime: undefined as SmrtSvelteKitRuntime | undefined,
}));
// Bind the shell to an actual isolated local runtime, not a credential fake.
vi.mock('./smrt.ts', () => ({
  get runtime() {
    return binding.runtime;
  },
}));
let root: string;
let service: ReturnType<typeof createShellImportService> | undefined;
let runner: TaskRunner | undefined;
afterEach(async () => {
  await runner?.stop();
  service?.dispose();
  runner = undefined;
  service = undefined;
  setChatGPTConnection(undefined);
  configureAgentCli(null);
  resetShellInference();
  await resetShell();
  await (await binding.runtime?.localRuntime())?.db.close?.();
  binding.runtime = undefined;
  vi.unstubAllGlobals();
  if (root) rmSync(root, { recursive: true, force: true });
});

async function setup(
  engine: 'codex' | 'claude-code' | 'chatgpt',
  allowLegacyPlans = true,
) {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'import-job-engines-')));
  const sourceRoot = join(root, 'source');
  mkdirSync(sourceRoot);
  writeFileSync(
    join(sourceRoot, 'package.json'),
    JSON.stringify({ name: '@test/import-job' }),
  );
  const runtime = createSmrtSvelteKitRuntime({
    sourceRoot,
    dataDirectory: join(root, 'data'),
    runtime: resolveApplicationRuntime({ profile: 'local' }),
    env: { NODE_ENV: 'development' },
    backgroundJobs: true,
    prepareDatabase: async (db) => {
      await prepareShellSchema(db);
    },
  });
  binding.runtime = runtime;
  await runtime.init();
  const local = await runtime.localRuntime();
  const invitation = await local.rotateBootstrapInvitation();
  const claim = await local.claimOwner({
    token: invitation.token,
    name: 'Owner',
    email: 'owner@example.test',
  });
  const owner = { id: claim.userId, tenantId: claim.tenantId };
  configureShell({
    db: async () => local.db,
    dataRoot: async () => local.paths.root,
    secretMasterKey: () => runtime.secretMasterKey(),
  });
  installShellInference();
  await asSettingsOwner(owner, () => assistantSettings().write({ engine }));
  service = createShellImportService({
    db: local.db,
    root: local.paths.root,
    ...(allowLegacyPlans ? { allowLegacyPlans: true } : {}),
  });
  runner = await local.createEmbeddedJobRunner({
    claimFencing: true,
    concurrency: 1,
    pollInterval: 10,
    retention: false,
  });
  return { owner, local, service, runner };
}

it.each([
  'codex',
  'claude-code',
] as const)('refuses a %s workbook before reading it or minting a tool token', async (engine) => {
  const { owner, local, service } = await setup(engine);
  const request = new Request('http://127.0.0.1:2/api/shell/import', {
    method: 'POST',
    body: (await businessBytes()) as BodyInit,
  });
  await expect(service.start(owner, request)).rejects.toThrow(/without tools/);
  expect(request.bodyUsed).toBe(false);
  expect(
    (await local.db.query('SELECT holder FROM _smrt_local_mcp_tokens')).rows,
  ).toEqual([]);
  expect(await service.current(owner)).toBeNull();
});

async function approvedUpload(
  service: ReturnType<typeof createShellImportService>,
  owner: Parameters<typeof service.start>[0],
  bytes: BodyInit,
) {
  const upload = (consent?: string) =>
    new Request('http://127.0.0.1:2/api/shell/import', {
      method: 'POST',
      headers: consent ? { 'x-workbook-consent': consent } : {},
      body: bytes,
    });
  const challenge = await service
    .start(owner, upload())
    .catch((error) => error);
  expect(challenge).toMatchObject({ status: 428, token: expect.any(String) });
  return service.start(owner, upload(challenge.token));
}

const model = 'gpt-6-astra';
const fixtureToken = 'fixture-access-token';

function fakeChatGPT(respond: (prompt: string) => unknown | Promise<unknown>) {
  const modelRequests: Request[] = [];
  const turns: Record<string, unknown>[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const request = new Request(url, init);
    expect(request.headers.get('authorization')).toBe(`Bearer ${fixtureToken}`);
    if (
      request.method === 'GET' &&
      request.url === 'https://api.openai.com/v1/models'
    ) {
      modelRequests.push(request);
      return Response.json({
        models: [{ slug: model, display_name: 'Best', visibility: 'list' }],
      });
    }
    if (
      request.method !== 'POST' ||
      request.url !== 'https://api.openai.com/v1/responses'
    )
      throw new Error(
        `Unexpected ChatGPT request: ${request.method} ${request.url}`,
      );
    expect(request.headers.get('accept')).toBe('text/event-stream');
    const body = await request.json();
    turns.push(body);
    expect(body).toEqual({
      model,
      input: expect.any(Array),
      stream: true,
      store: false,
    });
    const prompt = body.input
      .map(({ content }: { content: string }) => content)
      .join('\n');
    const answer = await respond(prompt);
    if (answer instanceof Response) return answer;
    const events = [
      { type: 'response.output_text.delta', delta: JSON.stringify(answer) },
      { type: 'response.completed', response: { model } },
    ];
    return new Response(
      events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, modelRequests, turns };
}

it('resolves ChatGPT sign-in from the data root without an HTTP request', async () => {
  const { fetch } = fakeChatGPT(() => {
    throw new Error('A signed-out owner cannot call ChatGPT');
  });
  const { owner } = await setup('chatgpt');
  // The real SDK session manager reads the absent private credential file.
  expect(await (await chatgptConnection()).status()).toMatchObject({
    signedIn: false,
  });
  await expect(
    service!.start(
      owner,
      new Request('http://127.0.0.1:2/api/shell/import', {
        method: 'POST',
        body: (await businessBytes()) as BodyInit,
      }),
    ),
  ).rejects.toThrow(/Sign in with ChatGPT/);
  expect(fetch).not.toHaveBeenCalled();
});

function seedChatGPTSession(dataRoot: string) {
  // Seed the SDK's on-disk session fixture, never the person's real sign-in.
  const credentials = join(dataRoot, 'chatgpt');
  mkdirSync(credentials, { mode: 0o700 });
  writeFileSync(
    join(credentials, 'chatgpt.json'),
    JSON.stringify({
      hostId: 'test-host',
      sessions: [
        {
          clientId: 'test-client',
          hostId: 'test-host',
          subject: 'test-owner',
          accessToken: fixtureToken,
          refreshToken: 'fixture-refresh-token',
          idToken: 'fixture-id-token',
          scopes: ['openid', 'chatgpt.tokens.use.direct'],
          expiresAt: Date.now() + 3_600_000,
        },
      ],
    }),
    { mode: 0o600 },
  );
}

it('keeps the signed-in ChatGPT legacy import working on the native SDK', async () => {
  const { owner, local } = await setup('chatgpt');
  seedChatGPTSession(local.paths.root);
  const { turns } = fakeChatGPT(() => businessWorkbook().plan);
  const run = await approvedUpload(
    service!,
    owner,
    (await businessBytes()) as BodyInit,
  );
  await runner!.start();
  for (let i = 0; i < 1000; i++) {
    if ((await service!.current(owner))?.state !== 'running') break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(await service!.current(owner)).toMatchObject({
    state: 'done',
    status: 'review',
  });
  expect(turns).toHaveLength(1);
  const handoff = (await getRunTrajectory(local.db, run.id))!.entries.find(
    ({ event }) => event?.type === 'handoff',
  )!.event!;
  expect(
    (
      await local.db.query(
        'SELECT provider, total_tokens FROM _smrt_ai_usage WHERE run_id = ?',
        handoff.childRunId!,
      )
    ).rows,
  ).toEqual([{ provider: 'chatgpt', total_tokens: null }]);
});

const intent: WorkbookIntent = {
  version: 1,
  goal: 'Track upkeep for each asset',
  activities: [
    {
      label: 'Read the maintenance log',
      status: 'observed',
      evidence: [{ region: 'r2' }],
    },
  ],
  questions: [],
  regions: [
    { region: 'r1', role: 'primary', visibility: 'visible' },
    { region: 'r2', role: 'related', visibility: 'visible' },
  ],
  tasks: [
    {
      key: 'add_upkeep',
      label: 'Add upkeep',
      kind: 'related',
      region: 'r2',
      parent: 'r1',
    },
  ],
  sales: null,
  history: null,
};
const bindings: WorkbookBindings = {
  version: 1,
  lookups: [{ region: 'r1', column: 'r1c2' }],
  links: [
    {
      fromRegion: 'r2',
      fromColumn: 'r2c1',
      toRegion: 'r1',
      toColumn: 'r1c2',
    },
  ],
  sales: null,
  history: null,
};

async function upkeepWorkbook() {
  function sheet(name: string, rows: string[][]) {
    const result = createSheet(name);
    for (const [row, values] of rows.entries()) {
      for (const [column, value] of values.entries()) {
        result.cells.set(row + 1, column + 1, { type: 'text', value });
      }
    }
    return result;
  }
  const workbook = createWorkbook([
    // Both asset identifiers match all log rows. Their assignments differ.
    sheet('Assets', [
      ['Name', 'Asset ID', 'Dispatch ID'],
      ['Lathe', 'A-01', 'A-02'],
      ['Press', 'A-02', 'A-01'],
    ]),
    sheet('Maintenance', [
      ['Asset identifier', 'Action'],
      ['A-01', 'Tune'],
      ['A-02', 'Inspect'],
      ['A-01', 'Clean'],
    ]),
  ]);
  return (await getSpreadsheets({ type: 'xlsx' })).write(workbook);
}

it.each([
  'success',
  'revoked',
] as const)('runs the staged ChatGPT product path with a %s binding response', async (outcome) => {
  const { owner, local, service, runner } = await setup('chatgpt', false);
  seedChatGPTSession(local.paths.root);
  const prompts: string[] = [];
  const { modelRequests } = fakeChatGPT(async (prompt) => {
    prompts.push(prompt);
    if (prompt.includes('Design an app that helps the owner work'))
      return intent;
    expect(prompt).toContain('Choose only the workbook bindings');
    expect(prompt).toContain(intent.goal);
    expect(prompt).toContain('"toColumn":"r1c2"');
    expect(prompt).toContain('"toColumn":"r1c3"');
    const [row] = await (
      await AppImportCollection.create({ db: local.db })
    ).list();
    expect(JSON.parse(row.detail).acceptedIntent).toMatchObject({
      ownerId: owner.id,
      tenantId: owner.tenantId,
      runId: row.runId,
      revision: expect.any(String),
      sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      catalogDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      intent,
    });
    if (outcome === 'revoked')
      return Response.json(
        {
          error: {
            code: 'subscription_sharing_invalid_user',
            message: fixtureToken,
          },
        },
        { status: 401 },
      );
    return bindings;
  });
  const run = await approvedUpload(
    service,
    owner,
    (await upkeepWorkbook()) as BodyInit,
  );
  await runner.start();
  const current = await vi.waitFor(
    async () => {
      const state = await service.current(owner);
      expect(state?.status).toBe(outcome === 'success' ? 'review' : 'failed');
      return state;
    },
    { timeout: 30_000 },
  );
  expect(modelRequests).toHaveLength(1);
  expect(prompts).toEqual([
    expect.stringContaining('Design an app that helps the owner work'),
    expect.stringContaining('Choose only the workbook bindings'),
  ]);
  expect(await getAiRun(local.db, run.id)).toMatchObject({
    definitionKey: 'app-shell.import.v2',
    status: outcome === 'success' ? 'done' : 'failed',
    ...(outcome === 'success' ? { inclusiveCalls: 2 } : {}),
  });
  expect(Object.keys((await getHost()).describe().models)).toEqual([]);
  if (outcome === 'revoked') {
    expect(current).toMatchObject({
      reason: 'engine',
      noteReason: 'engine_auth',
    });
    expect(current?.proof).toBeUndefined();
    expect(JSON.stringify(current)).not.toContain(fixtureToken);
    expect(await getDraftSlot()).toBeNull();
    return;
  }
  expect(current).toMatchObject({
    plannerVersion: 2,
    design: { design: { goal: intent.goal } },
    proof: { ok: true, loaded: { assets: 2, maintenance: 3 } },
    plan: {
      tables: expect.arrayContaining([
        expect.objectContaining({ key: 'assets', lookupKey: ['asset_id'] }),
      ]),
    },
  });
  expect(
    (
      await local.db.query(
        'SELECT provider, model, prompt_key FROM _smrt_ai_usage WHERE tenant_id = ? AND class_name = ? ORDER BY prompt_key',
        owner.tenantId,
        'AppShellImport',
      )
    ).rows,
  ).toEqual([
    { provider: 'chatgpt', model, prompt_key: 'app-shell.import.bindings' },
    { provider: 'chatgpt', model, prompt_key: 'app-shell.import.design' },
  ]);
  await runAs(owner, () => changesState());
  await flushChecks();
  await runAs(owner, async () => {
    const { digest } = await changesState();
    expect(digest).toBeTruthy();
    await expect(applyOwnBatch(digest)).resolves.toMatchObject({
      status: 'approved',
    });
  });
  const live = await getHost();
  expect(await live.countRows(hostOwner(live), 'Assets')).toBe(2);
  expect(await live.countRows(hostOwner(live), 'Maintenance')).toBe(3);
});
