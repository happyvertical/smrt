// The template catalog routes: owner only, the request names an id, and adding
// one waits as a change that Apply then makes live (and History can undo).
import { randomUUID } from 'node:crypto';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { ChangeBatch } from '../lib/objects/ChangeBatch.ts';
import * as assistantPreferences from '../lib/server/agent-cli/service.ts';
import {
  type AssistantConfigOptions,
  resolveAssistantOptions,
} from '../lib/server/assistant/config.ts';
import * as changesService from '../lib/server/changes.ts';
import {
  changesState,
  discardChanges,
  editChangeCard,
  flushChecks,
  undoOwnBatch,
} from '../lib/server/changes.ts';
import { startDraft } from '../lib/server/drafts.ts';
import * as embedSlot from '../lib/server/embed-slot.ts';
import { getHost } from '../lib/server/host.ts';
import { mountOnboardingRoutes } from '../lib/server/onboarding.ts';
import { mountTemplateRoutes } from '../lib/server/template-routes.ts';
import * as templatesServer from '../lib/server/templates.ts';
import { buildCatalog } from '../lib/server/templates.ts';
import {
  applyWaiting,
  openShell,
  runAs,
  type ShellHarness,
} from '../lib/server/test-support.ts';
import { readTransactionDocument } from '../lib/server/transactions.ts';
import { TemplateCatalog } from '../lib/templates/catalog.ts';
import { load as loadLayout } from './+layout.server.ts';
import { POST as applyRoute } from './api/shell/changes/apply/+server.ts';
import {
  POST as createRecord,
  GET as listRecords,
} from './api/shell/records/[model]/+server.ts';
import {
  GET as readRecord,
  PUT as updateRecord,
} from './api/shell/records/[model]/[id]/+server.ts';
import { load as loadChangesPage } from './changes/+page.server.ts';
import { load as loadNewRecord } from './m/[model]/new/+page.server.ts';
import { load as loadWelcome } from './welcome/+page.server.ts';

const routes = mountTemplateRoutes(() => buildCatalog({}));
let h: ShellHarness;

const ORIGIN = 'http://localhost:5173';
type Who = { id: string; tenantId: string } | null;
function request(
  who: Who,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
  origin = ORIGIN,
) {
  const url = new URL(path, ORIGIN);
  return {
    request: new Request(url, {
      method,
      headers: {
        origin,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    url,
    params: {},
    locals: who
      ? { user: { id: who.id }, tenantId: who.tenantId, permissions: [] }
      : { user: null, tenantId: null, permissions: [] },
  } as never;
}

async function call(who: Who, method: 'GET' | 'POST', body?: unknown) {
  const res = await (method === 'GET' ? routes.list : routes.add)(
    request(who, method, '/api/shell/templates', body),
  );
  return {
    status: res.status,
    body: (await res.json()) as Record<string, any>,
  };
}

describe('templates routes', () => {
  beforeAll(async () => {
    h = await openShell();
  });
  afterAll(async () => {
    await h.close();
  });
  it('owner only', async () => {
    expect((await call(null, 'GET')).status).toBe(401);
    expect((await call(h.member, 'GET')).status).toBe(403);
    expect((await call(h.member, 'POST', { id: 'contacts' })).status).toBe(403);
  });

  it('lists the catalog without anything executable', async () => {
    const { body } = await call(h.owner, 'GET');
    expect(body.templates.map((t: { id: string }) => t.id)).toContain(
      'customers-invoices',
    );
    expect(JSON.stringify(body)).not.toContain('"methods"');
  });

  it('refuses an id that is not in the catalog', async () => {
    expect((await call(h.owner, 'POST', { id: 'nope' })).status).toBe(404);
    expect((await call(h.owner, 'POST', {})).status).toBe(404);
  });

  it('adding a template waits as one change; Apply makes its models live; a second add that clashes is refused kindly', async () => {
    const res = await call(h.owner, 'POST', { id: 'customers-invoices' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.result.status).toBe('change_waiting');
    expect(Object.keys((await getHost()).describe().models)).toEqual([]);
    await applyWaiting(h.owner);
    expect(Object.keys((await getHost()).describe().models).sort()).toEqual([
      'Customer',
      'Invoice',
      'InvoiceLine',
    ]);
    expect((await getHost()).describe().transactions).toMatchObject([
      { kind: 'invoice', model: 'Invoice', lines: { model: 'InvoiceLine' } },
    ]);
    // a second template that adds other models still works on a non-empty app
    const second = await call(h.owner, 'POST', { id: 'contacts' });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    await applyWaiting(h.owner);
    expect(Object.keys((await getHost()).describe().models)).toContain(
      'Contact',
    );
  });
});

it.each([
  {
    template: 'customers-invoices-cad',
    model: 'Invoice',
    line: 'InvoiceLine',
    contact: 'Customer',
    counterparty: 'customer',
    kind: 'invoice',
    date: 'issued',
    labelKey: 'app_shell.document_draft.invoice',
    name: 'Mara Fields',
    subject: 'Stone-ground rye flour',
  },
  {
    template: 'supplier-purchase-orders',
    model: 'PurchaseOrder',
    line: 'PurchaseOrderLine',
    contact: 'Supplier',
    counterparty: 'supplier',
    kind: 'purchase-order',
    date: 'ordered',
    labelKey: 'app_shell.document_draft.purchase_order',
    name: 'Prairie Packaging',
    subject: 'Vented produce carton, 4 L',
  },
])('installs $template and writes draft records with linked items through ordinary record routes', async (fixture) => {
  const shell = await openShell();
  try {
    const { owner } = shell;
    const {
      template,
      model,
      line,
      contact,
      counterparty,
      kind,
      date,
      labelKey,
    } = fixture;
    // Adding a draft document capability works on a nonempty app.
    expect((await call(owner, 'POST', { id: 'contacts' })).status).toBe(200);
    await applyWaiting(owner);
    const staged = await call(owner, 'POST', { id: template });
    expect(staged.status, JSON.stringify(staged.body)).toBe(200);
    expect(staged.body.result.status).toBe('change_waiting');
    const host = await getHost();
    expect(host.describe().transactions).toBeUndefined();
    await applyWaiting(owner);
    expect(host.def.models).toHaveProperty('Contact');
    expect(host.def.transactions).toMatchObject([
      { kind, model, lines: { model: line, parentField: 'document' } },
    ]);
    expect(host.def.models[line].fields.unitPrice.money).toEqual({
      currency: 'CAD',
      scale: 2,
    });

    function recordRequest(
      method: 'GET' | 'POST' | 'PUT',
      model: string,
      id?: string,
      data?: unknown,
    ) {
      const endpoint = `/api/shell/records/${model}${id ? `/${id}` : ''}`;
      return {
        ...(request(owner, method, endpoint, data) as object),
        params: { model, id },
      } as never;
    }

    async function create(model: string, data: unknown) {
      const response = await createRecord(
        recordRequest('POST', model, undefined, data),
      );
      const record = await response.json();
      expect(response.status, JSON.stringify(record)).toBe(201);
      return record;
    }

    const newRecord = (model: string, query = '') =>
      loadNewRecord({
        ...(request(owner, 'GET', `/m/${model}/new${query}`) as object),
        params: { model },
        parent: () => ({
          description: { ...host.describe(), mode: 'live' },
        }),
        depends: () => {},
        fetch: async () => Response.json({ records: [] }),
      } as never);
    expect(await newRecord(model)).toMatchObject({
      documentDraft: labelKey,
      prefill: { status: 'Draft' },
    });

    const party = await create(contact, { name: fixture.name });
    const draft = await create(model, {
      [counterparty]: party.id,
      [date]: '2026-11-21',
      organization: 'Alder Run Farm',
      organizationAddress: '25 Crosswind Road',
      status: 'Draft',
    });
    const linked = await newRecord(line, `?with=document:${draft.id}`);
    if (!linked) throw new Error('Expected related draft creation data');
    expect(linked).toMatchObject({
      documentDraft: null,
      prefill: { document: draft.id },
      returnTo: `/m/${model}/${draft.id}`,
    });
    const item = await create(line, {
      ...linked.prefill,
      description: fixture.subject,
      unit: 'case',
      quantity: 3,
      unitPrice: 2450,
    });
    const invalid = await createRecord(
      recordRequest('POST', line, undefined, {
        document: randomUUID(),
        description: 'Unlinked item',
        quantity: 1,
        unitPrice: 100,
      }),
    );
    expect(invalid.status).toBe(409);
    expect(await invalid.json()).toEqual({
      code: 'refused',
      error: 'The transaction parent is unavailable.',
    });
    const items = await listRecords(recordRequest('GET', line));
    expect(items.status).toBe(200);
    expect((await items.json()).records).toMatchObject([
      { id: item.id, document: draft.id },
    ]);
    const updated = await updateRecord(
      recordRequest('PUT', model, draft.id, {
        number: 'AR-011',
        terms: 'Due in 30 days',
        total: 7350,
      }),
    );
    expect(updated.status).toBe(200);
    expect(
      await (await readRecord(recordRequest('GET', model, draft.id))).json(),
    ).toMatchObject({
      status: 'Draft',
      total: 7350,
      [counterparty]: party.id,
      number: 'AR-011',
    });
    expect(
      await (await readRecord(recordRequest('GET', line, item.id))).json(),
    ).toMatchObject({
      document: draft.id,
      description: fixture.subject,
      unitPrice: 2450,
    });
    expect(
      await readTransactionDocument(
        host,
        { kind: 'owner', principal: owner },
        model,
        draft.id,
      ),
    ).toMatchObject({
      kind,
      printable: true,
      issues: [],
      lines: [
        {
          id: item.id,
          quantity: 3,
          amount: { currency: 'CAD', amountMinor: '7350', scale: 2 },
        },
      ],
      totals: {
        subtotal: { currency: 'CAD', amountMinor: '7350', scale: 2 },
        total: { currency: 'CAD', amountMinor: '7350', scale: 2 },
      },
    });
  } finally {
    await shell.close();
  }
});

const configured: AssistantConfigOptions = {
  env: {},
  tier: 'good',
  resolver: {
    resolve: () => ({
      tierResolved: 'good',
      via: 'resolver',
      target: {
        source: 'byo',
        provider: 'openai',
        model: 'fixture',
        apiKey: 'fixture',
        baseUrl: 'https://api.openai.com/v1',
      },
    }),
  },
};
const welcomeRoutes = mountTemplateRoutes(() => buildCatalog({}));
const onboardingRoutes = mountOnboardingRoutes({ config: configured });

describe.each([
  'local',
  'cloud',
] as const)('Welcome template (%s profile, SQLite)', (profile) => {
  let shell: ShellHarness;
  beforeEach(async () => {
    if (profile === 'cloud') enableTenancy();
    shell = await openShell({ profile: async () => profile });
    await resolveAssistantOptions(shell.owner, configured);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await shell.close();
    if (profile === 'cloud') disableTenancy();
  });

  const select = (id: string, attempt?: string) =>
    welcomeRoutes.add(
      request(shell.owner, 'POST', '/api/shell/templates', {
        id,
        surface: 'welcome',
        attempt,
      }),
    );
  const complete = (body: unknown) =>
    onboardingRoutes.complete(
      request(shell.owner, 'POST', '/api/shell/onboarding/complete', body),
    );
  const preferences = () =>
    assistantPreferences.asSettingsOwner(shell.owner, () =>
      assistantPreferences.assistantSettings().read(),
    );
  const state = () => runAs(shell.owner, changesState);
  const home = (path = '/') =>
    loadLayout({
      ...(request(shell.owner, 'GET', path) as object),
      depends: () => {},
      cookies: { get: () => undefined },
      fetch: async (endpoint: string) => {
        if (endpoint.startsWith('/api/shell/describe')) {
          const description = await runAs(shell.owner, async () =>
            (await getHost()).describe(),
          );
          return Response.json(description);
        }
        if (endpoint === '/api/shell/changes')
          return Response.json(await state());
        return Response.json({ items: [], count: 0 });
      },
    } as never);

  if (profile === 'cloud') {
    it('keeps desktop support off for hosted owners even with a host opt-in', async () => {
      vi.spyOn(embedSlot, 'desktopSupportMenuOptions').mockReturnValue({
        hideFooterByDefault: true,
      });
      expect(await home()).toMatchObject({
        desktopSupportMenu: false,
        hideFooterByDefault: false,
      });
    });
  }

  const apply = async (welcomeAttempt?: string) => {
    await state();
    await flushChecks();
    const { digest, generation } = await state();
    return applyRoute(
      request(shell.owner, 'POST', '/api/shell/changes/apply', {
        expect: digest,
        generation,
        welcomeAttempt,
      }),
    );
  };
  const queueUnrelated = async () => {
    const response = await welcomeRoutes.add(
      request(shell.owner, 'POST', '/api/shell/templates', {
        id: 'appointments',
      }),
    );
    expect(response.status, await response.text()).toBe(200);
    await flushChecks();
    return state();
  };
  const discard = () => runAs(shell.owner, () => discardChanges());

  it('refuses before mutation, preserves existing waiting work, then lets the owner retry', async () => {
    const pending = await queueUnrelated();
    const response = await select('contacts');
    expect(response.status, await response.text()).toBe(409);
    expect(await preferences()).toMatchObject({
      onboarding: null,
      onboardingTemplate: null,
    });
    expect(await state()).toMatchObject({
      batchId: pending.batchId,
      generation: pending.generation,
      digest: pending.digest,
      liveVersion: pending.liveVersion,
      cards: pending.cards,
    });
    await discard();
    const retry = await select('contacts');
    const body = await retry.json();
    expect(retry.status, JSON.stringify(body)).toBe(200);
    const { result } = body;
    expect((await apply()).status).toBe(200);
    expect(
      (await complete({ start: 'template', attempt: result.attempt })).status,
    ).toBe(200);
    expect(await preferences()).toMatchObject({
      onboarding: 'fresh',
      onboardingTemplate: null,
    });
  });

  it('lets the owner start blank after refusal while preserving the waiting work', async () => {
    const pending = await queueUnrelated();
    expect((await select('contacts')).status).toBe(409);
    expect((await complete({ start: 'blank' })).status).toBe(200);
    expect(await preferences()).toMatchObject({
      onboarding: 'fresh',
      onboardingStart: 'blank',
    });
    expect(await state()).toMatchObject({
      cards: pending.cards,
      liveVersion: pending.liveVersion,
    });
  });

  it('reuses a queued card after losing the response and reconciles publish after completion write fails', async () => {
    const [lost, resumed] = await Promise.all([
      select('contacts'),
      select('contacts'),
    ]);
    const body = await resumed.json();
    expect(resumed.status, JSON.stringify(body)).toBe(200);
    const receipt = body.result;
    expect((await lost.json()).result).toEqual(receipt);
    expect(new Set((await state()).cards.map(({ id }) => id))).toEqual(
      new Set([receipt.cardId]),
    );
    expect(await preferences()).toMatchObject({
      onboarding: null,
      onboardingTemplate: receipt.attempt,
    });

    const premature = await complete({
      start: 'template',
      attempt: receipt.attempt,
    });
    expect(premature.status, await premature.text()).toBe(409);
    await flushChecks();
    const { digest, generation } = await state();
    const applyChecked = () =>
      applyRoute(
        request(shell.owner, 'POST', '/api/shell/changes/apply', {
          expect: digest,
          generation,
        }),
      );
    const publishRaces = await Promise.all([applyChecked(), applyChecked()]);
    expect(publishRaces.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(
      publishRaces.every(({ status }) => [200, 404, 409].includes(status)),
    ).toBe(true);
    const afterPublish = await state();
    expect(afterPublish.liveVersion).toBe(1);

    const real = assistantPreferences.assistantSettings;
    const failingWrite = vi
      .spyOn(assistantPreferences, 'assistantSettings')
      .mockImplementationOnce(() => ({
        ...real(),
        write: async () => {
          throw new Error('fixture completion write failure');
        },
      }));
    const failed = await complete({
      start: 'template',
      attempt: receipt.attempt,
    });
    expect(failed.status, await failed.text()).toBe(500);
    failingWrite.mockRestore();
    await expect(home()).rejects.toMatchObject({
      status: 303,
      location: '/welcome',
    });
    expect(await preferences()).toMatchObject({
      onboarding: null,
      onboardingTemplate: receipt.attempt,
    });

    const pending = await queueUnrelated();
    const [first, second] = await Promise.all([
      select('contacts'),
      select('contacts'),
    ]);
    for (const response of [first, second]) {
      const { result } = await response.json();
      expect(response.status, JSON.stringify(result)).toBe(200);
      expect(result).toEqual({ status: 'applied', attempt: receipt.attempt });
    }
    const finished = await Promise.all([
      complete({ start: 'template', attempt: receipt.attempt }),
      complete({ start: 'template', attempt: receipt.attempt }),
    ]);
    expect(finished.map(({ status }) => status)).toEqual([200, 200]);
    expect(await preferences()).toMatchObject({
      onboarding: 'fresh',
      onboardingTemplate: null,
    });
    expect(await state()).toMatchObject({
      cards: pending.cards,
      liveVersion: afterPublish.liveVersion,
      lastApplied: afterPublish.lastApplied,
    });
    expect((await select('contacts')).status).toBe(409);
    expect(await home()).toMatchObject({ onboardingComplete: true });
    expect((await select('contacts', receipt.attempt)).status).toBe(200);
    expect((await complete({ start: 'blank' })).status).toBe(200);
    expect(
      (await complete({ start: 'template', attempt: receipt.attempt })).status,
    ).toBe(409);
  });

  it('recovers from a failed batch write after the card and after the live publish', async () => {
    const saveBatch = ChangeBatch.prototype.save;
    let failOn: 'queue' | 'publish' = 'queue';
    const failingSave = vi
      .spyOn(ChangeBatch.prototype, 'save')
      .mockImplementation(async function (this: ChangeBatch, ...args) {
        if (
          (failOn === 'queue' &&
            this.status === 'open' &&
            Number(this.generation) === 1) ||
          (failOn === 'publish' && this.status === 'applied')
        )
          throw new Error('fixture batch write failure');
        return saveBatch.apply(this, args);
      });
    expect((await select('contacts')).status).toBe(500);
    expect(await preferences()).toMatchObject({ onboarding: null });
    failOn = 'publish';
    const resumed = await select('contacts');
    const body = await resumed.json();
    expect(resumed.status, JSON.stringify(body)).toBe(200);
    expect((await state()).cards.map(({ id }) => id)).toEqual([
      body.result.cardId,
    ]);

    const refused = await apply();
    expect(refused.ok).toBe(false);
    failingSave.mockRestore();
    const recovered = await select('contacts');
    expect(recovered.status).toBe(200);
    expect((await recovered.json()).result).toEqual({
      status: 'applied',
      attempt: body.result.attempt,
    });
    expect((await state()).liveVersion).toBe(1);
    expect(
      (await complete({ start: 'template', attempt: body.result.attempt }))
        .status,
    ).toBe(200);
  });

  it('refuses to resume a revised template card through Welcome', async () => {
    const staged = await select('contacts');
    expect(staged.status).toBe(200);
    const { result } = await staged.json();
    const revised = await runAs(shell.owner, () =>
      editChangeCard(result.cardId, { label: 'People' }),
    );
    expect(revised.cards[0]?.revision).toBe(2);
    expect((await select('contacts')).status).toBe(409);
    expect((await state()).liveVersion).toBe(revised.liveVersion);
    expect(await preferences()).toMatchObject({ onboarding: null });
  });

  it.each([
    'blank',
    'skip',
  ] as const)('refuses a superseded Welcome Apply after %s even if approval was already recorded', async (choice) => {
    const staged = await select('contacts');
    const { result } = await staged.json();
    const pending = await state();
    const checked = {
      expect: pending.digest,
      generation: pending.generation,
      welcomeAttempt: result.attempt,
    };
    await expect(
      applyRoute(request(null, 'POST', '/api/shell/changes/apply', checked)),
    ).resolves.toMatchObject({ status: 401 });
    await expect(
      applyRoute(
        request(shell.member, 'POST', '/api/shell/changes/apply', checked),
      ),
    ).resolves.toMatchObject({ status: 403 });
    await expect(
      applyRoute(
        request(
          shell.owner,
          'POST',
          '/api/shell/changes/apply',
          checked,
          'https://cross.example',
        ),
      ),
    ).resolves.toMatchObject({ status: 403 });
    await expect(
      applyRoute(
        request(shell.owner, 'POST', '/api/shell/changes/apply', {
          ...checked,
          welcomeAttempt: 'invalid',
        }),
      ),
    ).resolves.toMatchObject({ status: 400 });

    const recorded = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const requestApply = changesService.requestApply;
    vi.spyOn(changesService, 'requestApply').mockImplementationOnce(
      async (...args) => {
        const approval = await requestApply(...args);
        recorded.resolve();
        await resume.promise;
        return approval;
      },
    );
    const stale = apply(result.attempt);
    await Promise.race([
      recorded.promise,
      stale.then(() => {
        throw new Error('Apply completed before the approval pause');
      }),
    ]);
    try {
      const changed =
        choice === 'blank'
          ? await complete({ start: 'blank' })
          : await onboardingRoutes.skip(
              request(shell.owner, 'POST', '/api/shell/onboarding/skip', {}),
            );
      expect(changed.status).toBe(200);
    } finally {
      resume.resolve();
    }
    expect((await stale).status).toBe(409);
    expect((await apply(result.attempt)).status).toBe(409);
    expect(await state()).toMatchObject({
      cards: pending.cards,
      liveVersion: pending.liveVersion,
    });
    expect((await apply()).status).toBe(200);
  });

  it('lets the owner reach Changes when a revised Welcome card needs review', async () => {
    const staged = await select('contacts');
    const { result } = await staged.json();
    await runAs(shell.owner, () =>
      editChangeCard(result.cardId, { label: 'People' }),
    );
    expect((await select('contacts')).status).toBe(409);
    const parent = () => home('/changes');
    const page = (who: Who) =>
      loadChangesPage({
        ...(request(who, 'GET', '/changes') as object),
        parent,
        depends: () => {},
        cookies: { get: () => undefined },
      } as never);
    await expect(page(shell.owner)).resolves.toEqual({});
    await expect(page(null)).rejects.toMatchObject({ status: 401 });
    await expect(page(shell.member)).rejects.toMatchObject({ status: 403 });
    if (profile === 'local')
      await expect(home('/m/Contact')).rejects.toMatchObject({ status: 303 });
    await discard();
    expect((await select('contacts')).status).toBe(200);
  });

  it('resumes a published Welcome receipt after its catalog entry disappears', async () => {
    const staged = await select('contacts');
    const { result } = await staged.json();
    const hidden = buildCatalog({});
    hidden.hide('contacts', 'appointments');
    const removed = mountTemplateRoutes(() => hidden);
    const resume = () =>
      removed.add(
        request(shell.owner, 'POST', '/api/shell/templates', {
          id: 'contacts',
          surface: 'welcome',
        }),
      );
    const queued = await resume();
    expect(queued.status).toBe(200);
    expect((await queued.json()).result).toEqual(result);
    expect((await apply(result.attempt)).status).toBe(200);
    const before = await state();
    vi.spyOn(templatesServer, 'listTemplateSummaries').mockImplementation(
      async () => hidden.list(),
    );
    const welcome = (who: Who) =>
      loadWelcome({
        ...(request(who, 'GET', '/welcome') as object),
        cookies: { get: () => undefined },
        depends: () => {},
      } as never);
    expect(await welcome(shell.owner)).toMatchObject({
      pendingTemplate: 'contacts',
      publishedTemplateAttempt: result.attempt,
    });
    expect(await welcome(shell.member)).not.toHaveProperty(
      'publishedTemplateAttempt',
    );
    expect(await welcome(null)).not.toHaveProperty('publishedTemplateAttempt');

    const missing = await removed.add(
      request(shell.owner, 'POST', '/api/shell/templates', {
        id: 'appointments',
        surface: 'welcome',
      }),
    );
    expect(missing.status).toBe(404);
    const reply = await resume();
    expect(reply.status).toBe(200);
    expect((await reply.json()).result).toEqual({
      status: 'applied',
      attempt: result.attempt,
    });
    expect(
      (await complete({ start: 'template', attempt: result.attempt })).status,
    ).toBe(200);
    expect(await state()).toEqual(before);
    expect(await welcome(shell.owner)).toMatchObject({
      pendingTemplate: null,
      publishedTemplateAttempt: null,
    });
  });

  it.each([
    'waiting',
    'held',
  ] as const)('returns 404 for a missing template rather than diagnosing %s unrelated work', async (kind) => {
    const before =
      kind === 'waiting'
        ? await queueUnrelated()
        : await runAs(shell.owner, async () => {
            await startDraft('Workbook', shell.owner, undefined, {
              message: 'Workbook import still owns these changes.',
              reason: 'workbook_import',
            });
            return changesState();
          });
    const hidden = buildCatalog({});
    hidden.hide('contacts');
    const removed = mountTemplateRoutes(() => hidden);
    const missing = await removed.add(
      request(shell.owner, 'POST', '/api/shell/templates', {
        id: 'contacts',
        surface: 'welcome',
      }),
    );
    expect(missing.status).toBe(404);
    expect(await state()).toEqual(before);
    expect(await preferences()).toMatchObject({
      onboarding: null,
      onboardingTemplate: null,
    });
  });

  it('requires an exact current Welcome receipt, refuses forged, manual and undone receipts', async () => {
    const wrong = 'appointments:11111111-1111-4111-8111-111111111111';
    expect((await complete({ start: 'template', attempt: 'bad' })).status).toBe(
      400,
    );
    expect((await complete({ start: 'template', attempt: wrong })).status).toBe(
      409,
    );
    await queueUnrelated();
    expect((await apply()).status).toBe(200);
    expect((await select('appointments', wrong)).status).toBe(409);
    const staged = await select('contacts');
    const { result } = await staged.json();
    expect(staged.status, JSON.stringify(result)).toBe(200);
    expect((await apply()).status).toBe(200);
    const { lastApplied } = await state();
    expect(lastApplied).not.toBeNull();
    if (!lastApplied) throw new Error('missing applied batch');
    await runAs(shell.owner, () =>
      undoOwnBatch(lastApplied.batchId, lastApplied.undoDigest),
    );
    expect(
      (await complete({ start: 'template', attempt: result.attempt })).status,
    ).toBe(409);
    expect(await preferences()).toMatchObject({ onboarding: null });
  });

  it('enforces owner and origin before preparing any template', async () => {
    const body = { id: 'contacts', surface: 'welcome' };
    for (const [who, code] of [
      [null, 401],
      [shell.member, 403],
      [shell.stranger, 403],
    ] as const) {
      const response = await welcomeRoutes.add(
        request(who, 'POST', '/api/shell/templates', body),
      );
      expect(response.status).toBe(code);
    }
    const cross = await welcomeRoutes.add(
      request(
        shell.owner,
        'POST',
        '/api/shell/templates',
        body,
        'https://cross.example',
      ),
    );
    expect(cross.status).toBe(403);
    expect(await preferences()).toMatchObject({
      onboarding: null,
      onboardingTemplate: null,
    });
    expect((await state()).count).toBe(0);
  });

  it('stages a template with no AI connected; starting blank still needs one', async () => {
    // A template is ready-made: only the assistant's own ways of starting
    // (blank, and an import) wait for an AI.
    await assistantPreferences.asSettingsOwner(shell.owner, () =>
      assistantPreferences.assistantSettings().write({ engine: undefined }),
    );
    const unconfigured = mountOnboardingRoutes({ config: { env: {} } });
    // Asked while nothing waits, so the refusal can only be the AI's.
    const blank = await unconfigured.complete(
      request(shell.owner, 'POST', '/api/shell/onboarding/complete', {
        start: 'blank',
      }),
    );
    expect(blank.status).toBe(409);
    expect((await blank.json()).error).toMatch(/Connect your AI first/);
    const picked = await select('contacts');
    expect(picked.status, await picked.clone().text()).toBe(200);
    expect((await state()).count).toBe(1);
  });
});

// A product's starter on Welcome (#6694): the page lists it for the owner
// only, and picking it there turns the packages on.
describe('Welcome with a starter of package recipes', () => {
  const starter = (id: string, recipes: string[]) => ({
    id,
    name: id,
    description: 'A starter.',
    icon: 'box' as const,
    template: {
      format: 1 as const,
      definition: { format: 1 as const, name: id, recipes, models: {} },
    },
  });
  const catalog = new TemplateCatalog([
    starter('stock', ['inventory.stock', 'products.simple']),
    // For a package this shell does not have.
    starter('orders', ['commerce.sales']),
  ]);
  const starterRoutes = mountTemplateRoutes(() => catalog);
  let shell: ShellHarness;
  beforeEach(async () => {
    shell = await openShell({
      packages: [
        '@happyvertical/smrt-products',
        '@happyvertical/smrt-inventory',
      ],
    });
    await resolveAssistantOptions(shell.owner, configured);
    // The page reads the process's catalog; here that is this one.
    const list = templatesServer.listTemplateSummaries;
    vi.spyOn(templatesServer, 'listTemplateSummaries').mockImplementation(() =>
      list(catalog),
    );
  }, 120_000);
  afterEach(async () => {
    vi.restoreAllMocks();
    await shell.close();
  });
  const welcome = (who: Who) =>
    loadWelcome({
      ...(request(who, 'GET', '/welcome') as object),
      cookies: { get: () => undefined },
      depends: () => {},
    } as never) as Promise<{ templates: { id: string }[] }>;

  it('lists the starter this shell has packages for, to the owner only', async () => {
    expect((await welcome(shell.owner)).templates.map(({ id }) => id)).toEqual([
      'stock',
    ]);
    expect((await welcome(null)).templates).toEqual([]);
  });

  it('turns the packages on from a Welcome pick', async () => {
    const picked = await starterRoutes.add(
      request(shell.owner, 'POST', '/api/shell/templates', {
        id: 'stock',
        surface: 'welcome',
      }),
    );
    expect(picked.status, await picked.clone().text()).toBe(200);
    const { result } = await picked.json();
    expect(result.status).toBe('change_waiting');
    await applyWaiting(shell.owner);
    expect(
      await runAs(shell.owner, async () => (await getHost()).def.recipes),
    ).toEqual(['products.simple', 'inventory.stock']);
    // A retry of the same pick answers from what was saved.
    const again = await starterRoutes.add(
      request(shell.owner, 'POST', '/api/shell/templates', {
        id: 'stock',
        surface: 'welcome',
        attempt: result.attempt,
      }),
    );
    expect((await again.json()).result.status).toBe('applied');
    // One this shell has no package for is refused in words.
    const refused = await starterRoutes.add(
      request(shell.owner, 'POST', '/api/shell/templates', {
        id: 'orders',
        surface: 'welcome',
      }),
    );
    expect(refused.status).toBe(409);
  }, 120_000);
});
