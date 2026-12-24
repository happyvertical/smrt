import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { createSheet, createWorkbook, getSpreadsheets } from '@happyvertical/spreadsheets';
import type { OnboardingState } from '@happyvertical/smrt-svelte/onboarding';
import type { Cookbook } from '@happyvertical/smrt-types';
import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCookbookOnboarding } from '../host/onboarding.js';
import { inspectNativeWorkbook } from '../host/workbook.js';

const empty: Cookbook = { $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json', version: 1, recipes: [], features: [], policies: [] };
const yoga: Cookbook = { ...empty, recipes: ['classes'], layout: { version: 1, items: { 'item:fixture:Customer': { label: 'Our customers' } } } };
const catalog = { recipes: [{ id: 'classes', label: 'Classes', models: ['@fixture/app:Customer'], nav: [{ model: '@fixture/app:Customer', label: 'Customers' }], requires: [] }], models: [{ id: '@fixture/app:Customer', name: 'Customer', packageId: 'fixture' }] };
let db: Awaited<ReturnType<typeof getTestDatabase>>;
let mount: Awaited<ReturnType<typeof createCookbookOnboarding>>;
let options: Parameters<typeof createCookbookOnboarding>[0];
let approval: 'pending' | 'succeeded' | 'failed' | 'denied';
let actor: { tenantId: string; userId: string };
let saved: OnboardingState;
let changed: boolean;
let fail: boolean;
const origin = 'http://127.0.0.1:4998';
function event(body?: unknown, overrides: { origin?: string; user?: string } = {}): RequestEvent {
  const url = new URL('/api/onboarding', origin);
  return { url, request: new Request(url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', origin: overrides.origin ?? origin }, ...(body ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) }), locals: { user: overrides.user ?? 'owner' } } as unknown as RequestEvent;
}
async function read() {
  const r = await mount.handle(event()); expect(r.status).toBe(200); saved = await r.json(); return saved;
}
async function change(action: string, extra = {}) {
  const r = await mount.handle(event({ action, revision: saved.revision, ...extra }));
  if (r.ok) saved = await r.json();
  return r;
}
beforeEach(async () => {
  db = await getTestDatabase(); actor = { tenantId: randomUUID(), userId: randomUUID() }; approval = 'pending'; changed = false; fail = false;
  options = { db, catalog, authorize: async e => (e.locals as { user: string }).user === 'owner' ? actor : null,
    invoke: vi.fn<typeof options.invoke>(async (_actor, name, args) => {
      if (name === 'cookbook.listTemplates') return { status: 'ok', summary: '', templates: [{ id: 'yoga-studio', name: 'Yoga Studio', description: 'Classes', lists: ['Our customers'], missing: [] }] };
      if (args.id !== 'yoga-studio') throw new Error('Unknown template');
      if (fail) throw new Error('private database failure');
      if (!args.apply) return { status: 'preview', summary: '', revision: changed ? 1 : 0, previewToken: randomUUID(), diff: { before: empty, after: yoga } };
      return { status: 'approval_required', summary: '', approvalId: 'hold-1' };
    }),
    approval: async () => ({ id: 'hold-1', tool: 'cookbook.apply', callId: 'call-1', summary: 'Apply yoga', status: approval }),
  };
  mount = await createCookbookOnboarding(options); await read();
});
afterEach(async () => { await db.close?.(); });

describe('durable owner first run', () => {
  it('scopes a workbook proposal to its owner and source, validates edits, and expires the preview after restart', async () => {
    const sheet = createSheet('Projects');
    [['Task', 'Status', 'Assignee'], ['private task', 'Open', 'Person A']].forEach((row, r) => row.forEach((value, c) => sheet.cells.set(r + 1, c + 1, { type: 'text', value })));
    const inspection = await inspectNativeWorkbook(await (await getSpreadsheets({ type: 'xlsx' })).write(createWorkbook([sheet])));
    const projectModel = '@fixture/app:Project';
    const projectCatalog = { recipes: [{ id: 'projects.tracker', label: 'Projects', models: [projectModel], nav: [{ model: projectModel, label: 'Projects' }], requires: [] }], models: [{ id: projectModel, name: 'Project', packageId: 'fixture' }] };
    const sourceOwner = actor;
    let sourceAvailable = true;
    const localOptions: typeof options = {
      ...options,
      catalog: projectCatalog,
      compositionIdentity: 'provider',
      workbookSource: (principal, uploadId) => sourceAvailable && uploadId === 'source' && principal.userId === sourceOwner.userId && principal.tenantId === sourceOwner.tenantId ? { inspection, draftDigest: 'draft' } : null,
      invoke: vi.fn<typeof options.invoke>(async (principal, name, args) => {
        if (name === 'cookbook.listTemplates') return { status: 'ok', summary: '', templates: [] };
        const proposal = await mount.resolveProposal(principal, String(args.id));
        if (!proposal) throw new Error('proposal unavailable');
        return args.apply ? { status: 'ok', summary: '' } : { status: 'preview', summary: '', revision: 0, previewToken: randomUUID(), diff: { before: empty, after: proposal.document } };
      }),
    };
    mount = await createCookbookOnboarding(localOptions); await read();
    expect((await change('propose', { uploadId: 'source' })).status).toBe(409);
    await change('welcome');
    await change('skip');
    expect((await change('propose', { uploadId: 'foreign' })).status).toBe(409);
    expect((await change('propose', { uploadId: 'source' })).status).toBe(200);
    expect(saved.proposal?.recipes.map((recipe) => recipe.id)).toEqual(['projects.tracker']);
    expect(JSON.stringify(saved.proposal)).not.toContain('private task');
    const first = saved.proposal!;
    expect((await change('preview', { id: first.id })).status).toBe(200);
    const hints = first.mappingHints.map((hint) => ({ ...hint, fields: { ...hint.fields, title: 999 } }));
    expect((await change('edit', { recipeIds: ['projects.tracker'], mappingHints: hints })).status).toBe(400);
    expect((await change('edit', { recipeIds: [], mappingHints: first.mappingHints })).status).toBe(200);
    expect(saved.proposal?.id).not.toBe(first.id);
    expect(saved.preview).toBeNull();
    expect((await change('apply')).status).toBe(409);
    expect(await mount.resolveProposal(actor, first.id)).toBeNull();
    expect((await change('preview', { id: saved.proposal!.id })).status).toBe(200);
    sourceAvailable = false;
    mount = await createCookbookOnboarding(localOptions); await read();
    expect(saved.proposal?.sourceAvailable).toBe(false);
    expect((await change('apply')).status).toBe(409);
    expect((await change('blank')).status).toBe(200);
    expect(saved.proposal?.sourceAvailable).toBe(true);
    expect(saved.proposal?.recipes.filter((recipe) => recipe.selected)).toEqual([]);
    expect((await change('preview', { id: saved.proposal!.id })).status).toBe(200);
    expect((await change('apply')).status).toBe(200);
    mount = await createCookbookOnboarding(localOptions); await read();
    expect(saved.step).toBe('done');
    expect(saved.proposal?.recipes.filter((recipe) => recipe.selected)).toEqual([]);
  });
  it('persists native look, connected-or-skipped AI, and start/designer transitions without implicit selection', async () => {
    let configured = false;
    const localOptions = { ...options, workbookSource: () => null, aiConfigured: async () => configured };
    mount = await createCookbookOnboarding(localOptions); await read();
    expect((await change('blank')).status).toBe(409);
    await change('welcome');
    mount = await createCookbookOnboarding(localOptions); await read();
    expect(saved.step).toBe('ai');
    const before = saved.revision;
    expect((await change('continue')).status).toBe(409);
    await read(); expect(saved.revision).toBe(before);
    configured = true;
    await change('continue'); expect(saved.step).toBe('template');
    await change('blank');
    expect(saved.proposal?.recipes).toEqual([{id: 'classes', label: 'Classes', reason: 'Available to add to your app.', selected: false}]);
    await change('edit', {recipeIds: ['classes']});
    expect(saved.proposal?.recipes[0].selected).toBe(true);
    mount = await createCookbookOnboarding(localOptions); await read();
    expect(saved.proposal?.recipes[0].selected).toBe(true);
    await change('back'); expect(saved.step).toBe('template'); expect(saved.proposal).toBeNull();
    await change('back'); expect(saved.step).toBe('ai');
    await change('back'); expect(saved.step).toBe('welcome');
    await change('welcome'); configured = false;
    await change('skip'); expect(saved.step).toBe('template');
    expect((await mount.handle(event({action: 'blank', revision: before}))).status).toBe(409);
  });
  it('reviews setup again from the features in use, and says which lists a blank start removes', async () => {
    const sheet = createSheet('Projects');
    [['Task', 'Status', 'Assignee'], ['Paint', 'Open', 'Person A']].forEach((row, r) => row.forEach((value, c) => sheet.cells.set(r + 1, c + 1, { type: 'text', value })));
    const inspection = await inspectNativeWorkbook(await (await getSpreadsheets({ type: 'xlsx' })).write(createWorkbook([sheet])));
    const recipe = (id: string, name: string, label: string) => ({ id, label, models: [`@fixture/app:${name}`], nav: [{ model: `@fixture/app:${name}`, label }], requires: [] });
    const recipes = [recipe('classes', 'Customer', 'Customers'), recipe('invoices', 'Invoice', 'Invoices'), recipe('projects.tracker', 'Project', 'Projects')];
    // The owner renamed a list and designed one of their own.
    const inUse: Cookbook = {
      ...yoga, recipes: ['classes', 'invoices'],
      models: { version: 1, packageName: '@fixture/own', lists: { Bike: { label: 'Bikes', icon: 'fileText', displayField: 'name', fields: { name: { type: 'text' } } } }, fields: {} } as Cookbook['models'],
      features: ['@fixture/own:Bike'],
    };
    mount = await createCookbookOnboarding({
      ...options,
      catalog: { recipes, models: recipes.flatMap(({ models, label }) => models.map((id) => ({ id, name: id.split(':')[1], label, packageId: 'fixture' }))) },
      workbookSource: (_actor, id) => id === 'source' ? { inspection, draftDigest: 'draft' } : null,
      appInUse: async () => ({ cookbook: inUse, withRecords: ['invoices'] }),
      invoke: async (principal, name, args) => {
        if (name === 'cookbook.listTemplates') return { status: 'ok', summary: '', templates: [] };
        const proposal = await mount.resolveProposal(principal, String(args.id));
        if (!proposal) throw new Error('proposal unavailable');
        return args.apply ? { status: 'ok', summary: '' } : { status: 'preview', summary: '', revision: 0, previewToken: randomUUID(), diff: { before: inUse, after: proposal.document } };
      },
    });
    await read();
    await change('welcome'); await change('skip');
    // First run: nothing is in use yet.
    await change('propose', { uploadId: 'source' });
    expect(saved.proposal?.recipes.some((item) => item.inUse)).toBe(false);
    expect((await change('preview', { id: saved.proposal!.id })).status).toBe(200);
    expect((await change('apply')).status).toBe(200);
    expect(saved.step).toBe('done');

    await change('restart');
    await change('propose', { uploadId: 'source' });
    expect(saved.proposal?.recipes.map(({ id, selected, inUse: used, holdsRecords }) => [id, selected, !!used, !!holdsRecords])).toEqual([
      ['classes', true, true, false], ['invoices', true, true, true], ['projects.tracker', true, false, false],
    ]);
    await change('preview', { id: saved.proposal!.id });
    expect([...saved.preview!.after].sort()).toEqual(['Bikes', 'Invoices', 'Our customers', 'Projects']);
    // Turning one off is the owner's choice, and nothing else changes.
    await change('edit', { recipeIds: ['classes', 'projects.tracker'] });
    await change('preview', { id: saved.proposal!.id });
    expect([...saved.preview!.after].sort()).toEqual(['Bikes', 'Our customers', 'Projects']);

    await change('blank');
    expect(saved.proposal?.recipes.filter((item) => item.selected)).toEqual([]);
    expect(saved.proposal?.recipes.filter((item) => item.holdsRecords).map(({ id }) => id)).toEqual(['invoices']);
    await change('preview', { id: saved.proposal!.id });
    expect(saved.preview!.after).toEqual([]);
    expect([...saved.preview!.before].sort()).toEqual(['Bikes', 'Invoices', 'Our customers']);
  });
  it('reviews structural workbook evidence before interpretation and refuses an expired source', async () => {
    const sheet = createSheet('Projects');
    [['Task', 'Status'], ['private workbook row', 'Open']].forEach((row, r) => row.forEach((value, c) => sheet.cells.set(r + 1, c + 1, { type: 'text', value })));
    const inspection = await inspectNativeWorkbook(await (await getSpreadsheets({ type: 'xlsx' })).write(createWorkbook([sheet])));
    let available = true;
    const chat = vi.fn(async () => ({ content: JSON.stringify({ status: 'revise', recipes: [], mappings: [] }), finishReason: 'stop' }));
    mount = await createCookbookOnboarding({
      ...options,
      workbookSource: (_actor, id) => available && id === 'source' ? { inspection, draftDigest: 'draft' } : null,
      workbookRevisionAvailable: async () => true,
      workbookRevisionGrant: async () => ({
        revision: 'selected-local',
        destination: { provider: 'Local model', model: 'fixture-model', route: 'http://127.0.0.1:4998', offDevice: false },
        ai: { chat: chat as never },
      }),
    });
    await read(); await change('welcome'); await change('continue');
    await change('propose', { uploadId: 'source' });
    expect(chat).not.toHaveBeenCalled();
    const request = { operation: 'interpret' };
    expect((await change('prepare_ai', request)).status).toBe(200);
    const first = saved.aiDisclosure!;
    expect(first.messages[1]?.content).toContain('Projects');
    expect(first.messages[1]?.content).toContain('Task');
    expect(first.messages[1]?.content).not.toContain('private workbook row');
    available = false;
    expect((await change('confirm_ai', { ...request, consentId: first.consentId })).status).toBe(409);
    expect(chat).not.toHaveBeenCalled();
    available = true;
    expect((await change('confirm_ai', { ...request, consentId: first.consentId })).status).toBe(409);
    expect((await change('prepare_ai', request)).status).toBe(200);
    const disclosure = saved.aiDisclosure!;
    expect((await change('confirm_ai', { ...request, consentId: disclosure.consentId })).status).toBe(200);
    expect(chat).toHaveBeenCalledExactlyOnceWith(disclosure.messages, expect.anything());
    expect(saved.preview).toBeNull();
  });
  it('binds explicit AI consent to a scoped draft, request, and provider and consumes it before execution', async () => {
    let configured = false;
    let route = 'https://model.example';
    let revokeDuringInference = false;
    let failDuringInference = false;
    let finishInference: (() => void) | undefined;
    let startInference: (() => void) | undefined;
    const chat = vi.fn(async () => {
      if (failDuringInference) throw new Error('private provider failure');
      if (revokeDuringInference) configured = false;
      if (startInference) await new Promise<void>(resolve => { finishInference = resolve; startInference?.(); });
      return {content: JSON.stringify({status: 'revise', recipes: [{id: 'classes', selected: true}], mappings: []}), finishReason: 'stop'};
    });
    const localOptions: typeof options = {
      ...options, workbookSource: () => null,
      workbookRevisionAvailable: async () => configured,
      workbookRevisionGrant: async () => configured ? {
        revision: 'selected-api',
        destination: { provider: 'Hosted API', model: 'fixture-model', route, offDevice: true },
        ai: {chat: chat as never},
      } : null,
    };
    mount = await createCookbookOnboarding(localOptions); await read();
    await change('welcome'); await change('skip'); await change('blank');
    const original = saved;
    const request = { operation: 'revise', note: 'Add classes' };
    const confirm = (consentId: string, extra = {}) => change('confirm_ai', { ...request, consentId, ...extra });
    const prepare = async () => {
      expect((await change('prepare_ai', { ...request, note: ' Add classes ' })).status).toBe(200);
      expect(saved.aiDisclosure?.destination).toEqual({ provider: 'Hosted API', model: 'fixture-model', route, offDevice: true });
      expect(saved.aiDisclosure?.messages[1]?.content).toContain('Add classes');
      return saved.aiDisclosure!.consentId;
    };
    expect(saved.revisionAvailable).toBe(false);
    expect((await change('prepare_ai', request)).status).toBe(409);
    configured = true;
    expect((await confirm(randomUUID())).status).toBe(409);
    expect((await confirm(await prepare(), { note: 'Remove classes' })).status).toBe(409);
    const changedRoute = await prepare();
    route = 'https://another.example';
    expect((await confirm(changedRoute)).status).toBe(409);
    const restarted = await prepare();
    mount = await createCookbookOnboarding(localOptions); await read();
    expect(saved.aiDisclosure).toBeUndefined();
    expect((await confirm(restarted)).status).toBe(409);
    const cancelled = await prepare();
    expect((await change('cancel_ai', { consentId: cancelled })).status).toBe(200);
    expect((await confirm(cancelled)).status).toBe(409);
    const otherOwner = await prepare();
    const owner = actor;
    actor = { tenantId: owner.tenantId, userId: randomUUID() };
    await read(); await change('welcome'); await change('skip'); await change('blank');
    expect((await confirm(otherOwner)).status).toBe(409);
    actor = owner; await read();
    expect(chat).not.toHaveBeenCalled();
    failDuringInference = true;
    const failed = await prepare();
    expect((await confirm(failed)).status).toBe(409);
    expect((await confirm(failed)).status).toBe(409);
    expect(chat).toHaveBeenCalledTimes(1);
    failDuringInference = false;
    revokeDuringInference = true;
    expect((await confirm(await prepare())).status).toBe(409);
    await read(); expect(saved.revision).toBe(original.revision);
    expect(saved.proposal).toEqual(original.proposal);
    configured = true; revokeDuringInference = false;
    const receipt = await prepare();
    const started = new Promise<void>(resolve => { startInference = resolve; });
    const inference = confirm(receipt);
    await started;
    expect((await confirm(receipt)).status).toBe(409);
    finishInference?.();
    expect((await inference).status).toBe(200);
    expect((await confirm(receipt)).status).toBe(409);
    expect(chat).toHaveBeenCalledTimes(3);
    expect(saved.proposal?.id).not.toBe(original.proposal?.id);
    expect(saved.proposal?.recipes[0].selected).toBe(true);
    expect(saved.preview).toBeNull();
    expect(vi.mocked(options.invoke).mock.calls.filter(([, , args]) => args.apply)).toHaveLength(0);
  });
  it('preserves template setup when the host has no workbook capability', async () => {
    const revision = saved.revision;
    for (const action of ['propose', 'blank', 'edit']) {
      const response = await change(action, action === 'propose' ? { uploadId: 'source' } : action === 'edit' ? { recipeIds: [] } : {});
      expect(response.status).toBe(404);
    }
    await read(); expect(saved.revision).toBe(revision);
    expect(saved.proposal).toBeNull();
    await change('welcome'); await change('skip');
    expect(saved.templates.map(({id}) => id)).toEqual(['yoga-studio']);
    await change('preview', { id: 'yoga-studio' }); await change('apply');
    approval = 'succeeded'; await read();
    await change('restart'); expect(saved.rerunning).toBe(true);
    expect(saved.templates.map(({id}) => id)).toEqual(['yoga-studio']);
    await change('preview', { id: 'yoga-studio' }); await change('cancel');
    expect(saved.step).toBe('done');
  });
  it('resumes templates if a previously enabled workbook capability disappears before approval', async () => {
    mount = await createCookbookOnboarding({ ...options, workbookSource: () => null }); await read();
    await change('welcome'); await change('skip');
    expect((await change('blank')).status).toBe(200);
    expect(saved.proposal).toBeTruthy();
    mount = await createCookbookOnboarding(options); await read();
    expect(saved.proposal).toBeNull();
    expect(saved.preview).toBeNull();
    expect(saved.templates.map(({id}) => id)).toEqual(['yoga-studio']);
    expect((await change('preview', { id: 'yoga-studio' })).status).toBe(200);
  });
  it('rejects concurrent apply and stale replay before creating a second approval', async () => {
    await change('welcome'); await change('skip'); await change('preview', { id: 'yoga-studio' });
    const invoke = vi.mocked(options.invoke);
    const original = invoke.getMockImplementation()!;
    let entered!: () => void; let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    invoke.mockImplementation(async (...args) => {
      if (args[2].apply) { entered(); await blocked; }
      return original(...args);
    });
    const request = { action: 'apply', revision: saved.revision };
    const first = mount.handle(event(request));
    await started;
    try {
      expect((await mount.handle(event(request))).status).toBe(409);
    } finally {
      release();
    }
    expect((await first).status).toBe(200);
    expect((await mount.handle(event(request))).status).toBe(409);
    expect(invoke.mock.calls.filter(([, , args]) => args.apply)).toHaveLength(1);
  });
  it('requires a fresh owner review when the compiled provider or profile changes across restart', async () => {
    mount = await createCookbookOnboarding({ ...options, compositionIdentity: 'original' });
    await read();
    await change('welcome'); await change('skip'); await change('preview', { id: 'yoga-studio' });
    mount = await createCookbookOnboarding({ ...options, compositionIdentity: 'changed' });
    await read();
    expect((await change('apply')).status).toBe(409);
    expect(vi.mocked(options.invoke).mock.calls.filter(([, , args]) => args.apply)).toHaveLength(0);
    await change('preview', { id: 'yoga-studio' });
    expect((await change('apply')).status).toBe(200);
  });
  it('resumes each step, including preview and pending approval, and never restarts completed onboarding', async () => {
    expect(saved.step).toBe('welcome');
    await change('welcome'); expect(saved.step).toBe('ai');
    mount = await createCookbookOnboarding(options); await read(); expect(saved.step).toBe('ai');
    await change('skip'); expect(saved.step).toBe('template');
    await change('preview', { id: 'yoga-studio' }); expect(saved.preview?.after).toEqual(['Our customers']);
    mount = await createCookbookOnboarding(options); await read(); expect(saved.selected).toBe('yoga-studio');
    await change('apply'); expect(saved.approvalId).toBe('hold-1'); expect(saved.completed).toBe(false);
    mount = await createCookbookOnboarding(options); approval = 'succeeded'; await read(); expect(saved.step).toBe('done'); expect(saved.completed).toBe(true);
    expect((await change('welcome')).status).toBe(409);
    mount = await createCookbookOnboarding(options); await read(); expect(saved.step).toBe('done');
    await change('restart'); expect(saved.rerunning).toBe(true); expect(saved.completed).toBe(true);
    await change('preview', { id: 'yoga-studio' }); await change('cancel'); expect(saved.step).toBe('done');
  });
  it('keeps the template step on failure and requires a new preview after a changed app', async () => {
    await change('welcome'); await change('continue'); await change('preview', { id: 'yoga-studio' });
    const before = saved.revision; fail = true;
    const response = await change('apply'); expect(response.status).toBe(503); expect(await response.text()).not.toContain('private');
    fail = false; await read(); expect(saved.revision).toBe(before); expect(saved.step).toBe('template');
    changed = true; expect((await change('apply')).status).toBe(409);
    await change('preview', { id: 'yoga-studio' }); await change('apply'); expect(saved.approvalId).toBe('hold-1');
    approval = 'failed'; await read(); await change('preview', { id: 'yoga-studio' }); expect(saved.approvalId).toBeNull();
    await change('apply'); approval = 'denied'; await read(); await change('preview', { id: 'yoga-studio' }); expect(saved.step).toBe('template');
  });
  it('rejects stale tabs, unknown actions, invalid steps, malformed/oversized requests, foreign origins and nonowners', async () => {
    const stale = saved.revision;
    expect((await change('apply')).status).toBe(409); expect((await change('restart')).status).toBe(409);
    await change('welcome');
    expect((await mount.handle(event({ action: 'skip', revision: stale }))).status).toBe(409);
    expect((await mount.handle(event({ action: 'skip', revision: saved.revision, initialSetup: true }))).status).toBe(400);
    expect((await change('unknown')).status).toBe(400);
    expect((await mount.handle(event('{'))).status).toBe(400);
    expect((await mount.handle(event(' '.repeat(4097)))).status).toBe(413);
    expect((await mount.handle(event({ action: 'skip', revision: saved.revision }, { origin: 'https://foreign.invalid' }))).status).toBe(403);
    expect((await mount.handle(event(undefined, { user: 'other' }))).status).toBe(403);
    const owner = actor; actor = { tenantId: randomUUID(), userId: randomUUID() }; await read(); expect(saved.step).toBe('welcome'); actor = owner; await read(); expect(saved.step).toBe('ai');
  });
  it('derives initial setup only from durable unfinished progress, never a restart', async () => {
    await change('welcome'); await change('skip'); await change('preview', { id: 'yoga-studio' }); await change('apply');
    approval = 'succeeded'; await read();
    await change('restart'); await change('preview', { id: 'yoga-studio' }); await change('apply');
    expect(vi.mocked(options.invoke).mock.calls.filter(([, name, args]) => name === 'cookbook.apply' && args.apply).map(call => call[3])).toEqual([true, false]);
  });
  it('keeps a completed app usable when pre-built components are off, with a cancellable empty replacement picker', async () => {
    await change('welcome'); await change('skip'); await change('preview', { id: 'yoga-studio' }); await change('apply');
    approval = 'succeeded'; await read();
    vi.mocked(options.invoke).mockRejectedValue(Object.assign(new Error('not offered'), { code: 'forbidden' }));
    await read(); expect(saved.completed).toBe(true);
    await change('restart'); expect(saved.templates).toEqual([]);
    await change('cancel'); expect(saved.step).toBe('done');
  });
  it.each([true, false])('walks a rerun back and forward like first-run setup, and cancel restores the finished setup (workbook: %s)', async (workbook) => {
    const localOptions: typeof options = { ...options, ...(workbook ? { workbookSource: () => null } : {}) };
    mount = await createCookbookOnboarding(localOptions); await read();
    await change('welcome'); await change('skip');
    if (workbook) {
      await change('blank');
      vi.mocked(options.invoke).mockResolvedValue({ status: 'preview', summary: '', revision: 0, previewToken: randomUUID(), diff: { before: empty, after: yoga } });
      await change('preview', { id: saved.proposal!.id });
      vi.mocked(options.invoke).mockResolvedValueOnce({ status: 'preview', summary: '', revision: 0, previewToken: randomUUID(), diff: { before: empty, after: yoga } }).mockResolvedValueOnce({ status: 'approval_required', summary: '', approvalId: 'hold-1' });
    } else await change('preview', { id: 'yoga-studio' });
    await change('apply');
    approval = 'succeeded'; await read();
    const { revision: _revision, ...finished } = saved;
    expect(finished).toMatchObject({ step: 'done', completed: true, rerunning: false, approvalId: 'hold-1' });
    expect(!!finished.proposal).toBe(workbook);

    expect((await change('welcome')).status).toBe(409);
    await change('restart');
    expect(saved).toMatchObject({ step: 'template', rerunning: true, selected: null, approvalId: null });
    for (const step of ['ai', 'welcome']) {
      expect((await change('back')).status).toBe(200);
      expect(saved).toMatchObject({ step, rerunning: true, completed: true });
      // Each step survives a restart of the app.
      mount = await createCookbookOnboarding(localOptions); await read();
      expect(saved.step).toBe(step);
    }
    expect((await change('back')).status).toBe(409);
    expect((await change('welcome')).status).toBe(200);
    expect((await change('skip')).status).toBe(200);
    expect(saved.step).toBe('template');
    if (workbook) {
      await change('blank'); expect(saved.proposal).not.toBeNull();
      await change('back'); expect(saved).toMatchObject({ step: 'template', proposal: null });
    }
    await change('back');
    expect((await change('cancel')).status).toBe(200);
    const { revision: _restored, ...restored } = saved;
    expect(restored).toEqual(finished);
    expect(JSON.stringify(saved)).not.toContain('beforeRerun');
    // It can be done again, and still restores the same setup.
    await change('restart'); await change('cancel');
    expect(saved).toMatchObject(finished);
  });

});
