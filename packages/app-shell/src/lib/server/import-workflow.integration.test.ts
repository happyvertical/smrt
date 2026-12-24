import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type ChatOptions,
  RateLimitError,
  type UsageEvent,
} from '@happyvertical/ai';
import { AssistantTurnUserError } from '@happyvertical/smrt-chat';
import {
  config,
  createTrackedAiClient,
  getAiRun,
  getInferenceResolver,
  getRunTrajectory,
  type InferenceResolver,
  openAiRun,
  readAiRunCheckpoint,
  saveAiRunCheckpoint,
  setInferenceResolver,
  transitionAiRun,
} from '@happyvertical/smrt-core';
import type { ChatGPTPlanConnection } from '@happyvertical/smrt-inference/server';
import {
  SmrtJobCollection,
  SmrtWorkerCollection,
  TaskRunner,
  unregisterLiveWorker,
} from '@happyvertical/smrt-jobs';
import type {
  ImportPlan,
  PlanField,
} from '@happyvertical/smrt-spreadsheets/import';
import * as spreadsheetImport from '@happyvertical/smrt-spreadsheets/import';
import { isWorkflowCheckpointState } from '@happyvertical/smrt-workflows';
import {
  createSheet,
  createWorkbook,
  getSpreadsheets,
} from '@happyvertical/spreadsheets';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  businessBytes,
  businessWorkbook,
  realisticBusinessWorkbook,
} from '../../../test-support/import-workbook.ts';
import { getBusinessSettings } from '../../engine/business-settings.ts';
import { AppHost } from '../../engine/host.ts';
import {
  importFieldName,
  importModelName,
} from '../../engine/import-target.ts';
import type { WorkbookDesign } from '../../engine/workbook-design.ts';
import { hostOwner } from '../../test/engine-principal.ts';
import { AppApprovedImportCollection } from '../objects/AppApprovedImport.ts';
import { AppDraftCollection } from '../objects/AppDraft.ts';
import { AppImport, AppImportCollection } from '../objects/AppImport.ts';
import type { ImportState } from '../ui/import.ts';
import { asSettingsOwner, assistantSettings } from './agent-cli/service.ts';
import { applyOwnBatch, decideApproval } from './approvals.ts';
import { verifyApprovedWorkbookEtl } from './approved-import.ts';
import { runCommand } from './builder.ts';
import {
  changesState,
  configureChecks,
  finishOnboarding,
  flushChecks,
  removeChangeCard,
  requestApply,
  restoreChangeCard,
} from './changes.ts';
import { CHATGPT_ASSISTANT_CLASS, setChatGPTConnection } from './chatgpt.ts';
import {
  discardIfUnused,
  discardNow,
  draftInfo,
  previewDraft,
  startDraft,
} from './drafts.ts';
import { subscribe } from './events.ts';
import {
  closeHost,
  configureShell,
  getDraftSlot,
  getHost,
  hostFor,
} from './host.ts';
import { stageWorkbookRefresh } from './import-refresh.ts';
import { IMPORT_MAX_BYTES, importSettings } from './import-settings.ts';
import {
  createShellImportService,
  readUpload,
  workbookFacts,
} from './import-workflow.ts';
import { installShellInference } from './inference.ts';
import { runAs } from './owner.ts';
import { openShell, type ShellHarness } from './test-support.ts';

// Workbook seeding tests take ~1 minute quiet and exceeded 180 s on loaded CI shards.
const SEEDING_TEST_TIMEOUT_MS = 300_000;

const providerSend = vi.hoisted(() => vi.fn());
vi.mock('@happyvertical/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@happyvertical/ai')>()),
  getAI: async (options: Record<string, unknown>) => ({
    async chat(_messages: unknown, request: Record<string, unknown>) {
      return providerSend(options, request, _messages);
    },
  }),
}));

let h: ShellHarness;
let service: ReturnType<typeof createShellImportService>;
let runners: TaskRunner[];
let answer: (index: number) => unknown | Promise<unknown>;
let calls: number;
let texts: string[];
let testEngine: 'api' | 'codex';
let offeredTools: unknown[][];
let release: (() => void) | undefined;
let stopWaking: () => void;
let originalResolver: ReturnType<typeof getInferenceResolver>;
const request = async (bad = false, badCache = false) =>
  new Request('http://shell/api/shell/import', {
    method: 'POST',
    body: (await businessBytes(bad, badCache)) as BodyInit,
  });
// The two full-lifecycle tests below (load, exact checks, rebuilds, Apply) pass a
// 180s timeout: a chain of engine rebuilds, seconds each on a loaded host.
// Measured 45s at host load ~33 and 52s on a CI runner (the Apply test); the
// Remove/Put back test hit the 60s default on CI three times. 3x headroom.
//
// `until` waits on what actually moves an import, not on a budget of polls
// (#5542: the old 1000 x 10 ms budget ran out under host load while the work
// was still progressing, and its polling competed with that work). It
// re-checks when a test runner emits any event (a job started, progressed,
// completed, failed, ...), when the shell publishes an event, when an import
// row is saved, and when work reaches a test gate. The test's own timeout bounds the
// wait. A slow re-check covers a transition no signal follows, such as a
// stopped runner's late return releasing its job slot.
const RECHECK_MS = 250;
let wakes = 0;
const sleepers = new Set<() => void>();
function wake() {
  wakes += 1;
  for (const sleeper of [...sleepers]) sleeper();
}
function nextWake() {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      sleepers.delete(done);
      resolve();
    };
    const timer = setTimeout(done, RECHECK_MS);
    sleepers.add(done);
  });
}
async function until(check: () => Promise<boolean>) {
  for (;;) {
    const seen = wakes;
    if (await check()) return;
    if (wakes === seen) await nextWake();
  }
}
/** Hold the caller until the test calls `release`; reaching the gate wakes `until`. */
const hold = () =>
  new Promise<void>((resolve) => {
    release = resolve;
    wake();
  });
const install = (
  workflow: 'legacy' | 'legacy-design' | 'staged' = 'legacy',
  ready = async () => {},
) =>
  createShellImportService({
    db: h.db,
    root: h.dir,
    allowLegacyPlans: workflow === 'legacy' ? true : undefined,
    useLegacyDesignWorkflow: workflow === 'legacy-design' ? true : undefined,
    ready,
    assistant: {
      engine: async () => testEngine,
      driver: {
        async run(context, callbacks) {
          offeredTools.push([...context.tools, ...context.extraTools]);
          expect(context.principal.allowedTools).toEqual([]);
          texts.push(context.systemPrompt);
          const output = await answer(calls++);
          callbacks.done({
            text: JSON.stringify(output),
            execution: {
              engine: 'codex',
              toolCalls: 0,
              durationMs: 1,
              tokens: 10,
              inputTokens: 5,
              outputTokens: 5,
            },
          });
        },
      },
    },
    tracked: (owner) =>
      createTrackedAiClient({
        db: h.db,
        tenantId: owner.tenantId,
        ai: {
          embed: async () => [],
          chat: async (messages: { content: string }[]) => {
            texts.push(messages.map((message) => message.content).join('\n'));
            const output = await answer(calls++);
            return {
              content: JSON.stringify(output),
              model: 'scripted',
              usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 },
            };
          },
        } as never,
      }),
  });
async function worker(extra: ConstructorParameters<typeof TaskRunner>[0] = {}) {
  const runner = new TaskRunner({
    claimFencing: true,
    concurrency: 1,
    pollInterval: 10,
    cancelPollInterval: 10,
    retention: false,
    ...extra,
  });
  for (const event of [
    'job:started',
    'job:progress',
    'job:event',
    'job:completed',
    'job:retrying',
    'job:failed',
    'job:unclaimed',
    'runner:error',
    'runner:stopped',
  ])
    runner.on(event, wake);
  runners.push(runner);
  await runner.initialize(h.db);
  await runner.start();
  return runner;
}
async function end() {
  await until(async () =>
    ['done', 'failed', 'cancelled', 'stopped', 'clarification'].includes(
      (await service.current(h.owner))?.state ?? '',
    ),
  );
  return (await service.current(h.owner))!;
}
beforeEach(async () => {
  originalResolver = getInferenceResolver();
  providerSend.mockReset();
  h = await openShell();
  runners = [];
  calls = 0;
  testEngine = 'api';
  offeredTools = [];
  texts = [];
  release = undefined;
  answer = () => businessWorkbook().plan;
  stopWaking = subscribe(wake);
  const save = AppImport.prototype.save;
  vi.spyOn(AppImport.prototype, 'save').mockImplementation(async function (
    this: AppImport,
    ...args: Parameters<AppImport['save']>
  ) {
    try {
      return await save.apply(this, args);
    } finally {
      wake();
    }
  });
  service = install();
});
afterEach(async () => {
  stopWaking();
  release?.();
  for (const runner of runners) await runner.stop();
  service.dispose();
  config({ usage: { enabled: true, persist: true } });
  setChatGPTConnection(undefined);
  setInferenceResolver(originalResolver);
  await h.close();
  vi.restoreAllMocks();
});

function sourceSheet(
  name: string,
  rows: (string | number)[][],
  start = { row: 1, col: 1 },
) {
  const sheet = createSheet(name);
  for (const [row, values] of rows.entries()) {
    for (const [col, value] of values.entries())
      sheet.cells.set(row + start.row, col + start.col, {
        value,
        type: typeof value === 'string' ? 'text' : 'number',
      });
  }
  return sheet;
}

async function proposeWorkbook(
  name: string,
  workbook: ReturnType<typeof createWorkbook>,
  reply: unknown,
) {
  const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(workbook);
  answer = () => reply;
  await service.start(
    h.owner,
    new Request('http://shell/api/shell/import', {
      method: 'POST',
      headers: { 'x-file-name': name },
      body: bytes as BodyInit,
    }),
  );
  await worker();
  return { current: await end(), bytes };
}

function stockAndRevenueFixture(
  reordered: boolean,
  duplicateKey = false,
  wrongTotals = false,
) {
  const rearrange = (rows: (string | number)[][]) =>
    reordered ? rows.map((row) => [...row].reverse()) : rows;
  const stock = sourceSheet(
    'Snapshot',
    rearrange([
      ['Product ID', 'Product', 'Stock on Hand'],
      ['A', 'Alfalfa', 10],
      [duplicateKey ? 'A' : 'B', 'Barley', 6],
    ]),
  );
  const history = sourceSheet(
    'Activity',
    rearrange([
      ['Product ID', 'Quantity', 'Unit Price', 'Line Total'],
      ['A', 2, 5, wrongTotals ? 11 : 10],
      ['B', 1, 8, wrongTotals ? 7 : 8],
      ['A', 1, 5, 5],
    ]),
  );
  const stockCol = (col: number) => (reordered ? 4 - col : col);
  const historyCol = (col: number) => (reordered ? 5 - col : col);
  const money = { currency: 'USD', scale: 2 };
  const stockFields: PlanField[] = [
    {
      key: 'code',
      label: 'Product ID',
      type: 'text',
      required: true,
      column: stockCol(1),
    },
    {
      key: 'display',
      label: 'Product',
      type: 'text',
      required: true,
      column: stockCol(2),
    },
    {
      key: 'opening',
      label: 'Stock on Hand',
      type: 'integer',
      required: true,
      column: stockCol(3),
    },
  ];
  const historyFields: PlanField[] = [
    {
      key: 'item',
      label: 'Product',
      type: 'reference',
      required: true,
      reference: { table: 'items', by: ['code'], columns: [historyCol(1)] },
    },
    {
      key: 'quantity',
      label: 'Quantity',
      type: 'integer',
      required: true,
      column: historyCol(2),
    },
    {
      key: 'price',
      label: 'Unit Price',
      type: 'money',
      required: true,
      column: historyCol(3),
      money,
    },
    {
      key: 'total',
      label: 'Line Total',
      type: 'money',
      required: true,
      column: historyCol(4),
      money,
    },
  ];
  // Exercise both a saved source total and a generated report amount. In the
  // reordered variant we still preserve the workbook amount as its own field.
  const plan: ImportPlan = {
    version: 1,
    tables: [
      {
        key: 'archive',
        label: 'Historical lines',
        source: { sheet: history.name, range: 'A1:D4', headerRow: 1 },
        fields: historyFields,
      },
      {
        key: 'items',
        label: 'Stocked products',
        source: { sheet: stock.name, range: 'A1:C3', headerRow: 1 },
        fields: stockFields,
        titleField: 'display',
        lookupKey: ['code'],
      },
    ],
  };
  return {
    workbook: createWorkbook(reordered ? [history, stock] : [stock, history]),
    reply: {
      ...plan,
      proposal: {
        kind: 'salesAndStock',
        stock: { table: 'items', onHand: 'opening' },
        history: {
          table: 'archive',
          product: 'item',
          quantity: 'quantity',
          unitPrice: 'price',
          ...(reordered ? {} : { total: 'total' }),
        },
      },
    },
  };
}

it.each([
  false,
  true,
])('proves stock and historical sales independently before owner review (reordered %s)', {
  timeout: 120_000,
}, async (reordered) => {
  const { workbook, reply } = stockAndRevenueFixture(reordered);
  const { current, bytes } = await proposeWorkbook(
    reordered ? 'data.xlsx' : 'farm.xlsx',
    workbook,
    reply,
  );
  expect(current).toMatchObject({
    state: 'done',
    status: 'review',
    proof: { ok: true, loaded: { items: 2, archive: 3 } },
    proposal: {
      kind: 'salesAndStock',
      stock: { rows: 2 },
      history: { rows: 3, revenue: 2300 },
      saleModel: 'Sale',
      lineModel: 'SaleLine',
    },
  });
  expect(current.plan?.tables).toHaveLength(2);
  const draft = await hostFor('draft');
  const caller = hostOwner(draft);
  const stock = await draft.list(caller, 'Items');
  expect(
    Object.fromEntries(stock.map((item) => [item.code, item.opening])),
  ).toEqual({ A: 10, B: 6 });
  expect(await draft.list(caller, 'Sale')).toHaveLength(0);
  expect(await draft.list(caller, 'SaleLine')).toHaveLength(0);
  expect(await draft.runReport(caller, 'historicalRevenue')).toMatchObject({
    rows: [{ revenue: 2300 }],
  });
  expect(Object.keys((await getHost()).describe().models)).toEqual([]);
  const rows = await runAs(h.owner, async () =>
    (await AppImportCollection.create({ db: h.db })).list(),
  );
  const { sourceDigest, sourceSchemas, proposal } = JSON.parse(rows[0].detail);
  expect(sourceDigest).toBe(createHash('sha256').update(bytes).digest('hex'));
  expect(Object.keys(sourceSchemas).sort()).toEqual(['archive', 'items']);
  expect(proposal.recipeRefs.map(({ id }: { id: string }) => id)).toEqual([
    'products.simple',
    'inventory.stock',
    'commerce.sales',
  ]);
  expect(current).not.toHaveProperty('sourceDigest');
  expect(current.proposal).not.toHaveProperty('recipeRefs');
  if (!reordered) {
    await runAs(h.owner, () => changesState());
    await flushChecks();
    const waiting = await runAs(h.owner, () => changesState());
    expect(waiting.canApply).toBe(true);
    expect(
      await runAs(h.owner, () => applyOwnBatch(waiting.digest)),
    ).toMatchObject({
      status: 'approved',
    });
    const live = await getHost();
    const owner = hostOwner(live);
    const products = Object.fromEntries(
      (await live.list(owner, 'Items')).map((item) => [item.code, item.id]),
    );
    const sale = await live.create(owner, 'Sale', { name: 'Counter sale' });
    await live.create(owner, 'SaleLine', {
      sale: sale.id,
      product: products.A,
      quantity: 2,
      unitPrice: 500,
    });
    await live.create(owner, 'SaleLine', {
      sale: sale.id,
      product: products.B,
      quantity: 1,
      unitPrice: 800,
    });
    expect(await live.postSale(owner, String(sale.id))).toMatchObject({
      gross: 1800,
      alreadyPosted: false,
    });
    expect(await live.postSale(owner, String(sale.id))).toMatchObject({
      gross: 1800,
      alreadyPosted: true,
    });
    const postedStock = await live.list(owner, 'Items');
    expect(
      Object.fromEntries(postedStock.map((item) => [item.code, item.opening])),
    ).toEqual({ A: 8, B: 5 });
    expect(await live.runReport(owner, 'historicalRevenue')).toMatchObject({
      rows: [{ revenue: 2300 }],
    });
    expect(await live.runReport(owner, 'postedRevenue')).toMatchObject({
      rows: [{ revenue: 1800 }],
    });
  }
});

it('reports ambiguous product keys before creating a review copy', async () => {
  const { workbook, reply } = stockAndRevenueFixture(false, true);
  const { current } = await proposeWorkbook('snapshot.xlsx', workbook, reply);
  expect(current).toMatchObject({
    state: 'failed',
    status: 'failed',
    step: 'failed',
  });
  expect(current.findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: 'lookup-key-not-unique',
        table: 'items',
      }),
    ]),
  );
  expect(await getDraftSlot()).toBeFalsy();
});

it('rejects historical line totals that offset each other in the workbook sum', async () => {
  const { workbook, reply } = stockAndRevenueFixture(false, false, true);
  const { current } = await proposeWorkbook('book.xlsx', workbook, reply);
  expect(current).toMatchObject({
    state: 'failed',
    status: 'failed',
    reason: 'workbook',
  });
  expect(current.note).toContain('did not match their workbook rows');
  expect(await getDraftSlot()).toBeFalsy();
});

it.each([
  false,
  true,
])('proposes only contacts from a real workbook (reordered %s)', async (reordered) => {
  const values = [
    ['Contact ID', 'Name', 'Email'],
    ['001', 'Ana', 'ana@example.test'],
    ['002', 'Bev', 'bev@example.test'],
    ['003', 'Cam', 'cam@example.test'],
  ];
  const sheet = sourceSheet(
    'Directory',
    reordered ? values.map((row) => row.toReversed()) : values,
  );
  const col = (column: number) => (reordered ? 4 - column : column);
  const plan: ImportPlan = {
    version: 1,
    tables: [
      {
        key: 'contacts',
        label: 'Contacts',
        source: { sheet: sheet.name, range: 'A1:C4', headerRow: 1 },
        lookupKey: ['code'],
        titleField: 'name',
        fields: [
          {
            key: 'code',
            label: 'Contact ID',
            type: 'text',
            required: true,
            column: col(1),
          },
          { key: 'name', label: 'Name', type: 'text', column: col(2) },
          { key: 'email', label: 'Email', type: 'text', column: col(3) },
        ],
      },
    ],
  };
  const { current } = await proposeWorkbook(
    reordered ? 'entries.xlsx' : 'contacts.xlsx',
    createWorkbook([sheet]),
    plan,
  );
  expect(current).toMatchObject({
    status: 'review',
    proof: { ok: true, loaded: { contacts: 3 } },
  });
  expect(current.proposal).toBeUndefined();
  const draft = await hostFor('draft');
  expect(Object.keys(draft.describe().models)).toEqual(['Contacts']);
  expect(draft.def.salePosting).toBeUndefined();
});

it.each([
  ['chatgpt', 'never'],
  ['api', 'never'],
  ['api', 'before'],
  ['api', 'during'],
  ['api', 'skipped'],
] as const)('pins the %s connection throughout a real import job (changed: %s)', async (engine, change) => {
  const model = engine === 'chatgpt' ? 'gpt-5.1' : 'approved-api-model';
  let candidateModel = model;
  const clientOptions = vi.fn<ChatGPTPlanConnection['clientOptions']>(
    async () => ({ type: 'chatgpt-plan', model }),
  );
  if (engine === 'chatgpt') {
    setChatGPTConnection({
      start: async () => ({ authorizationUrl: 'https://auth.openai.com/test' }),
      cancel: async () => {},
      signOut: async () => ({ remoteRevocationConfirmed: true }),
      status: async () => ({ signedIn: true, signingIn: false }),
      models: async () => [{ id: model, label: model }],
      defaultModel: async () => model,
      clientOptions,
    });
    installShellInference();
  }
  await asSettingsOwner(h.owner, () =>
    assistantSettings().write({
      engine,
      ...(engine === 'chatgpt' ? { chatgptModel: model } : {}),
    }),
  );
  const chatgptResolver = getInferenceResolver();
  const resolve = vi.fn<InferenceResolver['resolve']>();
  resolve.mockImplementation(async (request, context) => {
    if (engine === 'chatgpt' && request.className === CHATGPT_ASSISTANT_CLASS)
      return chatgptResolver?.resolve(request, context);
    if (engine === 'api' && request.className === 'AppShellAssistant')
      return {
        tierResolved: 'best',
        via: 'resolver',
        target: {
          provider: 'openai',
          model: candidateModel,
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'test-authorized-import-key',
          source: 'byo',
        },
      };
    throw new Error('Generic inference unavailable');
  });
  setInferenceResolver({ resolve });
  service.dispose();
  service = createShellImportService({
    db: h.db,
    root: h.dir,
    allowLegacyPlans: true,
  });
  const bytes = (await businessBytes()) as BodyInit;
  const upload = (consent?: string, body = bytes) =>
    new Request('http://shell/api/shell/import', {
      method: 'POST',
      headers: consent ? { 'x-workbook-consent': consent } : {},
      body,
    });
  const challenge = await service
    .start(h.owner, upload())
    .catch((error) => error);
  expect(challenge).toMatchObject({ status: 428, token: expect.any(String) });
  expect(challenge.message).toContain(model);
  expect(providerSend).not.toHaveBeenCalled();
  const changed = (await businessBytes(true)) as BodyInit;
  const changedChallenge = await service
    .start(h.owner, upload(challenge.token, changed))
    .catch((error) => error);
  expect(changedChallenge).toMatchObject({ status: 428 });
  const confirmed = await service
    .start(h.owner, upload())
    .catch((error) => error);
  const run = await service.start(h.owner, upload(confirmed.token));

  resolve.mockClear();
  const childId = async () => {
    const trajectory = await getRunTrajectory(h.db, run.id);
    const handoff = trajectory?.entries.find(
      ({ event }) => event?.type === 'handoff',
    );
    const id = handoff?.event?.childRunId;
    if (!id) throw new Error('Expected a child turn for import planning');
    return id;
  };
  providerSend.mockImplementation(
    async (options, request: ChatOptions, messages: unknown) => {
      const prompt = JSON.stringify(messages);
      expect(prompt).toContain('Customers');
      expect(prompt).not.toContain('ada@example.test');
      expect(prompt).not.toContain('test-authorized-import-key');
      const child = await getRunTrajectory(h.db, await childId());
      expect(child?.entries.map(({ event }) => event)).toContainEqual(
        expect.objectContaining({ type: 'call', reservation: 'reserved' }),
      );
      const usage = { promptTokens: 5, completionTokens: 3, totalTokens: 8 };
      const onUsage = options.onUsage as
        | ((event: UsageEvent) => Promise<void>)
        | undefined;
      await onUsage?.({
        provider: 'openai',
        model: 'actual-test-model',
        operation: 'chat',
        duration: 1,
        timestamp: new Date(),
        usage,
        tags: request.usageTags,
      });
      if (change === 'during') candidateModel = 'different-api-model';
      return {
        content: JSON.stringify(businessWorkbook().plan),
        finishReason: 'stop',
        model: 'actual-test-model',
        usage,
      };
    },
  );
  if (change === 'before') candidateModel = 'different-api-model';
  if (change === 'skipped')
    await runAs(h.owner, () => finishOnboarding('skipped'));
  await worker();
  const current = await end();
  if (change !== 'never') {
    expect(current).toMatchObject({ state: 'failed', reason: 'engine' });
    expect(providerSend).toHaveBeenCalledTimes(change === 'during' ? 1 : 0);
    expect((await getHost()).describe().models).toEqual({});
    if (change === 'skipped') {
      expect(current?.noteReason).toBe('engine_setup');
      const [row] = await (
        await AppImportCollection.create({ db: h.db })
      ).list();
      expect(existsSync(join(h.dir, 'imports', `${row.id}.xlsx`))).toBe(true);
      await expect(service.action(h.owner, 'retry')).rejects.toThrow(
        /Choose a connection/,
      );
      await asSettingsOwner(h.owner, () =>
        assistantSettings().write({ engine }),
      );
      await expect(service.action(h.owner, 'retry')).resolves.toEqual({
        ok: true,
      });
    }
    return;
  }
  expect(current).toMatchObject({ state: 'done', proof: { ok: true } });
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(resolve).toHaveBeenCalledWith(
    expect.objectContaining({
      className:
        engine === 'chatgpt' ? CHATGPT_ASSISTANT_CLASS : 'AppShellAssistant',
      tenantId: h.owner.tenantId,
    }),
    expect.anything(),
  );
  expect(providerSend).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining(
      engine === 'chatgpt'
        ? { type: 'chatgpt-plan', model }
        : {
            type: 'openai',
            defaultModel: model,
            apiKey: 'test-authorized-import-key',
          },
    ),
    expect.objectContaining(
      engine === 'chatgpt' ? { tools: [] } : { toolChoice: 'none' },
    ),
    expect.any(Array),
  );
  if (engine === 'chatgpt') expect(clientOptions).toHaveBeenCalledTimes(1);
  expect(await getAiRun(h.db, run.id)).toMatchObject({ inclusiveCalls: 1 });
  expect(
    (
      await h.db.query(
        'SELECT provider, model, tenant_id, prompt_key, total_tokens, run_id FROM _smrt_ai_usage WHERE tenant_id = ? AND class_name = ?',
        h.owner.tenantId,
        'AppShellImport',
      )
    ).rows,
  ).toEqual([
    {
      provider: engine === 'chatgpt' ? 'chatgpt' : 'openai',
      model: 'actual-test-model',
      tenant_id: h.owner.tenantId,
      prompt_key: 'app-shell.import.plan',
      total_tokens: 8,
      run_id: await childId(),
    },
  ]);
  await service.action(h.owner, 'discard');
});

it.each([
  'tiny',
  'realistic',
] as const)('loads and proves a %s workbook as one tracked background workflow and leaves only a reviewable draft', async (size) => {
  const fixture =
    size === 'realistic' ? realisticBusinessWorkbook() : businessWorkbook();
  answer = () => fixture.plan;
  const run = await service.start(
    h.owner,
    new Request('http://shell/api/shell/import', {
      method: 'POST',
      headers: {
        'x-file-name': encodeURIComponent('C:\\fakepath\\Orders 2026.xlsx'),
      },
      body: (await (
        await getSpreadsheets({ type: 'xlsx' })
      ).write(fixture.workbook)) as BodyInit,
    }),
  );
  expect(calls).toBe(0);
  await worker();
  const current = await end();
  expect(current.state).toBe('done');
  expect(current.status).toBe('review');
  // Progress is what the importer measured, never an estimate.
  expect(current.fileName).toBe('Orders 2026.xlsx');
  const records = size === 'realistic' ? 42 : 2;
  expect(current.counts?.sheets).toBeGreaterThan(0);
  expect(current.counts?.tables).toBe(current.plan?.tables.length);
  expect(current.counts?.planned).toBe(current.counts?.loaded);
  expect(current.counts?.loaded).toBeGreaterThanOrEqual(records);
  expect(current.counts?.proved).toBe(current.counts?.tables);
  expect(current.proof?.ok).toBe(true);
  expect(current.plan?.engineNames?.tables.orders.model).toBe('Orders');
  expect(current.plan?.engineNames?.tables.orders.fields.customer).toBe(
    'customer',
  );
  expect((await draftInfo())?.publishable).toBe(true);
  expect(Object.keys((await getHost()).describe().models)).toEqual([]);
  expect(
    await (await hostFor('draft')).countRows(
      hostOwner(await hostFor('draft')),
      importModelName('orders'),
    ),
  ).toBe(size === 'realistic' ? 42 : 2);
  expect(current.progress?.map(({ stage }) => stage)).toEqual([
    'reading',
    'planning',
    'checking',
    'loading',
    'proving',
    'review',
  ]);
  const events = await getRunTrajectory(h.db, run.id);
  const handoff = events!.entries.flatMap(({ event }) =>
    event?.type === 'handoff' ? [event] : [],
  )[0];
  expect(handoff).toMatchObject({ status: 'done', name: 'Plan and load' });
  expect(await getAiRun(h.db, handoff.childRunId!)).toMatchObject({
    parentRunId: run.id,
    calls: 1,
    tokens: 10,
  });
  expect(await getAiRun(h.db, run.id)).toMatchObject({
    inclusiveCalls: 1,
    inclusiveTokens: 10,
  });
  expect(
    (
      await h.db.query(
        'SELECT prompt_key, tier_requested, tier_resolved FROM _smrt_ai_usage WHERE run_id = ?',
        handoff.childRunId!,
      )
    ).rows,
  ).toEqual([
    {
      prompt_key: 'app-shell.import.plan',
      tier_requested: 'best',
      tier_resolved: 'best',
    },
  ]);
  expect(texts[0]).toContain('Workbook facts');
  expect(texts[0]).toContain('headerRow');
  expect(texts[0]).not.toContain('ada@example.test');
  const preview = await previewDraft();
  expect(preview.preview.digest).toBeTruthy();
  const rows = await (await AppImportCollection.create({ db: h.db })).list();
  expect(JSON.parse(rows[0].detail).origin).toBe('http://shell');
  expect(current).not.toHaveProperty('origin');
  const file = join(h.dir, 'imports', `${rows[0].id}.xlsx`);
  expect(existsSync(file)).toBe(true);
  await service.action(h.owner, 'discard');
  expect(await getDraftSlot()).toBeNull();
  expect(existsSync(file)).toBe(false);
});
it.each([
  'api',
  'codex',
] as const)('repeats a checked plan with bounded findings then accepts a corrected plan (%s)', async (engine) => {
  testEngine = engine;
  answer = (index) => {
    const plan = businessWorkbook().plan;
    if (!index) plan.tables[0].source.sheet = 'Missing';
    return plan;
  };
  await service.start(h.owner, await request());
  await worker();
  const current = await end();
  expect(current.state).toBe('done');
  expect(calls).toBe(2);
  expect(texts[1]).toContain('sheet-missing');
});
it.each([
  'api',
  'codex',
] as const)('fails check_failed after three repeats and keeps workbook findings (%s)', async (engine) => {
  testEngine = engine;
  answer = () => {
    const plan = businessWorkbook().plan;
    plan.tables[0].source.sheet = 'Missing';
    return plan;
  };
  await service.start(h.owner, await request());
  await worker();
  const current = await end();
  expect(current.state).toBe('failed');
  expect(current.stopReason).toBe('check_failed');
  expect(current.reason).toBe('plan');
  expect(calls).toBe(4);
  expect(current.findings?.some((f) => f.code === 'sheet-missing')).toBe(true);
  expect(await getDraftSlot()).toBeNull();
});
it.each([
  ['api', 'engine_transport', () => fetch('http://127.0.0.1:0')],
  [
    'api',
    'engine_limit',
    () => {
      throw new RateLimitError('private provider', undefined, {
        reason: 'private provider detail',
      });
    },
  ],
  [
    'codex',
    'engine_auth',
    () => {
      throw new AssistantTurnUserError(
        'private provider detail',
        'agent_cli_signed_out',
      );
    },
  ],
  [
    'api',
    'engine_unknown',
    () => {
      throw new Error('private provider detail: 429 ECONNREFUSED');
    },
  ],
] as const)('keeps the file after a %s %s failure and retries it once without uploading', async (engine, noteReason, fail) => {
  testEngine = engine;
  answer = fail;
  const first = await service.start(h.owner, await request());
  await worker();
  const failure = await end();
  expect(failure).toMatchObject({
    state: 'failed',
    reason: 'engine',
    noteReason,
    findings: [],
  });
  expect(failure.engine).toContain(engine === 'codex' ? 'Codex' : 'API');
  expect(JSON.stringify(failure)).not.toContain('private provider');
  const [row] = await (await AppImportCollection.create({ db: h.db })).list();
  expect(row.detail).not.toMatch(/private provider|127\.0\.0\.1/);
  if (noteReason === 'engine_unknown') {
    row.detail = JSON.stringify({
      ...JSON.parse(row.detail),
      noteReason: 'engine_connection',
      note: 'private provider detail from a legacy import',
    });
    await row.save();
    expect(await service.current(h.owner)).toMatchObject({
      noteReason: 'engine_unknown',
    });
    expect(JSON.stringify(await service.current(h.owner))).not.toContain(
      'private provider detail',
    );
    const repaired = await (await AppImportCollection.create({ db: h.db })).get(
      row.id as string,
    );
    expect(repaired?.detail).not.toContain('private provider detail');
  }
  const file = join(h.dir, 'imports', `${row.id}.xlsx`);
  expect(existsSync(file)).toBe(true);
  for (const runner of runners) await runner.stop();
  service.dispose();
  service = install();
  await service.recover();
  await worker();
  expect(existsSync(file)).toBe(true);
  answer = () => businessWorkbook().plan;
  await Promise.all([
    service.action(h.owner, 'retry'),
    service
      .action(h.owner, 'retry')
      .catch((error) => expect(error.status).toBe(409)),
  ]);
  const current = await end();
  expect(current.state).toBe('done');
  expect(current.id).not.toBe(first.id);
  expect((await getAiRun(h.db, current.id!))?.retryOfRunId).toBe(first.id);
  expect(
    await (await hostFor('draft')).countRows(
      hostOwner(await hostFor('draft')),
      importModelName('orders'),
    ),
  ).toBe(2);
  await service.action(h.owner, 'discard');
  expect(existsSync(file)).toBe(false);
});
it.each([
  'shape',
  'calculation',
  'empty',
])('keeps invalid %s output separate from workbook findings and allows a fresh plan', async (variant) => {
  answer = () => {
    if (variant === 'shape') return { wrong: 'shape' };
    if (variant === 'empty') return undefined;
    const plan = businessWorkbook().plan;
    plan.tables[0].source.sheet = 'private model output';
    plan.tables[0].fields[3].label = 'private model output';
    plan.tables[0].fields[3].calculated = {
      op: 'mul',
      args: [{ col: 'price' }, { col: 'quantity' }],
    } as never;
    return plan;
  };
  await service.start(h.owner, await request());
  await worker();
  const current = await end();
  expect(current).toMatchObject(
    variant === 'empty'
      ? { state: 'failed', reason: 'engine', noteReason: 'engine_unknown' }
      : { state: 'failed', stopReason: 'repairs_exhausted', reason: 'plan' },
  );
  expect(current.note ?? '').not.toContain('findings');
  expect(current.note ?? '').not.toContain('settings');
  expect(JSON.stringify(current)).not.toContain('private model output');
  if (variant === 'calculation') {
    expect(current.note).toContain('translating a formula');
    expect(current.note).not.toContain('tables[0]');
    expect(current.note).not.toContain('invalid-expression');
  }
  answer = () => businessWorkbook().plan;
  await service.action(h.owner, 'retry');
  expect((await end()).state).toBe('done');
});
it.each([
  'before',
  'after',
] as const)('recovers a crash %s retry admission without creating a second retry', async (when) => {
  answer = () => {
    throw new Error('test engine unavailable');
  };
  const first = await service.start(h.owner, await request());
  await worker();
  await end();
  for (const runner of runners) await runner.stop();
  const [row] = await (await AppImportCollection.create({ db: h.db })).list();
  const attempt = randomUUID();
  row.runId = attempt;
  row.detail = JSON.stringify({
    ...JSON.parse(row.detail),
    retry: { from: first.id, id: attempt },
  });
  await row.save();
  if (when === 'after')
    await service.kit
      .forOwner(h.owner.id, h.owner.tenantId)
      .retry(first.id, { id: attempt });
  service.dispose();
  service = install();
  answer = () => businessWorkbook().plan;
  await service.recover();
  await worker();
  expect((await end()).state).toBe('done');
  expect(
    (
      await h.db.query(
        'SELECT id FROM _smrt_ai_runs WHERE retry_of_run_id = ?',
        first.id,
      )
    ).rows,
  ).toHaveLength(1);
  expect(
    await (await hostFor('draft')).countRows(
      hostOwner(await hostFor('draft')),
      importModelName('orders'),
    ),
  ).toBe(2);
});
it('recovers a saved retry id that names another tenant run without reading that run', async () => {
  answer = () => {
    throw new Error('test engine unavailable');
  };
  const first = await service.start(h.owner, await request());
  await worker();
  await end();
  for (const runner of runners) await runner.stop();
  const foreign = await openAiRun(
    { db: h.db, usageTracking: true, tenantId: randomUUID() },
    { type: 'workflow' },
  );
  const [row] = await (await AppImportCollection.create({ db: h.db })).list();
  row.detail = JSON.stringify({
    ...JSON.parse(row.detail),
    retry: { from: first.id, id: foreign.id },
  });
  await row.save();
  service.dispose();
  service = install();
  const unscoped: string[] = [];
  const original = h.db.query.bind(h.db);
  (h.db as { query: unknown }).query = (sql: string, ...params: unknown[]) => {
    const text = sql.replace(/\s+/g, ' ').trim();
    if (
      params.includes(foreign.id) &&
      /FROM _smrt_ai_run/.test(text) &&
      !/tenant_id (=|IS NULL)/.test(text) &&
      !/^SELECT 1 AS used FROM/.test(text)
    ) {
      unscoped.push(text);
    }
    return original(sql, ...params);
  };
  try {
    await service.recover().catch(() => undefined);
  } finally {
    (h.db as { query: unknown }).query = original;
  }
  expect(unscoped).toEqual([]);
  expect(await getAiRun(h.db, foreign.id)).toMatchObject({
    status: 'running',
    retryOfRunId: null,
  });
});
it.each([
  'max_tokens',
  'max_duration',
] as const)('returns a machine-readable budget reason for %s and resumes the saved input', async (stopReason) => {
  const run = await service.start(h.owner, await request());
  await transitionAiRun(h.db, run.id, {
    from: 'running',
    to: 'stopped',
    stopReason,
    stopDetail: {
      runId: run.id,
      limit: stopReason === 'max_tokens' ? 'maxTokens' : 'maxDurationMs',
      limitValue: stopReason === 'max_tokens' ? 400_000 : 1_800_000,
      used: stopReason === 'max_tokens' ? 400_000 : 1_800_000,
      room: 0,
    },
  });
  expect(await service.current(h.owner)).toMatchObject({
    state: 'stopped',
    reason: 'budget',
    stopReason,
  });
  await worker();
  await until(async () =>
    (await (await SmrtJobCollection.create({ db: h.db })).list()).every((job) =>
      ['completed', 'failed', 'cancelled'].includes(job.status),
    ),
  );
  await service.action(h.owner, 'resume');
  expect((await end()).state).toBe('done');
});
it.each([
  'api',
  'codex',
] as const)('keeps the saved values of a calculation that fails proof (%s)', async (engine) => {
  testEngine = engine;
  await service.start(h.owner, await request(false, true));
  await worker();
  const current = await end();
  // The 99 saved against 12.5 x 2 is not the product: the column keeps its
  // saved values for review instead of discarding the whole import (#5168).
  expect(current.state).toBe('done');
  expect(current.untranslatedFormulas?.length).toBeGreaterThan(0);
  expect(await getDraftSlot()).not.toBeNull();
  await service.action(h.owner, 'discard');
});
it('holds edits and publishing during a partial load; a repeated check discards its prior draft', async () => {
  const original = (await import('../../engine/host.ts')).AppHost.prototype
    .execute;
  let once = true;
  vi.spyOn(
    (await import('../../engine/host.ts')).AppHost.prototype,
    'execute',
  ).mockImplementation(async function (
    this: import('../../engine/host.ts').AppHost,
    principal,
    command,
    options,
  ) {
    const result = await original.call(this, principal, command, options);
    if (once && command.type === 'loadRecords') {
      once = false;
      await hold();
    }
    return result;
  });
  const run = await service.start(h.owner, await request());
  await worker();
  await until(async () => !!release);
  const firstId = (await getDraftSlot())!.id;
  expect((await draftInfo())?.publishable).toBe(false);
  expect(await getDraftSlot()).toMatchObject({ holdReason: 'workbook_import' });
  await expect(previewDraft()).rejects.toThrow(/still being checked/);
  await expect(hostFor('draft')).rejects.toThrow(/still being checked/);
  await service.action(h.owner, 'stop');
  release?.();
  await end();
  await service.action(h.owner, 'resume');
  const current = await end();
  expect(current.state).toBe('done');
  expect(current.draftId).not.toBe(firstId);
  expect(current.id).toBe(run.id);
  expect(
    await (await hostFor('draft')).countRows(
      hostOwner(await hostFor('draft')),
      importModelName('orders'),
    ),
  ).toBe(2);
});
it.each([
  'api',
  'codex',
] as const)('recovers a dead %s worker with a second runner and fences its late return', async (engine) => {
  testEngine = engine;
  let once = true;
  answer = async () => {
    if (once) {
      once = false;
      await hold();
    }
    return businessWorkbook().plan;
  };
  const started = await service.start(h.owner, await request());
  const first = await worker({ shutdownTimeout: 1, leaseTickMs: 10000 });
  await until(async () => !!release);
  const jobs = await SmrtJobCollection.create({ db: h.db });
  const prior = (
    await jobs.list({ where: { dedupeKey: started.id, status: 'running' } })
  )[0];
  expect(prior?.workerId).toBeTruthy();
  await first.stop();
  unregisterLiveWorker(prior.workerId as string);
  await (await SmrtWorkerCollection.create({ db: h.db })).expireWorker(
    prior.workerId as string,
  );
  service.dispose();
  await closeHost();
  configureShell({ db: async () => h.db, dataRoot: async () => h.dir });
  service = install();
  await worker();
  await service.recover();
  const current = await end();
  expect(current.state).toBe('done');
  expect(calls).toBe(2);
  if (engine === 'codex') expect(offeredTools).toEqual([[], []]);
  const handoffs = (await getRunTrajectory(h.db, started.id))!.entries.flatMap(
    ({ event }) => (event?.type === 'handoff' ? [event] : []),
  );
  expect(handoffs).toHaveLength(2);
  for (const handoff of handoffs) {
    const child = await getRunTrajectory(h.db, handoff.childRunId!);
    expect(child!.entries.some(({ event }) => event?.type === 'action')).toBe(
      false,
    );
  }
  expect(
    await (await hostFor('draft')).countRows(
      hostOwner(await hostFor('draft')),
      importModelName('orders'),
    ),
  ).toBe(2);
  release?.();
  await until(async () => first.activeJobCount() === 0);
  expect((await service.current(h.owner))?.state).toBe('done');
  expect(
    await (await hostFor('draft')).countRows(
      hostOwner(await hostFor('draft')),
      importModelName('orders'),
    ),
  ).toBe(2);
});
it.each([
  'api',
  'codex',
] as const)('cancels a %s planning turn finally and removes the owned file and draft', async (engine) => {
  testEngine = engine;
  answer = async () => {
    await hold();
    return businessWorkbook().plan;
  };
  await service.start(h.owner, await request());
  await worker();
  await until(async () => !!release);
  await service.action(h.owner, 'cancel');
  release?.();
  const current = await end();
  expect(current.state).toBe('cancelled');
  await expect(service.action(h.owner, 'resume')).rejects.toThrow(
    /cannot resume/,
  );
  expect(await getDraftSlot()).toBeNull();
});
it('stops and resumes CLI planning without opening a draft from the stopped child', async () => {
  testEngine = 'codex';
  answer = async (index) => {
    if (!index) await hold();
    return businessWorkbook().plan;
  };
  await service.start(h.owner, await request());
  await worker();
  await until(async () => !!release);
  await service.action(h.owner, 'stop');
  release?.();
  expect((await end()).state).toBe('stopped');
  expect(await getDraftSlot()).toBeNull();
  await service.action(h.owner, 'resume');
  expect((await end()).state).toBe('done');
  expect(offeredTools).toEqual([[], []]);
  expect(
    await (await hostFor('draft')).countRows(
      hostOwner(await hostFor('draft')),
      importModelName('orders'),
    ),
  ).toBe(2);
});
it('refuses nonowners, invalid uploads, occupied draft and simultaneous imports', async () => {
  await expect(service.start(h.member, await request())).rejects.toThrow(
    /owner/,
  );
  await expect(
    service.start(
      h.owner,
      new Request('http://shell/import', {
        method: 'POST',
        body: 'not a workbook',
      }),
    ),
  ).rejects.toMatchObject({ status: 415 });
  await startDraft('My draft', h.owner);
  await runAs(h.owner, () =>
    runCommand(
      {
        type: 'defineModel',
        name: 'Scratch',
        fields: { note: { type: 'text' } },
      },
      h.owner,
      'draft',
    ),
  );
  const refused = await service
    .start(h.owner, await request())
    .catch((e: Error) => e);
  expect(refused).toMatchObject({ status: 409 });
  expect((refused as Error).message).toMatch(
    /You have \d+ changes? waiting\. Apply or discard (it|them) before importing a workbook\./,
  );
  expect((refused as Error).message).not.toMatch(/draft|publish/i);
  expect((await draftInfo())?.name).toBe('My draft');
  await discardNow();
  await service.start(h.owner, await request());
  await expect(service.start(h.owner, await request())).rejects.toMatchObject({
    status: 409,
  });
  expect(await service.current(h.member).catch(() => null)).toBeNull();
});
it('reuses an open draft that has no changes', async () => {
  const unused = await startDraft('Never used', h.owner);
  await service.start(h.owner, await request());
  expect(
    (await (await AppDraftCollection.create({ db: h.db })).get(unused.id))
      ?.status,
  ).toBe('discarded');
});
it('keeps a draft whose edit lands as the unused discard begins (#5122)', async () => {
  await startDraft('Edited during discard', h.owner);
  const host = await hostFor('draft');
  let edit: Promise<string> | undefined;
  // The edit is issued the moment the discard starts, after the caller's own
  // unused check: the old code's in-lock check had already passed by then.
  const landEdit = () => {
    edit ??= host
      .execute(
        hostOwner(host),
        {
          type: 'defineModel',
          name: 'Pets',
          fields: { name: { type: 'text' } },
        },
        { author: h.owner.id },
      )
      .then(
        () => 'applied',
        () => 'refused',
      );
  };
  for (const name of ['discard', 'discardIfEmpty'] as const) {
    if (typeof host[name] !== 'function') continue;
    const original = host[name].bind(host);
    vi.spyOn(host, name).mockImplementation(() => {
      landEdit();
      return original() as never;
    });
  }
  const discarded = await discardIfUnused();
  expect(await edit).toBe('applied');
  expect(discarded).toBe(false);
  expect((await getDraftSlot())?.name).toBe('Edited during discard');
  expect(
    (await host.draftChain()).versions.map((v) => v.definition),
  ).toHaveLength(1);
});
it('refuses tracking-off and disconnected AI before consuming bytes, and validates owner cell settings', async () => {
  config({ usage: { enabled: false } });
  const req = await request();
  await expect(service.start(h.owner, req)).rejects.toThrow(/usage tracking/);
  expect(req.bodyUsed).toBe(false);
  config({ usage: { enabled: true } });
  service.dispose();
  service = createShellImportService({
    db: h.db,
    root: h.dir,
    ready: async () => {
      throw new Error('unavailable');
    },
  });
  await expect(service.start(h.owner, req)).rejects.toThrow(
    /Connect your assistant/,
  );
  expect(req.bodyUsed).toBe(false);
  expect((await importSettings(h.owner)).maxCells).toBe(250000);
  await expect(importSettings(h.owner, 999)).rejects.toMatchObject({
    status: 400,
  });
  expect(await importSettings(h.owner, 1000)).toEqual({ maxCells: 1000 });
});
it('bounds raw upload bytes before parsing, and limits facts independently of row count', async () => {
  await expect(
    readUpload(
      new Request('http://shell/import', {
        method: 'POST',
        headers: { 'content-length': String(IMPORT_MAX_BYTES + 1) },
        body: 'x',
      }),
    ),
  ).rejects.toMatchObject({ status: 413 });
  const facts = workbookFacts(businessWorkbook().workbook, 250000);
  expect(facts.length).toBeLessThan(120000);
  expect(facts).toContain('formulaCount');
  expect(facts).not.toContain('ada@example.test');
  expect(facts).not.toContain('B4*C4');
});

vi.mock('./import-runtime.ts', () => ({ shellImports: async () => service }));
it('gates the upload/status/control/settings routes by owner, active tenant and same origin', async () => {
  const route = await import('../../routes/api/shell/import/+server.ts');
  const control = await import(
    '../../routes/api/shell/import/[action]/+server.ts'
  );
  const settings = await import(
    '../../routes/api/shell/import/settings/+server.ts'
  );
  const event = (
    request: Request,
    who: typeof h.owner | null = h.owner,
    action = 'stop',
  ) =>
    ({
      request,
      url: new URL(request.url),
      locals: who
        ? { user: { id: who.id }, tenantId: who.tenantId, permissions: [] }
        : {},
      params: { action },
    }) as never;
  const getReq = () => new Request('http://shell/api/shell/import');
  expect((await route.GET(event(getReq(), null))).status).toBe(401);
  expect((await route.GET(event(getReq(), h.member))).status).toBe(403);
  expect(
    (await route.GET(event(getReq(), { ...h.owner, tenantId: 'other-tenant' })))
      .status,
  ).toBe(403);
  expect(
    (
      await route.POST(
        event(
          new Request('http://shell/api/shell/import', {
            method: 'POST',
            headers: { origin: 'http://elsewhere' },
            body: 'x',
          }),
        ),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await route.POST(
        event(
          new Request('http://shell/api/shell/import', {
            method: 'POST',
            body: 'x',
          }),
        ),
      )
    ).status,
  ).toBe(415);
  expect((await route.POST(event(await request()))).status).toBe(202);
  const status = await route.GET(event(getReq()));
  expect(status.status).toBe(200);
  expect((await status.json()).import.id).toBeTruthy();
  expect(
    (
      await control.POST(
        event(
          new Request('http://shell/api/shell/import/cancel', {
            method: 'POST',
          }),
          h.owner,
          'cancel',
        ),
      )
    ).status,
  ).toBe(200);
  const setting = new Request('http://shell/api/shell/import/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ maxCells: 1500 }),
  });
  expect((await settings.POST(event(setting))).status).toBe(200);
  expect((await (await settings.GET(event(getReq()))).json()).maxCells).toBe(
    1500,
  );
});
it('refuses a workbook over the configured cell limit before starting a run', async () => {
  await importSettings(h.owner, 1000);
  const { workbook } = businessWorkbook();
  for (let n = 10; n < 1100; n++)
    workbook.sheets[0].cells.set(n, 1, { value: 'extra', type: 'text' });
  const { getSpreadsheets } = await import('@happyvertical/spreadsheets');
  const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(workbook);
  await expect(
    service.start(
      h.owner,
      new Request('http://shell/import', {
        method: 'POST',
        body: bytes as BodyInit,
      }),
    ),
  ).rejects.toMatchObject({ status: 413 });
  expect(await service.current(h.owner)).toBeNull();
});
it(
  'applies imported records only through the owner Apply, then removes the file',
  async () => {
    await service.start(h.owner, await request());
    await worker();
    await end();
    const before = await (
      await AppImportCollection.create({ db: h.db })
    ).list();
    const id = before[0].id as string;
    const file = join(h.dir, 'imports', `${id}.xlsx`);
    const digest = createHash('sha256')
      .update(readFileSync(file))
      .digest('hex');
    const receipts = await AppApprovedImportCollection.create({ db: h.db });
    expect(await receipts.get(id)).toBeNull();
    await runAs(h.owner, () => changesState());
    await flushChecks(); // the debounced exact checks pin the digest
    const state = await runAs(h.owner, () => changesState());
    expect(Object.keys((await getHost()).describe().models)).toEqual([]);
    const result = await runAs(h.owner, () => applyOwnBatch(state.digest));
    expect(result.status).toBe('approved');
    expect(
      await (await getHost()).countRows(
        hostOwner(await getHost()),
        importModelName('orders'),
      ),
    ).toBe(2);
    expect(
      (
        await (
          await getHost()
        ).list(hostOwner(await getHost()), importModelName('orders'))
      )
        .map((r) => r[importFieldName('total')])
        .sort(),
    ).toEqual([1500, 2500]);
    await until(
      async () => (await service.current(h.owner))?.status === 'published',
    );
    expect(existsSync(file)).toBe(false);
    expect(await getDraftSlot()).toBeNull();
    const mapping = (await receipts.get(id))?.mapping;
    expect(JSON.parse(mapping ?? '{}')).toMatchObject({
      source: { type: 'xlsx', digest },
      tables: expect.arrayContaining([
        expect.objectContaining({
          key: 'orders',
          schemaDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
          engine: {
            model: importModelName('orders'),
            table: 'u_orders',
            version: expect.any(Number),
          },
        }),
      ]),
      reports: [
        {
          key: 'sales',
          engine: { report: 'sales', version: expect.any(Number) },
        },
      ],
      recipeRefs: [],
      publication: {
        generation: state.generation,
        digest: state.digest,
        current: (await getHost()).version,
        cards: expect.arrayContaining(
          state.cards.map(({ id, revision }) =>
            expect.objectContaining({ id, revision }),
          ),
        ),
      },
    });
    expect(mapping).not.toMatch(/ada@example.test|grace@example.test/);

    for (const runner of runners) await runner.stop();
    service.dispose();
    await closeHost();
    configureShell({ db: async () => h.db, dataRoot: async () => h.dir });
    service = install();
    await service.recover();
    await expect(
      runAs(h.owner, () => applyOwnBatch(state.digest)),
    ).rejects.toThrow('there are no changes waiting');
    expect((await receipts.get(id))?.mapping).toBe(mapping);
    expect(await receipts.list()).toHaveLength(1);
  },
  SEEDING_TEST_TIMEOUT_MS,
);
it(
  'records the import as cards by table and keeps the review through a Remove and Put back',
  async () => {
    await service.start(h.owner, await request());
    await worker();
    await end();
    await runAs(h.owner, () => changesState());
    await flushChecks();
    const state = await runAs(h.owner, () => changesState());
    expect(state.cards.every((c) => c.source === 'import')).toBe(true);
    expect(new Set(state.cards.map((c) => c.group)).size).toBe(1);
    expect(
      state.cards.find((c) => /^Orders: new table/.test(c.summary)),
    ).toMatchObject({
      workbookTable: { label: 'Orders', rows: 2 },
    });
    const orders = state.cards.find((c) => /^Orders:/.test(c.summary))!;
    await runAs(h.owner, () => removeChangeCard(orders.id));
    // The copy has a new id after the rebuild; the import's review follows it.
    const after = await service.current(h.owner);
    expect(after?.status).toBe('review');
    expect(after?.draftId).toBe((await getDraftSlot())?.id);
    await runAs(h.owner, () => restoreChangeCard(orders.id));
    expect((await service.current(h.owner))?.draftId).toBe(
      (await getDraftSlot())?.id,
    );
    await runAs(h.owner, () => changesState());
    await flushChecks();
    const ready = await runAs(h.owner, () => changesState());
    expect(ready.canApply).toBe(true);
    await runAs(h.owner, () => applyOwnBatch(ready.digest));
    await until(
      async () => (await service.current(h.owner))?.status === 'published',
    );
    expect(
      await (await getHost()).countRows(
        hostOwner(await getHost()),
        importModelName('orders'),
      ),
    ).toBe(2);
  },
  SEEDING_TEST_TIMEOUT_MS,
);
it('repairs a crash between job admission and saving the import run id with idempotent start', async () => {
  const started = await service.start(h.owner, await request());
  const row = (
    await (await AppImportCollection.create({ db: h.db })).list()
  )[0];
  row.runId = '';
  row.status = 'reading';
  await row.save();
  service.dispose();
  service = install();
  await service.recover();
  expect((await service.current(h.owner))?.id).toBe(started.id);
  await worker();
  expect((await end()).state).toBe('done');
  expect(calls).toBe(1);
});

function designedOrders(
  label = 'Find customers',
): ImportPlan & { design: WorkbookDesign } {
  return {
    ...businessWorkbook().plan,
    design: {
      version: 1,
      goal: 'Look up customers and their orders',
      activities: [
        {
          label: 'Orders include customers',
          evidence: [{ table: 'orders', field: 'customer' }],
          status: 'observed',
        },
      ],
      questions: [],
      models: [
        { table: 'customers', role: 'primary', visibility: 'visible' },
        { table: 'orders', role: 'history', visibility: 'supporting' },
      ],
      tasks: [
        { key: 'find_customers', label, kind: 'browse', table: 'customers' },
      ],
      history: { kind: 'rows' },
    },
  };
}

async function designedReview() {
  service.dispose();
  service = install('legacy-design');
  answer = () => designedOrders();
  await service.start(h.owner, await request());
  await worker();
  const review = await end();
  expect(review).toMatchObject({
    status: 'review',
    revision: expect.any(String),
  });
  return {
    id: review.id,
    revision: review.revision,
    note: 'Call it Search customers',
  };
}

const farmIdentity = {
  organizationName: 'Test Farm',
  organizationAddress: '1 Farm Road',
};

function setupRequest(
  review: Pick<ImportState, 'id' | 'revision' | 'businessSetup'>,
) {
  return {
    id: review.id,
    revision: review.revision,
    expectedRevision: review.businessSetup?.settingsRevision,
    patch: farmIdentity,
  };
}

async function confirmPendingSetup() {
  const review = await service.current(h.owner);
  if (review?.businessSetup?.missing.length)
    await service.action(
      h.owner,
      'confirm-business-setup',
      setupRequest(review),
    );
}

async function digestToApply() {
  await confirmPendingSetup();
  await runAs(h.owner, () => changesState());
  await flushChecks();
  const state = await runAs(h.owner, () => changesState());
  expect(state.digest).toBeTruthy();
  return state.digest;
}

it('keeps the historical one-step design contract and repairs a missing design', async () => {
  service.dispose();
  service = install('legacy-design');
  answer = (index) =>
    index === 0 ? businessWorkbook().plan : designedOrders();
  await service.start(h.owner, await request());
  await worker();
  expect(await end()).toMatchObject({
    status: 'review',
    design: { design: { version: 1 } },
  });
  expect(calls).toBe(2);
  expect(texts[0]).toContain('"required":["version","tables","design"]');
  expect(texts[1]).toContain('Return a complete workbook design');
});

it('admits a revision before inference, fences a stale Apply and poll, and persists the newly applied design', async () => {
  const input = await designedReview();
  const digest = await digestToApply();
  const pending = await runAs(h.owner, () => requestApply(digest, h.owner.id));
  const imports = await AppImportCollection.create({ db: h.db });
  const [row] = await imports.list();
  const source = join(h.dir, 'imports', `${row.id}.xlsx`);
  const sourceDigest = createHash('sha256')
    .update(readFileSync(source))
    .digest('hex');
  const readStarted = Promise.withResolvers<void>();
  const finishRead = Promise.withResolvers<void>();
  const list = AppImportCollection.prototype.list;
  vi.spyOn(AppImportCollection.prototype, 'list').mockImplementationOnce(
    async function (
      this: AppImportCollection,
      ...args: Parameters<typeof list>
    ) {
      const result = await list.apply(this, args);
      readStarted.resolve();
      await finishRead.promise;
      return result;
    },
  );
  const oldPoll = service.current(h.owner);
  await readStarted.promise;
  answer = async () => {
    await hold();
    return designedOrders('Search customers');
  };
  try {
    expect(await service.action(h.owner, 'revise', input)).toEqual({
      ok: true,
    });
    await until(async () => !!release);
  } finally {
    finishRead.resolve();
  }
  expect(await oldPoll).toMatchObject({
    status: 'running',
    revision: expect.any(String),
  });
  expect((await oldPoll)?.revision).not.toBe(input.revision);
  expect((await oldPoll)?.proof).toBeUndefined();
  expect(texts.at(-1)).toContain(JSON.stringify(input.note));
  expect(texts.at(-1)).toContain('Find customers');
  expect(
    await runAs(h.owner, () =>
      decideApproval(pending.approvalId, true, h.owner),
    ),
  ).toMatchObject({ status: 'failed' });
  expect((await getHost()).def.models).toEqual({});
  expect(existsSync(source)).toBe(true);
  release?.();
  const revised = await end();
  expect(revised).toMatchObject({
    status: 'review',
    design: { design: { tasks: [{ label: 'Search customers' }] } },
  });
  expect(revised.revision).not.toBe(input.revision);
  const revisedDigest = await digestToApply();
  expect(
    await runAs(h.owner, () => applyOwnBatch(revisedDigest)),
  ).toMatchObject({ status: 'approved' });

  for (const runner of runners) await runner.stop();
  service.dispose();
  await closeHost();
  configureShell({ db: async () => h.db, dataRoot: async () => h.dir });
  service = install();
  await service.recover();
  expect((await getHost()).def.experience?.tasks).toMatchObject([
    { label: 'Search customers' },
  ]);
  const receipt = await (
    await AppApprovedImportCollection.create({ db: h.db })
  ).get(row.id as string);
  const mapping = JSON.parse(receipt?.mapping ?? '{}');
  expect(mapping).toMatchObject({
    revision: revised.revision,
    source: { digest: sourceDigest },
    design: {
      cardId: expect.any(String),
      experience: { tasks: [{ label: 'Search customers' }] },
    },
  });
  expect(mapping.publication.cards).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: mapping.design.cardId }),
    ]),
  );
  expect(receipt?.mapping).not.toContain(input.note);
  expect(existsSync(source)).toBe(false);
});

it('refuses revision after Apply has entered publication and preserves the published result', async () => {
  const input = await designedReview();
  const digest = await digestToApply();
  const live = await getHost();
  const publish = live.publishDraft.bind(live);
  vi.spyOn(live, 'publishDraft').mockImplementationOnce(async (...args) => {
    await hold();
    return publish(...args);
  });
  const applying = runAs(h.owner, () => applyOwnBatch(digest));
  await until(async () => !!release);
  const revising = expect(
    service.action(h.owner, 'revise', input),
  ).rejects.toMatchObject({ details: { reason: 'changed' } });
  release?.();
  await revising;
  expect(await applying).toMatchObject({ status: 'approved' });
  expect(await service.current(h.owner)).toMatchObject({
    status: 'published',
    revision: input.revision,
  });
  expect(calls).toBe(1);
});

it('reopens a durable revision admission and retains the upload after a failed proposal', async () => {
  const input = await designedReview();
  const imports = await AppImportCollection.create({ db: h.db });
  const [row] = await imports.list();
  const source = join(h.dir, 'imports', `${row.id}.xlsx`);
  const detail = JSON.parse(row.detail);
  const revision = randomUUID();
  row.status = 'running';
  row.stage = 'planning';
  row.detail = JSON.stringify({
    ...detail,
    revision,
    design: undefined,
    plan: undefined,
    proof: undefined,
    revisionAdmission: true,
    revisionInput: {
      prior: detail.design,
      note: input.note,
      sourceDigest: detail.sourceDigest,
    },
  });
  await row.save();
  for (const runner of runners) await runner.stop();
  service.dispose();
  await closeHost();
  configureShell({ db: async () => h.db, dataRoot: async () => h.dir });
  service = install();
  answer = () => businessWorkbook().plan; // Valid legacy mapping, missing the required revised design.
  await service.recover();
  await worker();
  const failed = await end();
  expect(failed).toMatchObject({ status: 'failed', reason: 'plan', revision });
  expect(failed.design?.design.tasks[0].label).toBe('Find customers');
  expect(existsSync(source)).toBe(true);
  expect(await getDraftSlot()).toBeNull();
  expect((await getHost()).def.models).toEqual({});

  answer = () => designedOrders('Search customers');
  await service.action(h.owner, 'revise', {
    id: failed.id,
    revision,
    note: input.note,
  });
  expect(await end()).toMatchObject({
    status: 'review',
    design: { design: { tasks: [{ label: 'Search customers' }] } },
  });
});

it('rejects a late revision result after Cancel and denies nonowner revision requests', async () => {
  const input = await designedReview();
  const route = await import(
    '../../routes/api/shell/import/[action]/+server.ts'
  );
  const post = (
    owner: typeof h.owner,
    origin = 'http://shell',
    body = input,
  ) => {
    const url = new URL('http://shell/api/shell/import/revise');
    return route.POST({
      request: new Request(url, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      url,
      locals: {
        user: { id: owner.id },
        tenantId: owner.tenantId,
        permissions: [],
      },
      params: { action: 'revise' },
    } as never);
  };
  expect((await post(h.member)).status).toBe(403);
  expect((await post({ ...h.owner, tenantId: 'another-tenant' })).status).toBe(
    403,
  );
  expect((await post(h.owner, 'http://elsewhere')).status).toBe(403);
  expect(
    (await post(h.owner, 'http://shell', { ...input, note: 'x'.repeat(2001) }))
      .status,
  ).toBe(400);
  const stale = await post(h.owner, 'http://shell', {
    ...input,
    revision: randomUUID(),
  });
  expect(await stale.json()).toMatchObject({ reason: 'changed' });
  expect(stale.status).toBe(409);

  answer = async () => {
    await hold();
    return designedOrders('Search customers');
  };
  expect((await post(h.owner)).status).toBe(200);
  await until(async () => !!release);
  await service.action(h.owner, 'cancel');
  release?.();
  await until(async () =>
    runners.every((runner) => runner.activeJobCount() === 0),
  );
  expect(await end()).toMatchObject({ status: 'cancelled' });
  expect(await getDraftSlot()).toBeNull();
  expect((await getHost()).def.models).toEqual({});
});
it('never discards an unrelated draft if it opens while an import job is still pending', async () => {
  await service.start(h.owner, await request());
  const other = await startDraft('Other draft', h.owner);
  await worker();
  expect((await end()).state).toBe('failed');
  expect((await getDraftSlot())?.id).toBe(other.id);
});
it('reports workbook error cells without ever creating a load draft', async () => {
  await service.start(h.owner, await request(true));
  await worker();
  const current = await end();
  expect(current.state).toBe('failed');
  expect(
    current.findings?.some(
      (finding) => finding.code === 'coerce-failed' && finding.cell === 'B4',
    ),
  ).toBe(true);
  expect(await getDraftSlot()).toBeNull();
});

it('repairs malformed multiplication with the exact grammar and records its diagnostic without source fragments', async () => {
  answer = (index) => {
    const plan = businessWorkbook().plan;
    if (!index)
      plan.tables[0].fields[3].calculated = {
        op: 'mul',
        args: [{ col: 'price' }, { col: 'quantity' }],
      } as never;
    return plan;
  };
  const started = await service.start(h.owner, await request());
  await worker();
  expect((await end()).state).toBe('done');
  expect(calls).toBe(2);
  expect(texts[1]).toContain('invalid-expression');
  expect(texts[1]).toContain('tables[0].fields[3].calculated');
  expect(texts[1]).toContain('left');
  expect(texts[1]).toContain('args');
  expect(texts[1]).toContain('not args or symbols');
  const checks = (await getRunTrajectory(h.db, started.id))!.entries
    .map((e) => e.event)
    .filter((e) => e?.type === 'check');
  expect(checks[0]?.payload).toMatchObject({
    diagnostics: [
      { code: 'invalid-expression', path: 'tables[0].fields[3].calculated' },
    ],
  });
  expect(JSON.stringify(checks[0]?.payload)).not.toContain('fragment');
});

it('imports unrepresentable formulas as cached values and lists them for review', async () => {
  const { workbook, plan } = businessWorkbook();
  const total = plan.tables[0].fields[3];
  delete total.calculated;
  delete total.cachedColumn;
  total.column = 4;
  workbook.sheets[1].cells.get(4, 4)!.formula!.text =
    'SUMIF(A4:A5,"Ada",B4:B5)';
  answer = () => plan;
  const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(workbook);
  await service.start(
    h.owner,
    new Request('http://shell/api/shell/import', {
      method: 'POST',
      body: bytes as BodyInit,
    }),
  );
  await worker();
  const current = await end();
  expect(current).toMatchObject({
    state: 'done',
    proof: { ok: true },
    untranslatedFormulas: [
      {
        sheet: 'Orders',
        field: 'total',
        column: 4,
        count: 2,
        examples: [
          { cell: 'D4', formula: 'SUMIF(A4:A5,"Ada",B4:B5)' },
          { cell: 'D5', formula: 'B5*C5' },
        ],
      },
    ],
  });
  expect(
    await (await hostFor('draft')).countRows(
      hostOwner(await hostFor('draft')),
      importModelName('orders'),
    ),
  ).toBe(2);
});

it('keeps a late Stop on a completed proven import reviewable, including stale paused status after restart', async () => {
  await service.start(h.owner, await request());
  await worker();
  expect((await end()).status).toBe('review');
  await service.action(h.owner, 'stop');
  expect(await service.current(h.owner)).toMatchObject({
    state: 'done',
    status: 'review',
  });
  const [row] = await (await AppImportCollection.create({ db: h.db })).list();
  row.status = 'paused';
  await row.save();
  for (const runner of runners) await runner.stop();
  service.dispose();
  await closeHost();
  configureShell({ db: async () => h.db, dataRoot: async () => h.dir });
  service = install();
  await service.recover();
  expect(await service.current(h.owner)).toMatchObject({
    state: 'done',
    status: 'review',
    step: 'review',
  });
  expect((await draftInfo())?.publishable).toBe(true);
});
it('keeps a late Cancel on a completed import ready for review until an explicit discard', async () => {
  await service.start(h.owner, await request());
  await worker();
  await end();
  await service.action(h.owner, 'cancel');
  expect(await service.current(h.owner)).toMatchObject({
    state: 'done',
    status: 'review',
  });
  expect((await draftInfo())?.publishable).toBe(true);
  await service.action(h.owner, 'discard');
  expect((await service.current(h.owner))?.status).toBe('discarded');
  expect(await getDraftSlot()).toBeNull();
});
it('uses the authoritative result when completion races a Stop request', async () => {
  answer = async () => {
    await hold();
    return businessWorkbook().plan;
  };
  await service.start(h.owner, await request());
  await worker();
  await until(async () => !!release);
  let finishStop: (() => void) | undefined;
  const actual = service.kit.forOwner.bind(service.kit);
  vi.spyOn(service.kit, 'forOwner').mockImplementation((...args) => {
    const api = actual(...args);
    return {
      ...api,
      stop: async (id: string) => {
        await new Promise<void>((resolve) => {
          finishStop = resolve;
          wake();
        });
        return api.stop(id);
      },
    };
  });
  const stopping = service.action(h.owner, 'stop');
  try {
    await until(async () => !!finishStop);
    const [waiting] = await (
      await AppImportCollection.create({ db: h.db })
    ).list();
    expect(waiting.status).not.toBe('paused');
    release?.();
    expect((await end()).state).toBe('done');
  } finally {
    finishStop?.();
  }
  await stopping;
  expect(await service.current(h.owner)).toMatchObject({
    state: 'done',
    status: 'review',
  });
  expect((await draftInfo())?.publishable).toBe(true);
});

it.each([
  'before admission',
  'after admission',
  'tracking disabled',
] as const)('rolls back a retry that fails %s and keeps recovery controls usable', async (failure) => {
  answer = () => {
    throw new Error('test engine unavailable');
  };
  const first = await service.start(h.owner, await request());
  await worker();
  await end();
  for (const runner of runners) await runner.stop();
  const actual = service.kit.forOwner.bind(service.kit);
  const fault = vi
    .spyOn(service.kit, 'forOwner')
    .mockImplementation((...args) => {
      const api = actual(...args);
      return {
        ...api,
        retry: async (...retryArgs: Parameters<typeof api.retry>) => {
          if (failure === 'after admission') await api.retry(...retryArgs);
          if (failure === 'tracking disabled') {
            config({ usage: { enabled: true, persist: false } });
            return api.retry(...retryArgs);
          }
          throw new Error('private admission failure');
        },
      };
    });
  await expect(service.action(h.owner, 'retry')).rejects.toMatchObject({
    status: 409,
  });
  fault.mockRestore();
  config({ usage: { enabled: true, persist: true } });
  const [row] = await (await AppImportCollection.create({ db: h.db })).list();
  expect(row).toMatchObject({
    runId: first.id,
    status: 'failed',
    stage: 'failed',
  });
  expect(JSON.parse(row.detail).retry).toBeUndefined();
  const abandoned = (
    await h.db.query(
      'SELECT status FROM _smrt_ai_runs WHERE retry_of_run_id = ?',
      first.id,
    )
  ).rows;
  expect(abandoned.every((run) => run.status === 'cancelled')).toBe(true);
  expect(await service.current(h.owner)).toMatchObject({
    state: 'failed',
    reason: 'engine',
    noteReason: 'restart_failed',
  });
  expect(JSON.stringify(await service.current(h.owner))).not.toContain(
    'private',
  );
  await expect(service.action(h.owner, 'stop')).resolves.toEqual({ ok: true });
  answer = () => businessWorkbook().plan;
  await service.action(h.owner, 'retry');
  await worker();
  expect((await end()).status).toBe('review');
  expect(
    await (await hostFor('draft')).countRows(
      hostOwner(await hostFor('draft')),
      'Orders',
    ),
  ).toBe(2);
  await service.action(h.owner, 'discard');
});
it.each([
  'stop',
  'cancel',
  'discard',
])('keeps %s usable when the import run is missing', async (action) => {
  await service.start(h.owner, await request());
  const [row] = await (await AppImportCollection.create({ db: h.db })).list();
  row.runId = '00000000-0000-4000-8000-000000000000';
  await row.save();
  await expect(service.action(h.owner, action)).resolves.toEqual({ ok: true });
  const current = await service.current(h.owner);
  if (action === 'stop') {
    expect(current).toMatchObject({
      reason: 'app',
      noteReason: 'recovery_failed',
    });
  }
  expect(current?.status).toBe(
    action === 'stop'
      ? 'failed'
      : action === 'cancel'
        ? 'cancelled'
        : 'discarded',
  );
});

it('recovers a completed proven draft even when an old recovery saved a failed status', async () => {
  await service.start(h.owner, await request());
  await worker();
  await end();
  const [row] = await (await AppImportCollection.create({ db: h.db })).list();
  row.status = 'failed';
  row.detail = JSON.stringify({ ...JSON.parse(row.detail), reason: 'app' });
  await row.save();
  await service.recover();
  expect(await service.current(h.owner)).toMatchObject({
    state: 'done',
    status: 'review',
  });
  expect((await draftInfo())?.publishable).toBe(true);
});

it('isolates an ordinary workflow lookup error to its import without logging details', async () => {
  await service.start(h.owner, await request());
  const actual = service.kit.forOwner.bind(service.kit);
  const fault = vi
    .spyOn(service.kit, 'forOwner')
    .mockImplementation((...args) => ({
      ...actual(...args),
      get: async () => {
        throw new Error('private workflow lookup failure');
      },
    }));
  const warning = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    await expect(service.recover()).resolves.toBeUndefined();
    expect(warning).toHaveBeenCalledWith(
      'A workbook import could not be recovered.\n',
    );
    expect(warning.mock.calls.flat().join(' ')).not.toContain(
      'private workflow',
    );
  } finally {
    fault.mockRestore();
    warning.mockRestore();
  }
  expect(await service.current(h.owner)).toMatchObject({
    status: 'failed',
    reason: 'app',
  });
  await expect(service.action(h.owner, 'discard')).resolves.toEqual({
    ok: true,
  });
});

const stagedIntent = {
  version: 1,
  goal: 'Find contact records',
  activities: [
    {
      label: 'Keep contact email addresses',
      status: 'observed',
      evidence: [{ region: 'r1', column: 'r1c2' }],
    },
  ],
  questions: [],
  regions: [{ region: 'r1', role: 'primary', visibility: 'visible' }],
  tasks: [
    {
      key: 'find_contacts',
      label: 'Find contacts',
      kind: 'browse',
      region: 'r1',
    },
  ],
  sales: null,
  history: null,
};
const stagedBindings = {
  version: 1,
  lookups: [],
  links: [],
  sales: null,
  history: null,
};
function withReceiptHistory(intent: typeof stagedIntent, region: string) {
  return {
    ...intent,
    regions: [
      ...intent.regions,
      { region, role: 'history', visibility: 'visible' },
    ],
    history: {
      kind: 'receipts',
      region,
      receipt: `${region}c1`,
      headerColumns: [`${region}c1`, `${region}c2`],
    },
  };
}

const receiptIntent = withReceiptHistory(stagedIntent, 'r2');
const relatedIntent = {
  ...stagedIntent,
  regions: [
    ...stagedIntent.regions,
    { region: 'r2', role: 'related', visibility: 'visible' },
  ],
  tasks: [
    ...stagedIntent.tasks,
    {
      key: 'add_note',
      label: 'Add note',
      kind: 'related',
      region: 'r2',
      parent: 'r1',
    },
  ],
};
const browseRelatedIntent = { ...relatedIntent, tasks: stagedIntent.tasks };
const relatedBindings = {
  ...stagedBindings,
  lookups: [{ region: 'r1', column: 'r1c3' }],
  links: [
    {
      fromRegion: 'r2',
      fromColumn: 'r2c1',
      toRegion: 'r1',
      toColumn: 'r1c3',
    },
  ],
};
const contactsCaption = 'Confidential title above contacts';

async function contactsRequest(
  mode?: 'ambiguous-link' | 'verified-link' | 'bad-cell' | 'caption',
  receiptHistory = false,
) {
  const book = createWorkbook();
  const contacts =
    mode === 'ambiguous-link' || mode === 'verified-link'
      ? sourceSheet(
          'Contacts',
          [
            ['Name', 'Email', 'Contact ID', 'External ID'],
            ['Ada', 'ada@example.test', 'C100', 'C100'],
            ['Grace', 'grace@example.test', 'C200', 'C200'],
          ].map((row) => (mode === 'verified-link' ? row.slice(0, 3) : row)),
        )
      : sourceSheet(
          'Contacts',
          [
            ['Name', 'Email'],
            ['Ada', 'ada@example.test'],
            ['Grace', 'grace@example.test'],
          ],
          mode === 'caption' ? { row: 6, col: 2 } : undefined,
        );
  book.sheets.push(contacts);
  if (mode === 'ambiguous-link' || mode === 'verified-link')
    book.sheets.push(
      sourceSheet('Notes', [
        ['Contact ID', 'Note'],
        ['C100', 'Called'],
        ['C100', 'Sent follow-up'],
        ['C200', 'Sent a reply'],
      ]),
    );
  if (mode === 'bad-cell')
    contacts.cells.set(2, 2, { type: 'error', value: null, error: '#DIV/0!' });
  if (mode === 'caption') {
    contacts.cells.set(1, 1, { type: 'text', value: contactsCaption });
    book.sheets.unshift(
      sourceSheet('Company details', [
        ['Business name', 'Contacts example business'],
      ]),
    );
  }
  if (receiptHistory)
    book.sheets.push(
      sourceSheet('Past Orders', [
        ['Receipt ID', 'Order Date', 'Item'],
        ['R100', 'Nov 5', 'Tea'],
        ['R100', 'Nov 5', 'Coffee'],
        ['R200', 'Nov 6', 'Sugar'],
      ]),
    );
  const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(book);
  return new Request('http://shell/api/shell/import', {
    method: 'POST',
    body: bytes as BodyInit,
  });
}
async function importRow() {
  const rows = await (await AppImportCollection.create({ db: h.db })).list();
  const row = rows.find(({ detail }) => JSON.parse(detail).workflow === 2);
  if (!row) throw new Error('Missing staged import');
  return row;
}

it(
  're-proves an owner-selected related operation and fences stale or foreign choices and Apply',
  async () => {
    service.dispose();
    const ready = vi.fn(async () => {});
    service = install('staged', ready);
    answer = () => browseRelatedIntent;
    await service.start(h.owner, await contactsRequest('verified-link'));
    const runner = await worker();
    const review = await end();
    expect(review).toMatchObject({
      status: 'review',
      design: { design: { tasks: [{ kind: 'browse' }] } },
      operationChoices: [
        {
          id: expect.stringMatching(/^[a-f0-9]{64}$/),
          kind: 'related',
          sourceLabel: 'Notes',
          targetLabel: 'Contacts',
        },
      ],
    });
    const [operation] = review.operationChoices ?? [];
    expect(operation).toEqual({
      id: expect.any(String),
      kind: 'related',
      sourceLabel: 'Notes',
      targetLabel: 'Contacts',
    });
    const input = {
      id: review.id,
      revision: review.revision,
      choice: operation.id,
    };
    const route = await import(
      '../../routes/api/shell/import/[action]/+server.ts'
    );
    const post = (
      owner: typeof h.owner,
      origin = 'http://shell',
      body: Record<string, unknown> = input,
    ) => {
      const url = new URL('http://shell/api/shell/import/revise');
      return route.POST({
        request: new Request(url, {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        url,
        locals: {
          user: { id: owner.id },
          tenantId: owner.tenantId,
          permissions: [],
        },
        params: { action: 'revise' },
      } as never);
    };
    expect((await post(h.member)).status).toBe(403);
    expect((await post({ ...h.owner, tenantId: randomUUID() })).status).toBe(
      403,
    );
    expect((await post(h.owner, 'http://elsewhere')).status).toBe(403);
    expect(
      (await post(h.owner, 'http://shell', { ...input, note: 'Add notes' }))
        .status,
    ).toBe(400);
    expect(
      (
        await post(h.owner, 'http://shell', {
          ...input,
          choice: browseRelatedIntent,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(h.owner, 'http://shell', {
          ...input,
          choice: '0'.repeat(64),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await post(h.owner, 'http://shell', {
          ...input,
          revision: randomUUID(),
        })
      ).status,
    ).toBe(409);

    const row = await importRow();
    const source = join(h.dir, 'imports', `${row.id}.xlsx`);
    const bytes = readFileSync(source);
    writeFileSync(source, Buffer.concat([bytes, Buffer.from('stale')]));
    expect((await post(h.owner)).status).toBe(409);
    writeFileSync(source, bytes);
    const oldDigest = await digestToApply();
    const oldApply = await runAs(h.owner, () =>
      requestApply(oldDigest, h.owner.id),
    );
    await runner.stop();

    const callsBeforeChoice = calls;
    const readyCallsBeforeChoice = ready.mock.calls.length;
    answer = () => {
      throw new Error('A selected operation must not invoke a model');
    };
    expect((await post(h.owner)).status).toBe(200);
    const admitted = await service.current(h.owner);
    expect(admitted?.revision).not.toBe(review.revision);
    expect(admitted).not.toHaveProperty('operationChoices');
    expect(admitted).not.toHaveProperty('revisionInput');
    expect(
      await runAs(h.owner, () =>
        decideApproval(oldApply.approvalId, true, h.owner),
      ),
    ).toMatchObject({
      status: 'failed',
    });
    expect((await getHost()).def.models).toEqual({});

    service.dispose();
    service = install('staged', ready);
    await service.recover();
    await worker();
    const revised = await end();
    expect(revised).toMatchObject({
      status: 'review',
      revision: admitted?.revision,
      proof: { ok: true },
      design: {
        design: {
          tasks: expect.arrayContaining([
            expect.objectContaining({
              kind: 'related',
              table: 'notes',
              parentTable: 'contacts',
            }),
          ]),
        },
      },
    });
    expect(revised.id).not.toBe(review.id);
    expect(calls).toBe(callsBeforeChoice);
    expect(ready).toHaveBeenCalledTimes(readyCallsBeforeChoice);
    expect(existsSync(source)).toBe(true);
    expect((await getHost()).def.models).toEqual({});
    expect((await post(h.owner)).status).toBe(409);
    expect(
      (
        await post(h.owner, 'http://shell', {
          ...input,
          id: revised.id,
          revision: revised.revision,
        })
      ).status,
    ).toBe(409);
    const newDigest = await digestToApply();
    expect(newDigest).not.toBe(oldDigest);
    expect(await runAs(h.owner, () => applyOwnBatch(newDigest))).toMatchObject({
      status: 'approved',
    });
  },
  SEEDING_TEST_TIMEOUT_MS,
);

it('retains a selected operation with failed binding verification without falling back to a model', async () => {
  service.dispose();
  service = install('staged');
  answer = () => browseRelatedIntent;
  await service.start(h.owner, await contactsRequest('verified-link'));
  const runner = await worker();
  const review = await end();
  const [operation] = review.operationChoices ?? [];
  expect(operation).toMatchObject({ kind: 'related' });
  await runner.stop();
  await service.action(h.owner, 'revise', {
    id: review.id,
    revision: review.revision,
    choice: operation.id,
  });
  const row = await importRow();
  const detail = JSON.parse(row.detail);
  // Replaying a saved operation with a changed binding fingerprint must
  // stop at the host check instead of asking the assistant to replace it.
  detail.revisionInput.bindingsDigest = '0'.repeat(64);
  row.detail = JSON.stringify(detail);
  await row.save();
  const callsBeforeChoice = calls;
  const unavailable = vi.fn(async () => {
    throw new Error('Assistant unavailable');
  });
  service.dispose();
  service = install('staged', unavailable);
  await worker();
  const failed = await end();
  expect(failed).toMatchObject({
    status: 'failed',
    reason: 'plan',
    note: expect.stringContaining(
      'The selected operation could not be verified',
    ),
    canRequestRevision: true,
  });
  expect(failed).not.toHaveProperty('operationChoices');
  expect(await getDraftSlot()).toBeNull();
  expect(existsSync(join(h.dir, 'imports', `${row.id}.xlsx`))).toBe(true);
  await service.action(h.owner, 'retry');
  const retried = await end();
  expect(retried).toMatchObject({ status: 'failed', reason: 'plan' });
  expect(retried.id).not.toBe(failed.id);
  expect(calls).toBe(callsBeforeChoice);
  expect(unavailable).not.toHaveBeenCalled();
  expect((await getHost()).def.models).toEqual({});
}, 90_000);

it.each([
  'currency-required',
  'currency-conflict',
  'currency-needs-model',
] as const)('handles %s for a retained sales import', async (scenario) => {
  const needsModel = scenario === 'currency-needs-model';
  const planningFailure = needsModel ? 'currency-required' : scenario;
  let connected = true;
  service.dispose();
  service = install('staged', async () => {
    if (!connected) throw new Error('Assistant unavailable');
  });
  const stock = sourceSheet(
    'Stock',
    needsModel
      ? [
          ['SKU', 'Available', 'Reorder level'],
          ['A', 10, 3],
          ['B', 6, 2],
        ]
      : [
          ['SKU', 'Available'],
          ['A', 10],
          ['B', 6],
        ],
  );
  const lines = sourceSheet('History', [
    [
      'SKU',
      'Units',
      planningFailure === 'currency-conflict' ? 'Rate (USD)' : 'Rate',
    ],
    ['A', 2, 5],
    ['B', 1, 8],
    ['A', 1, 5],
  ]);
  for (const [row, value] of [
    [2, 5],
    [3, 8],
    [4, 5],
  ]) {
    lines.cells.set(row, 3, {
      type: 'number',
      value,
      formatKind: 'currency',
      numberFormat:
        planningFailure === 'currency-conflict' ? '[$CAD-1009]0.00' : '$0.00',
    });
  }
  const book = createWorkbook([stock, lines]);
  const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(book);
  const intent = {
    ...stagedIntent,
    goal: 'Record sales against opening stock',
    activities: [
      {
        label: 'Record sales',
        status: 'inferred',
        evidence: [{ region: 'r2' }],
      },
    ],
    regions: [
      ...stagedIntent.regions,
      { region: 'r2', role: 'history', visibility: 'visible' },
    ],
    sales: { stockRegion: 'r1', historyRegion: 'r2' },
    history: { kind: 'rows', region: 'r2' },
  };
  answer = (index) => {
    if (index === 0) return intent;
    if (scenario === 'currency-required')
      throw new Error(
        'An otherwise verified binding needs the owner’s currency',
      );
    return {
      ...stagedBindings,
      lookups: [{ region: 'r1', column: 'r1c1' }],
      links: [
        {
          fromRegion: 'r2',
          fromColumn: 'r2c1',
          toRegion: 'r1',
          toColumn: 'r1c1',
        },
      ],
      sales: {
        onHand: 'r1c2',
        product: 'r2c1',
        quantity: 'r2c2',
        unitPrice: 'r2c3',
        currency: 'USD',
        scale: 2,
      },
    };
  };
  const started = await service.start(
    h.owner,
    new Request('http://shell/api/shell/import', {
      method: 'POST',
      body: bytes as BodyInit,
    }),
  );
  const runner = await worker();
  const failed = await end();
  expect(failed).toMatchObject({
    status:
      planningFailure === 'currency-conflict' ? 'failed' : 'clarification',
    reason: 'workbook',
    planningFailure,
    note:
      planningFailure === 'currency-conflict'
        ? 'app_shell.workbook_design.currency_conflict'
        : 'app_shell.workbook_design.currency_missing',
  });
  if (planningFailure === 'currency-required')
    expect(failed).toMatchObject({
      state: 'clarification',
      step: 'clarification',
      stopReason: null,
      canSpecifyCurrency: true,
    });
  expect(failed.noteReason).toBeUndefined();
  expect(failed.proof).toBeUndefined();
  expect(calls).toBe(scenario === 'currency-required' ? 1 : 2);
  expect(await getDraftSlot()).toBeNull();
  expect((await getHost()).def.models).toEqual({});
  const row = await importRow();
  const source = join(h.dir, 'imports', `${row.id}.xlsx`);
  expect(readFileSync(source)).toEqual(Buffer.from(bytes));
  const input = { id: started.id, revision: failed.revision, currency: 'CAD' };
  if (planningFailure === 'currency-conflict') {
    expect(failed).not.toHaveProperty('canSpecifyCurrency');
    await expect(
      service.action(h.owner, 'revise', input),
    ).rejects.toMatchObject({
      code: 'refused',
      details: { reason: 'changed' },
    });
    expect(readFileSync(source)).toEqual(Buffer.from(bytes));
    return;
  }
  expect(failed).toMatchObject({ canSpecifyCurrency: true });
  if (needsModel) {
    const initialModel = answer;
    connected = false;
    await expect(
      service.action(h.owner, 'revise', input),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('Connect your assistant'),
    });
    expect(await service.current(h.owner)).toMatchObject({
      id: input.id,
      revision: input.revision,
    });
    expect(calls).toBe(2);
    connected = true;
    answer = () => {
      throw new Error('Assistant disconnected before binding');
    };
    await service.action(h.owner, 'revise', input);
    const unavailable = await end();
    expect(unavailable).toMatchObject({ status: 'failed', reason: 'engine' });
    connected = false;
    await expect(service.action(h.owner, 'retry')).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('Connect your assistant'),
    });
    expect(await service.current(h.owner)).toMatchObject({
      id: unavailable.id,
    });
    const refusedCalls = calls;
    connected = true;
    answer = initialModel;
    await service.action(h.owner, 'retry');
    expect(await end()).toMatchObject({
      status: 'review',
      proof: { ok: true },
      proposal: { money: { currency: 'CAD' } },
    });
    expect(calls).toBe(refusedCalls + 1);
    expect(readFileSync(source)).toEqual(Buffer.from(bytes));
    return;
  }
  await expect(service.action(h.member, 'revise', input)).rejects.toMatchObject(
    { status: 403 },
  );
  await expect(
    service.action({ ...h.owner, tenantId: randomUUID() }, 'revise', input),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.action(h.owner, 'revise', { ...input, revision: randomUUID() }),
  ).rejects.toMatchObject({ code: 'refused' });
  await expect(
    service.action(h.owner, 'revise', { ...input, note: 'Use CAD' }),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    service.action(h.owner, 'revise', { ...input, currency: 'ZZZ' }),
  ).rejects.toMatchObject({ status: 400 });
  await runner.stop();
  writeFileSync(
    source,
    Buffer.concat([Buffer.from(bytes), Buffer.from('changed')]),
  );
  await expect(service.action(h.owner, 'revise', input)).rejects.toMatchObject({
    status: 409,
  });
  writeFileSync(source, bytes);
  connected = false;
  await service.action(h.owner, 'revise', input);
  const admitted = await service.current(h.owner);
  expect(admitted?.revision).not.toBe(input.revision);
  expect(admitted).not.toHaveProperty('planningFailure');
  expect(admitted).not.toHaveProperty('canSpecifyCurrency');
  expect(admitted).not.toHaveProperty('revisionInput');
  const saved = await importRow();
  expect(JSON.parse(saved.detail).revisionInput).toMatchObject({
    currency: 'CAD',
    forced: { intent, revision: admitted?.revision },
  });
  await expect(service.action(h.owner, 'revise', input)).rejects.toMatchObject({
    code: 'refused',
  });
  expect(readFileSync(source)).toEqual(Buffer.from(bytes));

  service.dispose();
  service = install('staged');
  await service.recover();
  answer = () => {
    throw new Error(
      'The currency declaration and verified source data suffice for proof',
    );
  };
  await worker();
  const revised = await end();
  expect(revised).toMatchObject({
    status: 'review',
    proof: { ok: true },
    proposal: {
      money: { currency: 'CAD', scale: 2 },
      history: { rows: 3, revenue: 2300 },
    },
  });
  expect(calls).toBe(1);
  expect(revised).not.toHaveProperty('planningFailure');
  expect((await getHost()).def.models).toEqual({});
  expect(readFileSync(source)).toEqual(Buffer.from(bytes));
  const applyDigest = await digestToApply();
  expect(await runAs(h.owner, () => applyOwnBatch(applyDigest))).toMatchObject({
    status: 'approved',
  });
  const receipts = await AppApprovedImportCollection.create({ db: h.db });
  const receipt = await receipts.get(row.id as string);
  expect(
    verifyApprovedWorkbookEtl(JSON.parse(receipt?.mapping ?? '{}').etl),
  ).toMatchObject({
    decisions: { ownerCurrency: 'CAD', saleHistory: { strategy: 'rows' } },
    bindings: { sales: { currency: 'CAD', scale: 2 } },
  });
}, 120_000);

it.each([
  'review',
  'failed',
] as const)('sets up stock-backed sales from a retained %s without another model call', async (beforeStatus) => {
  service.dispose();
  service = install('staged');
  const stock = sourceSheet('Inventory', [
    ['SKU', 'Available', 'Reorder threshold'],
    ['A', 10, 3],
    ['B', 6, 2],
  ]);
  const lines = sourceSheet('Prior sales', [
    ['SKU', 'Units', 'Rate'],
    ['A', 2, 5],
    ['B', 1, 8],
    ['A', 1, 5],
  ]);
  for (const [row, value] of [
    [2, 5],
    [3, 8],
    [4, 5],
  ]) {
    lines.cells.set(row, 3, {
      type: 'number',
      value,
      formatKind: 'currency',
      numberFormat: '$0.00',
    });
  }
  const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(
    createWorkbook([stock, lines]),
  );
  answer = () => ({
    ...stagedIntent,
    regions: [
      ...stagedIntent.regions,
      { region: 'r2', role: 'history', visibility: 'visible' },
    ],
    history: { region: 'r2', kind: 'rows' },
    ...(beforeStatus === 'failed'
      ? {
          tasks: [
            {
              key: 'record_sale',
              label: 'Enter sale',
              kind: 'create',
              region: 'r2',
            },
          ],
        }
      : {}),
  });
  await service.start(
    h.owner,
    new Request('http://shell/api/shell/import', {
      method: 'POST',
      body: bytes as BodyInit,
    }),
  );
  if (beforeStatus === 'review') {
    // This is an admitted v2 upload from before the unified ledger rollout.
    const admitted = await importRow();
    const { salesProjection: _salesProjection, ...previous } = JSON.parse(
      admitted.detail,
    );
    admitted.detail = JSON.stringify(previous);
    await admitted.save();
  }
  await worker();
  const initial = await end();
  expect(initial.status).toBe(beforeStatus);
  expect(initial.proposal).toBeUndefined();
  const [setup] = initial.saleSetups ?? [];
  expect(setup?.balances.map(({ label }) => label)).toEqual([
    'Available',
    'Reorder threshold',
  ]);
  const request = {
    id: initial.id,
    revision: initial.revision,
    saleSetup: { id: setup.id, onHand: setup.balances[0].id, currency: 'CAD' },
  };
  const beforeCalls = calls;
  await expect(
    service.action(h.member, 'revise', request),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.action(h.owner, 'revise', {
      ...request,
      saleSetup: { ...request.saleSetup, onHand: 'r2c1' },
    }),
  ).rejects.toMatchObject({ code: 'refused' });
  const notifications: string[] = [];
  const off = subscribe((event) => {
    if (event.type === 'changes') notifications.push(event.status);
  });
  try {
    await service.action(h.owner, 'revise', request);
    const revised = await end();
    expect(revised).toMatchObject({
      status: 'review',
      proof: { ok: true },
      proposal: {
        money: { currency: 'CAD' },
        history: { rows: 3, revenue: 2300 },
      },
    });
    expect(revised.proposal?.projection).toBe(
      beforeStatus === 'review' ? undefined : 'unified-sale-v1',
    );
    expect(revised.id).not.toBe(initial.id);
    expect(revised.saleSetups).toBeUndefined();
    expect(calls).toBe(beforeCalls);
    expect(notifications).not.toContain('discarded');
    expect((await getHost()).def.models).toEqual({});
    await expect(
      service.action(h.owner, 'revise', request),
    ).rejects.toMatchObject({ code: 'refused' });
  } finally {
    off();
  }
}, 120_000);

it(
  'replays interrupted unified Sales seeding, approves its mapping, and posts stock only for a new sale',
  async () => {
    service.dispose();
    service = install('staged');
    const stock = sourceSheet('Stock', [
      ['SKU', 'Available'],
      ['A', 10],
      ['B', 6],
    ]);
    const lines = sourceSheet('History', [
      ['SKU', 'Units', 'Rate (CAD)'],
      ['A', 2, 5],
      ['B', 1, 8],
      ['A', 1, 5],
    ]);
    const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(
      createWorkbook([stock, lines]),
    );
    answer = () => ({
      ...stagedIntent,
      goal: 'Review and record stock-backed sales',
      regions: [
        ...stagedIntent.regions,
        { region: 'r2', role: 'history', visibility: 'visible' },
      ],
      tasks: [
        ...stagedIntent.tasks,
        {
          key: 'browse_history',
          label: 'Browse historical lines',
          kind: 'browse',
          region: 'r2',
        },
      ],
      sales: { stockRegion: 'r1', historyRegion: 'r2' },
      history: { kind: 'rows', region: 'r2' },
      reports: [
        {
          key: 'past_units',
          label: 'Past units',
          region: 'r2',
          operation: 'sum',
          field: 'r2c2',
        },
      ],
    });
    const initialize = AppHost.prototype.initializeWorkbookSalePosting;
    let stoppingAfterSeed = true;
    vi.spyOn(
      AppHost.prototype,
      'initializeWorkbookSalePosting',
    ).mockImplementation(async function (
      this: AppHost,
      ...args: Parameters<AppHost['initializeWorkbookSalePosting']>
    ) {
      if (stoppingAfterSeed) {
        stoppingAfterSeed = false;
        await hold();
        throw new Error(
          'Test interruption between Sales seeding and the posting guard',
        );
      }
      return initialize.apply(this, args);
    });
    const started = await service.start(
      h.owner,
      new Request('http://shell/api/shell/import', {
        method: 'POST',
        body: bytes as BodyInit,
      }),
    );
    const runner = await worker();
    await until(
      async () =>
        Boolean(release) ||
        ['failed', 'review'].includes(
          (await service.current(h.owner))?.status ?? '',
        ),
    );
    try {
      const held = await getDraftSlot();
      if (!held?.hold || !held.host)
        throw new Error('The import draft must still be held');
      expect(held.host.def.salePosting).toBeUndefined();
      const sale = Object.entries(held.host.def.models).find(
        ([, model]) => model.label === 'Sales',
      )?.[0];
      if (!sale) throw new Error('Missing staged Sales');
      expect(await held.host.countRows(hostOwner(held.host), sale)).toBe(3);
      expect((await getHost()).def.models).toEqual({});
      expect(await service.action(h.owner, 'stop')).toEqual({ ok: true });
    } finally {
      release?.();
    }
    await until(async () => runner.activeJobCount() === 0);
    expect(await getDraftSlot()).toBeNull();
    const row = await importRow();
    const path = join(h.dir, 'imports', `${row.id}.xlsx`);
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));

    await runner.stop();
    service.dispose();
    await closeHost();
    configureShell({ db: async () => h.db, dataRoot: async () => h.dir });
    service = install('staged');
    await service.recover();
    expect(await service.current(h.owner)).toMatchObject({
      id: started.id,
      status: 'paused',
    });
    await service.action(h.owner, 'resume');
    await worker();
    const review = await end();
    expect(review).toMatchObject({
      status: 'review',
      proof: { ok: true, loaded: { stock: 2, history: 3 } },
      proposal: {
        projection: 'unified-sale-v1',
        history: { revenue: 2300, rows: 3 },
        unifiedSales: {
          grouping: 'rows',
          sales: 3,
          items: 3,
          sourceTables: ['history'],
        },
      },
    });
    const sale = review.proposal?.saleModel;
    const line = review.proposal?.lineModel;
    const report = review.proposal?.unifiedSales?.revenueReport;
    if (!sale || !line || !report)
      throw new Error('Missing proved Sales and revenue');
    expect(review.design?.experience.navigation).toEqual(
      expect.arrayContaining([
        { model: 'History', visible: false, internal: true },
        { model: line, visible: false, internal: true },
        { model: sale, visible: true },
      ]),
    );
    expect(review.design?.experience.tasks).toContainEqual({
      id: 'browse_history',
      label: 'Browse sales',
      kind: 'browse',
      model: sale,
    });
    expect(review.plan?.reports ?? []).toEqual([]);
    expect(calls).toBe(1);
    expect((await getHost()).def.models).toEqual({});
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
    const draft = await hostFor('draft');
    expect(Object.keys(draft.def.reports ?? {})).toEqual([report]);
    expect(await draft.runReport(hostOwner(draft), report)).toMatchObject({
      rows: [{ revenue: 2300 }],
    });
    const waiting = await runAs(h.owner, () => changesState());
    const guard = waiting.cards.find(({ commands }) =>
      commands.some(({ type }) => type === 'defineSalePosting'),
    );
    if (!guard) throw new Error('Missing posting guard card');
    await runAs(h.owner, () => removeChangeCard(guard.id));
    const incompleteDigest = await digestToApply();
    const incomplete = await runAs(h.owner, () => changesState());
    if (incomplete.canApply) {
      const approval = await runAs(h.owner, () =>
        requestApply(incompleteDigest, h.owner.id),
      );
      expect(
        await runAs(h.owner, () =>
          decideApproval(approval.approvalId, true, h.owner),
        ),
      ).toMatchObject({ status: 'failed' });
    } else {
      await expect(
        runAs(h.owner, () => requestApply(incompleteDigest, h.owner.id)),
      ).rejects.toMatchObject({
        code: 'refused',
        details: { reason: 'blocked' },
      });
    }
    const receipts = await AppApprovedImportCollection.create({ db: h.db });
    expect(await receipts.get(row.id as string)).toBeNull();
    expect((await getHost()).def.models).toEqual({});
    await runAs(h.owner, () => restoreChangeCard(guard.id));
    const finalDigest = await digestToApply();
    expect((await runAs(h.owner, () => changesState())).blockers).toEqual([]);
    expect(
      await runAs(h.owner, () => applyOwnBatch(finalDigest)),
    ).toMatchObject({
      status: 'approved',
    });

    const persisted = await receipts.get(row.id as string);
    const mapping = JSON.parse(persisted?.mapping ?? '{}');
    expect(mapping).toMatchObject({
      format: 2,
      etl: {
        version: 1,
        decisions: { saleHistory: { strategy: 'rows' } },
        source: {
          prefixFingerprints: {
            history: {
              endRow: 4,
              digest: expect.stringMatching(/^[a-f0-9]{64}$/),
            },
          },
        },
      },
      source: { digest: createHash('sha256').update(bytes).digest('hex') },
      salesProjection: {
        version: 1,
        grouping: 'rows',
        sales: 3,
        items: 3,
        revenue: 2300,
        engine: {
          sale: { model: sale },
          line: { model: line },
          revenue: { report },
        },
      },
      tables: expect.arrayContaining([
        expect.objectContaining({
          key: 'history',
          engine: {
            model: 'History',
            table: expect.any(String),
            version: expect.any(Number),
          },
        }),
      ]),
    });
    const live = await getHost();
    const owner = hostOwner(live);
    expect(await live.countRows(owner, sale)).toBe(3);
    expect(await live.countRows(owner, line)).toBe(3);
    const balances = async () =>
      Object.fromEntries(
        (await live.list(owner, 'Stock')).map((item) => [
          item.sku,
          item.available,
        ]),
      );
    const products = Object.fromEntries(
      (await live.list(owner, 'Stock')).map((item) => [item.sku, item.id]),
    );
    expect(await balances()).toEqual({ A: 10, B: 6 });
    const [historical] = await live.list(owner, sale);
    expect(await live.postSale(owner, String(historical.id))).toMatchObject({
      alreadyPosted: true,
    });
    expect(await balances()).toEqual({ A: 10, B: 6 });
    const newSale = await live.create(owner, sale, { name: 'Counter sale' });
    await live.create(owner, line, {
      sale: newSale.id,
      product: products.A,
      quantity: 2,
      unitPrice: 500,
    });
    await live.create(owner, line, {
      sale: newSale.id,
      product: products.B,
      quantity: 1,
      unitPrice: 800,
    });
    expect(await live.runReport(owner, report)).toMatchObject({
      rows: [{ revenue: 2300 }],
    });
    expect(await live.postSale(owner, String(newSale.id))).toMatchObject({
      gross: 1800,
      alreadyPosted: false,
    });
    expect(await live.postSale(owner, String(newSale.id))).toMatchObject({
      gross: 1800,
      alreadyPosted: true,
    });
    expect(await balances()).toEqual({ A: 8, B: 5 });
    expect(await live.runReport(owner, report)).toMatchObject({
      rows: [{ revenue: 4100 }],
    });
    await closeHost();
    configureShell({ db: async () => h.db, dataRoot: async () => h.dir });
    const reopened = await getHost();
    expect(await reopened.runReport(hostOwner(reopened), report)).toMatchObject(
      {
        rows: [{ revenue: 4100 }],
      },
    );
    expect((await receipts.get(row.id as string))?.mapping).toBe(
      persisted?.mapping,
    );
  },
  SEEDING_TEST_TIMEOUT_MS,
);

it(
  'rechecks a source-backed grouping revision and publishes its exact executable choices',
  async () => {
    service.dispose();
    const connected = vi.fn(async () => {});
    service = install('staged', connected);
    const stock = sourceSheet('Stock', [
      ['SKU', 'Available'],
      ['A', 10],
      ['B', 6],
    ]);
    const lines = sourceSheet('History', [
      ['SKU', 'Units', 'Rate (CAD)', 'Customer', 'Sale Date'],
      ['A', 2, 5, 'Alex', '2025-12-14'],
      ['B', 1, 8, 'Alex', '2025-12-14'],
      ['A', 1, 5, 'Charlie', '2025-12-14'],
      ['B', 1, 8, 'Charlie', '2025-12-14'],
      ['A', 1, 5, 'Market', '2025-12-14'],
      ['B', 1, 8, 'Market', '2025-12-14'],
    ]);
    for (const row of [2, 3, 4, 5, 6, 7])
      lines.cells.set(row, 5, {
        type: 'date',
        value: new Date('2025-12-14T00:00:00.000Z'),
      });
    const seller = sourceSheet('Business setup', [
      ['Seller business name', '山川農園'],
      ['Seller business address', '京都府京都市'],
    ]);
    const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(
      createWorkbook([seller, stock, lines]),
    );
    answer = () => ({
      ...stagedIntent,
      goal: 'Review prior sales and record new sales against stock',
      regions: [
        ...stagedIntent.regions,
        { region: 'r2', role: 'history', visibility: 'visible' },
      ],
      sales: { stockRegion: 'r1', historyRegion: 'r2' },
      history: { kind: 'rows', region: 'r2' },
    });
    await service.start(
      h.owner,
      new Request('http://shell/api/shell/import', {
        method: 'POST',
        body: bytes as BodyInit,
      }),
    );
    await worker();
    const review = await end();
    expect(review).toMatchObject({
      status: 'review',
      saleHistoryDecision: { strategy: 'rows' },
      proposal: { unifiedSales: { sales: 6, items: 6, grouping: 'rows' } },
    });
    expect(review.businessSetup).toMatchObject({
      confirmed: {},
      suggestions: [
        {
          key: 'organizationName',
          value: '山川農園',
          sheet: 'Business setup',
          cell: 'B1',
        },
        {
          key: 'organizationAddress',
          value: '京都府京都市',
          sheet: 'Business setup',
          cell: 'B2',
        },
      ],
    });
    expect(texts.join(' ')).not.toContain('山川農園');
    const choices = review.importDecisions?.saleHistory;
    const buyer = choices?.buyerColumns.find(
      ({ label }) => label === 'Customer',
    );
    const day = choices?.dateColumns.find(({ label }) => label === 'Sale Date');
    const charlie = buyer?.separateBuyers.find(
      ({ label }) => label === 'Charlie',
    );
    const alex = buyer?.separateBuyers.find(({ label }) => label === 'Alex');
    if (!choices || !buyer || !day || !charlie || !alex)
      throw new Error('Missing approved source-backed grouping choices');
    expect(buyer.separateBuyers.map(({ label }) => label)).not.toContain(
      'Market',
    );
    const input = {
      id: review.id,
      revision: review.revision,
      saleHistory: {
        strategy: 'customer-date',
        pairId: choices.pairId,
        buyerColumn: buyer.id,
        dateColumn: day.id,
        separateBuyerKeys: [charlie.key],
      },
    };
    await expect(
      service.action(h.member, 'revise', input),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.action({ ...h.owner, tenantId: randomUUID() }, 'revise', input),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.action(h.owner, 'revise', {
        ...input,
        note: 'Group these sales',
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.action(h.owner, 'revise', {
        ...input,
        saleHistory: { ...input.saleHistory, pairId: '00'.repeat(32) },
      }),
    ).rejects.toMatchObject({
      code: 'refused',
      details: { reason: 'changed' },
    });
    expect(await service.current(h.owner)).toMatchObject({
      id: review.id,
      revision: review.revision,
    });
    const oldDigest = await digestToApply();
    const oldApply = await runAs(h.owner, () =>
      requestApply(oldDigest, h.owner.id),
    );
    const beforeCalls = calls;
    connected.mockRejectedValue(new Error('Assistant disconnected'));
    await service.action(h.owner, 'revise', input);
    const grouped = await end();
    expect(grouped).toMatchObject({
      status: 'review',
      proof: { ok: true },
      saleHistoryDecision: input.saleHistory,
      proposal: {
        history: { rows: 6, revenue: 4400 },
        unifiedSales: { sales: 5, items: 6, grouping: 'customer-date' },
      },
    });
    expect(grouped.revision).not.toBe(review.revision);
    expect(grouped).not.toHaveProperty('etl');
    expect(calls).toBe(beforeCalls);
    expect(
      await runAs(h.owner, () =>
        decideApproval(oldApply.approvalId, true, h.owner),
      ),
    ).toMatchObject({ status: 'failed' });
    expect((await getHost()).def.models).toEqual({});
    await expect(
      service.action(h.owner, 'revise', input),
    ).rejects.toMatchObject({
      code: 'refused',
      details: { reason: 'changed' },
    });
    expect(grouped.businessSetup).toMatchObject({
      settingsRevision: 0,
      required: ['organizationName', 'organizationAddress'],
      confirmed: {},
    });
    expect(grouped.businessSetup?.suggestions).toEqual(
      review.businessSetup?.suggestions,
    );
    const pendingImport = await importRow();
    const sealedDetail = pendingImport.detail;
    try {
      const stale = JSON.parse(sealedDetail);
      stale.businessEvidence.revision = 'other-revision';
      pendingImport.detail = JSON.stringify(stale);
      await pendingImport.save();
      expect(
        (await service.current(h.owner))?.businessSetup?.suggestions,
      ).toBeUndefined();
    } finally {
      pendingImport.detail = sealedDetail;
      await pendingImport.save();
    }
    expect(getBusinessSettings((await getHost()).def)).toBeUndefined();
    await runAs(h.owner, () => changesState());
    await flushChecks();
    const unconfirmed = await runAs(h.owner, () => changesState());
    expect(unconfirmed.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'business_setup_required' }),
      ]),
    );
    await expect(
      runAs(h.owner, () => requestApply(unconfirmed.digest, h.owner.id)),
    ).rejects.toMatchObject({ details: { reason: 'blocked' } });
    await expect(
      service.action(h.owner, 'confirm-business-setup', setupRequest(review)),
    ).rejects.toMatchObject({ details: { reason: 'changed' } });
    await expect(
      service.action(h.member, 'confirm-business-setup', setupRequest(grouped)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.action(h.owner, 'confirm-business-setup', {
        ...setupRequest(grouped),
        patch: { ...farmIdentity, invoiceTax: { mode: 'none' } },
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(getBusinessSettings((await getHost()).def)).toBeUndefined();
    configureChecks({ delayMs: 60_000 });
    const rechecking = await (async () => {
      try {
        await service.action(
          h.owner,
          'confirm-business-setup',
          setupRequest(grouped),
        );
        return await runAs(h.owner, () => changesState());
      } finally {
        configureChecks({});
      }
    })();
    expect(rechecking).toMatchObject({ checkState: 'stale', canApply: false });
    expect(rechecking.blockers).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'business_setup_required' }),
      ]),
    );
    const groupedDigest = await digestToApply();
    expect((await service.current(h.owner))?.businessSetup).toMatchObject({
      confirmed: farmIdentity,
      missing: [],
    });
    expect(
      await runAs(h.owner, () => applyOwnBatch(groupedDigest)),
    ).toMatchObject({
      status: 'approved',
    });
    const row = await importRow();
    const receipts = await AppApprovedImportCollection.create({ db: h.db });
    const stored = await receipts.get(row.id as string);
    const mapping = JSON.parse(stored?.mapping ?? '{}');
    expect(getBusinessSettings((await getHost()).def)).toMatchObject({
      values: farmIdentity,
    });
    expect(JSON.stringify(mapping)).not.toContain(
      farmIdentity.organizationName,
    );
    expect(JSON.stringify(mapping)).not.toContain('山川農園');
    expect((await service.current(h.owner))?.businessSetup).toBeUndefined();
    expect((await importRow()).detail).not.toContain('山川農園');
    expect(mapping).toMatchObject({
      format: 2,
      salesProjection: {
        grouping: 'customer-date',
        sales: 5,
        items: 6,
        revenue: 4400,
      },
    });
    const etl = verifyApprovedWorkbookEtl(mapping.etl);
    expect(etl).toMatchObject({
      revision: grouped.revision,
      source: { businessSetup: { version: 1, sheets: ['Business setup'] } },
      decisions: {
        saleHistory: input.saleHistory,
        groupBuyerKeys: [alex.key],
      },
      plan: {
        engineNames: {
          tables: { history: { fields: { customer: 'customer' } } },
        },
      },
    });
    if (!etl) throw new Error('Missing verified published ETL');
    expect(
      verifyApprovedWorkbookEtl({
        ...etl,
        decisions: { saleHistory: { strategy: 'rows' } },
      }),
    ).toBeUndefined();

    const live = await getHost();
    const publicationVersion = live.version;
    await live.execute(
      hostOwner(live),
      { type: 'undo', version: publicationVersion },
      { author: h.owner.id },
    );
    expect(getBusinessSettings(live.def)).toBeUndefined();
    const saleModel = grouped.proposal?.saleModel;
    if (!saleModel) throw new Error('Expected the approved Sales model.');
    expect(await live.countRows(hostOwner(live), saleModel)).toBe(5);
    const refreshUpload = (body: Uint8Array) =>
      new Request('http://shell/api/shell/import/refresh', {
        method: 'POST',
        body: body as BodyInit,
      });
    await expect(
      stageWorkbookRefresh(h.owner, row.id as string, refreshUpload(bytes)),
    ).resolves.toEqual({ status: 'unchanged' });
    expect(mapping.publication).toMatchObject({
      current: publicationVersion,
      sourceVersion: live.version,
    });
    expect(
      mapping.publication.cards.flatMap(
        ({ versions }: { versions: number[] }) => versions,
      ),
    ).not.toContain(publicationVersion);

    // A new settings revision does not replace the workbook checkpoint.
    const update = await runAs(h.owner, () =>
      runCommand(
        {
          type: 'setBusinessSettings',
          expectedRevision: 0,
          patch: { organizationName: 'Renamed Test Farm' },
        },
        h.owner,
      ),
    );
    expect(update).toMatchObject({ status: 'change_waiting' });
    await runAs(h.owner, async () => applyOwnBatch(await digestToApply()));
    const updatedSettings = getBusinessSettings(live.def);
    expect(updatedSettings?.values.organizationName).toBe('Renamed Test Farm');
    for (const [index, value] of ['A', 1, 5, 'Later customer'].entries())
      lines.cells.set(8, index + 1, {
        value,
        type: typeof value === 'number' ? 'number' : 'text',
      });
    lines.cells.set(8, 5, {
      type: 'date',
      value: new Date('2025-12-15T00:00:00Z'),
    });
    seller.cells.set('B1', { type: 'text', value: 'Changed in workbook' });
    const xlsx = await getSpreadsheets({ type: 'xlsx' });
    const appended = await xlsx.write(createWorkbook([seller, stock, lines]));
    await expect(
      stageWorkbookRefresh(h.owner, row.id as string, refreshUpload(appended)),
    ).resolves.toMatchObject({ status: 'review', sales: 1, items: 1 });
    await runAs(h.owner, async () => applyOwnBatch(await digestToApply()));
    expect(getBusinessSettings(live.def)).toEqual(updatedSettings);
    expect(await live.countRows(hostOwner(live), saleModel)).toBe(6);
    expect((await receipts.get(row.id as string))?.mapping).toBe(
      stored?.mapping,
    );
    const withoutSetupSheet = await xlsx.write(createWorkbook([stock, lines]));
    await expect(
      stageWorkbookRefresh(
        h.owner,
        row.id as string,
        refreshUpload(withoutSetupSheet),
      ),
    ).resolves.toEqual({ status: 'unchanged' });
  },
  SEEDING_TEST_TIMEOUT_MS,
);

it('offers safe operations during clarification of an accepted design', async () => {
  service.dispose();
  service = install('staged');
  const checkPlan = spreadsheetImport.checkPlan;
  // Simulate a single plan-stage refusal after the accepted design was
  // committed. Use the real plan checker and SQLite proof for the revision.
  vi.spyOn(spreadsheetImport, 'checkPlan').mockImplementationOnce(
    (...args) => ({
      ...checkPlan(...args),
      ok: false,
    }),
  );
  answer = () => browseRelatedIntent;
  await service.start(h.owner, await contactsRequest('verified-link'));
  await worker();
  const failed = await end();
  expect(failed).toMatchObject({
    status: 'failed',
    reason: 'plan',
    canRequestRevision: true,
    operationChoices: [expect.objectContaining({ kind: 'related' })],
  });
  expect(failed.proof).toBeUndefined();
  const [operation] = failed.operationChoices ?? [];
  const callsBeforeChoice = calls;
  await service.action(h.owner, 'revise', {
    id: failed.id,
    revision: failed.revision,
    choice: operation.id,
  });
  expect(await end()).toMatchObject({ status: 'review', proof: { ok: true } });
  expect(calls).toBe(callsBeforeChoice);
  expect((await getHost()).def.models).toEqual({});
}, 90_000);

it(
  'keeps receipt lines separate across restart and requires a fresh owner Apply',
  async () => {
    service.dispose();
    service = install('staged');
    answer = () => receiptIntent;
    const started = await service.start(
      h.owner,
      await contactsRequest(undefined, true),
    );
    const runner = await worker();
    const review = await end();
    expect(review).toMatchObject({
      status: 'review',
      id: started.id,
      canKeepHistoryRows: true,
      design: { history: { kind: 'receipts', lines: 3, headers: 2 } },
    });
    const input = {
      id: review.id,
      revision: review.revision,
      choice: 'keep-history-rows',
    };
    await expect(
      service.action(h.member, 'revise', input),
    ).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      service.action(h.owner, 'revise', { ...input, choice: 'unknown' }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.action(h.owner, 'revise', {
        ...input,
        note: 'Regroup these receipts',
      }),
    ).rejects.toMatchObject({ status: 400 });
    const row = await importRow();
    const source = join(h.dir, 'imports', `${row.id}.xlsx`);
    const oldDigest = await digestToApply();
    const oldApply = await runAs(h.owner, () =>
      requestApply(oldDigest, h.owner.id),
    );
    await runner.stop();

    service.dispose();
    const unavailable = vi.fn(async () => {
      throw new Error('Assistant unavailable');
    });
    service = install('staged', unavailable);
    const callsBeforeChoice = calls;
    answer = () => {
      throw new Error('Row history uses proved bindings');
    };
    await service.action(h.owner, 'revise', input);
    expect(unavailable).not.toHaveBeenCalled();
    const admitted = await service.current(h.owner);
    expect(admitted).toMatchObject({ status: 'running' });
    expect(admitted?.revision).not.toBe(review.revision);
    expect(admitted).not.toHaveProperty('canKeepHistoryRows');
    expect(admitted).not.toHaveProperty('revisionInput');
    expect(JSON.parse((await importRow()).detail).revisionInput).toMatchObject({
      choice: input.choice,
      forced: {
        revision: admitted?.revision,
        intent: { ...receiptIntent, history: { kind: 'rows', region: 'r2' } },
      },
    });
    const staleApproval = await runAs(h.owner, () =>
      decideApproval(oldApply.approvalId, true, h.owner),
    );
    expect(staleApproval.status).toBe('failed');
    expect((await getHost()).def.models).toEqual({});

    service.dispose();
    await closeHost();
    configureShell({ db: async () => h.db, dataRoot: async () => h.dir });
    service = install('staged', unavailable);
    await service.recover();
    await worker();
    const revised = await end();
    expect(revised).toMatchObject({
      status: 'review',
      revision: admitted?.revision,
      proof: { ok: true },
      design: { history: { kind: 'rows' } },
    });
    expect(revised.id).not.toBe(review.id);
    expect(revised).not.toHaveProperty('canKeepHistoryRows');
    expect(calls).toBe(callsBeforeChoice);
    await expect(
      service.action(h.owner, 'revise', input),
    ).rejects.toMatchObject({
      code: 'refused',
      details: { reason: 'changed' },
    });
    expect(existsSync(source)).toBe(true);
    expect((await getHost()).def.models).toEqual({});
    const history = revised.plan?.tables.find(
      (table) => table.key === 'past_orders',
    );
    if (!history) throw new Error('Missing original-row history table');
    expect(revised.plan?.tables).toHaveLength(2);
    const applyDigest = await digestToApply();
    expect(
      await runAs(h.owner, () => applyOwnBatch(applyDigest)),
    ).toMatchObject({
      status: 'approved',
    });
    const live = await getHost();
    const rows = await live.list(hostOwner(live), importModelName(history.key));
    expect(
      rows.map((record) => [
        record[importFieldName('receipt_id')],
        record[importFieldName('item')],
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['R100', 'Tea'],
        ['R100', 'Coffee'],
        ['R200', 'Sugar'],
      ]),
    );
    expect(rows).toHaveLength(3);
  },
  SEEDING_TEST_TIMEOUT_MS,
);

it('checks the exact source for a failed receipt design and only calls for unresolved bindings', async () => {
  service.dispose();
  service = install('staged');
  answer = (index) =>
    index === 0 ? withReceiptHistory(relatedIntent, 'r3') : { invalid: true };
  await service.start(h.owner, await contactsRequest('ambiguous-link', true));
  await worker();
  const failed = await end();
  expect(failed).toMatchObject({
    status: 'failed',
    reason: 'plan',
    canKeepHistoryRows: true,
  });
  const row = await importRow();
  const input = {
    id: failed.id,
    revision: failed.revision,
    choice: 'keep-history-rows',
  };
  const stored = JSON.parse(row.detail);
  row.detail = JSON.stringify({
    ...stored,
    acceptedIntent: { ...stored.acceptedIntent, catalogDigest: 'changed' },
  });
  await row.save();
  await expect(service.action(h.owner, 'revise', input)).rejects.toMatchObject({
    code: 'refused',
    details: { reason: 'changed' },
  });
  const file = join(h.dir, 'imports', `${row.id}.xlsx`);
  const bytes = readFileSync(file);
  unlinkSync(file);
  await expect(service.action(h.owner, 'revise', input)).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining('saved workbook is unavailable'),
  });
  expect(await service.current(h.owner)).toMatchObject({
    id: failed.id,
    revision: failed.revision,
    status: 'failed',
  });
  expect((await getHost()).def.models).toEqual({});
  writeFileSync(file, bytes);
  // Polling the failed run may reconcile and save the row while the file
  // is missing. Restore the fixture on the current optimistic revision.
  const restored = await importRow();
  restored.detail = JSON.stringify(stored);
  await restored.save();
  const callsBeforeChoice = calls;
  answer = () => relatedBindings;
  await service.action(h.owner, 'revise', input);
  expect(await end()).toMatchObject({
    status: 'review',
    design: { history: { kind: 'rows' } },
    proof: { ok: true },
  });
  expect(calls).toBe(callsBeforeChoice + 1);
  expect(texts.at(-1)).toContain('Choose only the workbook bindings');
}, 90_000);

it('tracks both stages and seals Contacts for owner Apply with only a design call', async () => {
  // Leave an actual legacy run in the same database as the staged run.
  const legacy = await service.start(h.owner, await request());
  await service.action(h.owner, 'cancel');
  service.dispose();
  service = install('staged');
  testEngine = 'codex';
  answer = (index) => (index === 0 ? stagedIntent : stagedBindings);
  const started = await service.start(h.owner, await contactsRequest());
  await worker();
  const review = await end();
  expect(review).toMatchObject({
    plannerVersion: 2,
    status: 'review',
    revision: expect.any(String),
    proof: { ok: true },
    design: { design: { goal: stagedIntent.goal } },
  });
  expect(review.progress?.map((entry) => entry.stage)).toEqual([
    'reading',
    'designing',
    'binding',
    'checking',
    'loading',
    'proving',
    'review',
  ]);
  expect(review).not.toHaveProperty('acceptedIntent');
  expect(review).not.toHaveProperty('businessSetup');
  expect(review).not.toHaveProperty('canKeepHistoryRows');
  expect(review).not.toHaveProperty('catalogDigest');
  expect(review).not.toHaveProperty('origin');
  expect(review.design).not.toHaveProperty('sourceCaptions');
  expect(await getAiRun(h.db, legacy.id)).toMatchObject({
    definitionKey: 'app-shell.import',
    status: 'cancelled',
  });
  expect(await getAiRun(h.db, started.id)).toMatchObject({
    definitionKey: 'app-shell.import.v2',
    status: 'done',
  });
  const row = await importRow();
  expect(JSON.parse(row.detail).acceptedIntent).toMatchObject({
    version: 1,
    ownerId: h.owner.id,
    tenantId: h.owner.tenantId,
    importId: row.id,
    runId: row.runId,
    revision: expect.any(String),
    sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    catalogDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    origin: 'http://shell',
    intent: stagedIntent,
  });
  expect(texts).toHaveLength(1);
  expect(texts[0]).toContain('Design an app that helps the owner work');
  expect(texts[0]).toContain('Owner request: null');
  expect(texts[0]).not.toContain('"lookups"');
  expect(offeredTools).toEqual([[]]);
  const run = await getRunTrajectory(h.db, started.id);
  expect(
    run?.entries.flatMap(({ event }) =>
      event?.type === 'handoff' ? [event.name] : [],
    ),
  ).toEqual(['Design the app']);
  expect(
    run?.entries.flatMap(({ event }) =>
      event?.type === 'check' && event.status === 'passed' ? [event.name] : [],
    ),
  ).toEqual(['Design the app', 'Bind and load']);
  expect(Object.keys((await getHost()).describe().models)).toEqual([]);
  await runAs(h.owner, async () => applyOwnBatch(await digestToApply()));
  expect((await getHost()).describe().models).toHaveProperty('Contacts');
}, 90_000);

it('discloses excluded caption locations after proof without exposing caption text', async () => {
  service.dispose();
  service = install('staged');
  answer = () => stagedIntent;
  await service.start(h.owner, await contactsRequest('caption'));
  await worker();
  const review = await end();
  expect(review).toMatchObject({
    status: 'review',
    proof: { ok: true },
    counts: { loaded: 2 },
    design: { sourceCaptions: [{ sheet: 'Contacts', range: 'A1:A1' }] },
  });
  expect(texts).toHaveLength(1);
  expect(texts[0]).not.toContain(contactsCaption);
  expect(JSON.stringify(review)).not.toContain(contactsCaption);
  expect(review.businessSetup).toBeUndefined();
  expect(JSON.stringify(review)).not.toContain('Contacts example business');
  await runAs(h.owner, async () => applyOwnBatch(await digestToApply()));
  expect((await getHost()).describe().models).toHaveProperty('Contacts');
}, 90_000);

it('refuses a verified binding for unsupported source cells without retrying it', async () => {
  service.dispose();
  service = install('staged');
  answer = (index) => (index === 0 ? stagedIntent : stagedBindings);
  const started = await service.start(
    h.owner,
    await contactsRequest('bad-cell'),
  );
  await worker();
  const failed = await end();
  const run = await getRunTrajectory(h.db, started.id);
  expect(
    run?.entries.flatMap(({ event }) =>
      event?.type === 'check' && event.name === 'Bind and load'
        ? [{ status: event.status, payload: event.payload }]
        : [],
    ),
  ).toEqual([
    expect.objectContaining({
      status: 'failed',
      payload: expect.objectContaining({
        failure: expect.stringContaining('Correct unsupported cells'),
      }),
    }),
  ]);
  expect(failed).toMatchObject({
    status: 'failed',
    reason: 'workbook',
    planningFailure: 'unsupported-source',
    note: expect.stringContaining('Your workbook is saved'),
  });
  expect(texts).toHaveLength(1);
  expect(await getDraftSlot()).toBeNull();
  const row = await importRow();
  expect(existsSync(join(h.dir, 'imports', `${row.id}.xlsx`))).toBe(true);
}, 60_000);

it('uses stage-specific diagnostics to repair an uncertain binding without exposing model output', async () => {
  service.dispose();
  service = install('staged');
  const privateValue = 'private copied schema literal';
  const designDiagnostic =
    'Choose tasks supported by the selected regions and listed links.';
  const bindingDiagnostic =
    'The response described a JSON schema. Return the actual choices as one JSON object.';
  answer = (index) =>
    [
      {
        ...relatedIntent,
        tasks: [{ ...relatedIntent.tasks[0], region: 'invented-id' }],
      },
      relatedIntent,
      { type: 'object', properties: { data: { const: privateValue } } },
      relatedBindings,
    ][index];
  const started = await service.start(
    h.owner,
    await contactsRequest('ambiguous-link'),
  );
  await worker();
  expect(await end()).toMatchObject({ status: 'review', proof: { ok: true } });
  expect(texts).toHaveLength(4);
  expect(texts[1]).toContain(designDiagnostic);
  expect(texts[2]).toContain(
    '{"version":1,"lookups":[],"links":[],"sales":null,"history":null}',
  );
  expect(texts[2]).toContain('Find contact records');
  expect(texts[2]).toContain('Previous check: {}');
  expect(texts[2]).not.toContain('additionalProperties');
  expect(texts[2]).not.toContain(designDiagnostic);
  expect(texts[3]).toContain(bindingDiagnostic);
  expect(texts[3]).not.toContain(designDiagnostic);
  expect(texts.join('\n')).not.toContain(privateValue);
  expect(
    JSON.stringify(await readAiRunCheckpoint(h.db, started.id)),
  ).not.toContain(privateValue);
}, 60_000);

it('replays a committed intent without another design call when the step checkpoint still says call', async () => {
  service.dispose();
  service = install('staged');
  answer = async (index) => {
    if (index === 0) return relatedIntent;
    if (index === 1) await hold();
    return relatedBindings;
  };
  const started = await service.start(
    h.owner,
    await contactsRequest('ambiguous-link'),
  );
  const first = await worker({ shutdownTimeout: 1, leaseTickMs: 10000 });
  await until(async () => !!release);
  const jobs = await SmrtJobCollection.create({ db: h.db });
  const [prior] = await jobs.list({
    where: { dedupeKey: started.id, status: 'running' },
  });
  const checkpoint = await readAiRunCheckpoint(h.db, started.id);
  if (!checkpoint || !isWorkflowCheckpointState(checkpoint.state))
    throw new Error('Missing workflow checkpoint');
  expect(checkpoint.state.stepIndex).toBe(1);
  // Recreate the persisted state on the crash boundary: the intent row
  // committed successfully, but the workflow's call checkpoint did not.
  await saveAiRunCheckpoint(h.db, started.id, {
    expectedRevision: checkpoint.revision,
    state: {
      ...checkpoint.state,
      stepIndex: 0,
      phase: 'call',
      outputs: [],
      pending: null,
    },
  });
  await first.stop();
  unregisterLiveWorker(String(prior.workerId));
  await (await SmrtWorkerCollection.create({ db: h.db })).expireWorker(
    String(prior.workerId),
  );
  service.dispose();
  service = install('staged');
  await worker();
  await service.recover();
  expect((await end()).status).toBe('review');
  expect(
    texts.filter((text) => text.includes('Design an app that helps')),
  ).toHaveLength(1);
  expect(calls).toBe(3);
  release?.();
  await until(async () => first.activeJobCount() === 0);
}, 60_000);

it.each([
  'ownerId',
  'tenantId',
  'origin',
  'catalogDigest',
  'sourceDigest',
])('refuses a binding when its durable accepted intent names a different %s', async (field) => {
  service.dispose();
  service = install('staged');
  answer = async (index) => {
    if (index === 0) return relatedIntent;
    await hold();
    return relatedBindings;
  };
  await service.start(h.owner, await contactsRequest('ambiguous-link'));
  await worker();
  await until(async () => !!release);
  const row = await importRow();
  const stored = JSON.parse(row.detail);
  stored.acceptedIntent[field] = 'foreign-evidence';
  row.detail = JSON.stringify(stored);
  await row.save();
  release?.();
  expect(await end()).toMatchObject({ status: 'failed' });
  expect(await service.current(h.owner)).not.toHaveProperty('proof');
  expect(JSON.stringify(await service.current(h.owner))).not.toContain(
    'foreign-evidence',
  );
  expect(await getDraftSlot()).toBeNull();
}, 30_000);

it('retains a refused binding, carries its design through retry, and makes owner clarification a fresh revision', async () => {
  service.dispose();
  service = install('staged');
  answer = (index) =>
    index === 0 ? relatedIntent : { private: 'discard this invalid output' };
  const started = await service.start(
    h.owner,
    await contactsRequest('ambiguous-link'),
  );
  await worker();
  const failed = await end();
  expect(failed).toMatchObject({
    id: started.id,
    reason: 'plan',
    status: 'failed',
    canRequestRevision: true,
    planningFailure: 'unverified-binding',
    revision: expect.any(String),
    note: expect.stringContaining('which tables or fields belong together'),
  });
  const row = await importRow();
  expect(existsSync(join(h.dir, 'imports', `${row.id}.xlsx`))).toBe(true);
  expect(
    JSON.stringify(await readAiRunCheckpoint(h.db, started.id)),
  ).not.toContain('discard this invalid output');
  await service.action(h.owner, 'retry');
  const again = await end();
  expect(again.id).not.toBe(started.id);
  expect(again).toMatchObject({
    reason: 'plan',
    canRequestRevision: true,
    revision: failed.revision,
  });
  expect(
    texts.filter((text) => text.includes('Design an app that helps')),
  ).toHaveLength(1);

  const next = calls;
  answer = (index) => (index === next ? relatedIntent : relatedBindings);
  const note = 'Rename the landing task Find contacts';
  await expect(
    service.action(h.owner, 'revise', {
      id: started.id,
      revision: failed.revision,
      note,
    }),
  ).rejects.toMatchObject({ code: 'refused', details: { reason: 'changed' } });
  await service.action(h.owner, 'revise', {
    id: again.id,
    revision: again.revision,
    note,
  });
  expect((await end()).status).toBe('review');
  expect(
    texts.slice(-2).every((text) => text.includes(`Owner request: "${note}"`)),
  ).toBe(true);
}, 90_000);

it('allows an owner to clarify a design refusal before an app candidate exists', async () => {
  service.dispose();
  service = install('staged');
  answer = () => ({ arbitrary: 'opaque model output' });
  await service.start(h.owner, await contactsRequest());
  await worker();
  const failed = await end();
  expect(failed).toMatchObject({
    reason: 'plan',
    canRequestRevision: true,
    design: undefined,
    note: expect.stringContaining('Describe what you want to do'),
  });
  expect(failed).not.toHaveProperty('operationChoices');
  const next = calls;
  answer = (index) => (index === next ? stagedIntent : stagedBindings);
  await service.action(h.owner, 'revise', {
    id: failed.id,
    revision: failed.revision,
    note: 'Keep names and email addresses for contact search',
  });
  expect(await end()).toMatchObject({ status: 'review', proof: { ok: true } });
  expect(texts[next]).toContain('Previous validated design: null');
}, 60_000);

it.each([
  [
    'unverified-tasks',
    { ...stagedIntent, tasks: [...stagedIntent.tasks, ...stagedIntent.tasks] },
  ],
  ['invalid-format', { properties: { leaked: 'Private fixture text' } }],
])(
  'persists the safe %s planning diagnosis and clears it for a new attempt',
  async (planningFailure, reply) => {
    service.dispose();
    service = install('staged');
    answer = () => reply;
    const started = await service.start(h.owner, await contactsRequest());
    const runner = await worker();
    const failed = await end();
    expect(failed).toMatchObject({
      id: started.id,
      reason: 'plan',
      canRequestRevision: true,
      planningFailure,
    });
    expect(JSON.stringify(failed)).not.toContain('Private fixture text');
    expect(failed).not.toHaveProperty('feedback');
    expect(calls).toBe(2);
    const row = await importRow();
    const source = join(h.dir, 'imports', `${row.id}.xlsx`);
    const bytes = readFileSync(source);
    await runner.stop();
    service.dispose();
    service = install('staged');
    await service.recover();
    expect(await service.current(h.owner)).toMatchObject({
      id: started.id,
      revision: failed.revision,
      planningFailure,
    });
    await service.action(h.owner, 'retry');
    expect(await service.current(h.owner)).not.toHaveProperty(
      'planningFailure',
    );
    expect(readFileSync(source)).toEqual(bytes);
    answer = () => stagedIntent;
    await worker();
    const reviewed = await end();
    expect(reviewed).toMatchObject({ status: 'review', proof: { ok: true } });
    expect(reviewed).not.toHaveProperty('planningFailure');
  },
  90_000,
);

it('stops a staged binding, fences revision while paused, and resumes its accepted design', async () => {
  service.dispose();
  service = install('staged');
  answer = async (index) => {
    if (index === 0) return relatedIntent;
    if (index === 1) await hold();
    return relatedBindings;
  };
  const started = await service.start(
    h.owner,
    await contactsRequest('ambiguous-link'),
  );
  const runner = await worker();
  await until(async () => !!release);
  const inProgress = await service.current(h.owner);
  expect(inProgress).toMatchObject({ status: 'running', step: 'binding' });
  await service.action(h.owner, 'stop');
  expect(await service.current(h.owner)).toMatchObject({
    state: 'stopped',
    status: 'paused',
    step: 'binding',
  });
  await expect(service.current(h.member)).rejects.toMatchObject({
    status: 403,
  });
  await expect(service.action(h.member, 'resume')).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    service.action(h.owner, 'revise', {
      id: started.id,
      revision: inProgress?.revision,
      note: 'Keep the original contact fields',
    }),
  ).rejects.toMatchObject({ code: 'refused' });
  release?.();
  await until(async () => runner.activeJobCount() === 0);
  await service.action(h.owner, 'resume');
  expect((await end()).status).toBe('review');
  expect(
    texts.filter((text) => text.includes('Design an app that helps')),
  ).toHaveLength(1);
}, 60_000);
