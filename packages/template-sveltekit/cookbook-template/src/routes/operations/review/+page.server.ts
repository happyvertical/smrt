import { randomUUID } from 'node:crypto';
import { host } from '#lib/server/smrt.js';
import { error, fail, redirect } from '@sveltejs/kit';
import { operationSetupLink } from '../../../lib/native-operations/forms.js';
import { nativePage } from '../../../lib/native-operations/paging.js';
import { scopeModels } from '../../../lib/native-operations/profile-models.js';
import { nativeRecordSetupForms, nativeSetupOperation, nativeStockSelections } from '../../../lib/server/native-recipes.js';
import type { Actions, PageServerLoad } from './$types';

const endpoint = '/api/recipes/approval';
const setupEndpoint = '/api/recipes/setup';
type StockDraft = { locationId: string; skuUnits: Record<string, string> };
type ApprovalStatus = {
  revision: number;
  active: { settings: Settings } | null;
  savedSettings?: Settings;
  savedApprovalId: string | null;
};
type Settings = Record<string, Record<string, unknown>>;
type ReferenceRow = { id: string; [key: string]: string | number | boolean | null };

function stockDraft(value: unknown): StockDraft | null {
  if (!value || typeof value !== 'object' || !('locationId' in value) || typeof value.locationId !== 'string' || value.locationId.length > 200
    || !('skuUnits' in value) || !value.skuUnits || typeof value.skuUnits !== 'object' || Array.isArray(value.skuUnits)) return null;
  const entries = Object.entries(value.skuUnits);
  if (entries.length > 1000 || entries.some(([id, unit]) =>
    id.length === 0 || id.length > 200 || typeof unit !== 'string' || !unit.trim())) return null;
  return { locationId: value.locationId, skuUnits: Object.fromEntries(entries) };
}

function savedDraft(current: ApprovalStatus): StockDraft | null {
  const settings = current.active?.settings ?? current.savedSettings;
  const saved = nativeStockSelections().map(({ recipeId, bindingId }) => settings?.[recipeId]?.[bindingId]);
  const populated = saved.filter((value) => value !== undefined);
  if (!populated.length) return { locationId: '', skuUnits: {} };
  const first = stockDraft(populated[0]);
  if (!first) return null;
  for (const value of populated.slice(1)) {
    const draft = stockDraft(value);
    if (!draft || draft.locationId !== first.locationId
      || Object.keys(draft.skuUnits).length !== Object.keys(first.skuUnits).length
      || Object.entries(first.skuUnits).some(([id, unit]) => !Object.hasOwn(draft.skuUnits, id) || draft.skuUnits[id] !== unit)) return null;
  }
  return first;
}

function labels(rows: readonly ReferenceRow[]) {
  return rows.flatMap(({ id, name }) => typeof name === 'string' ? [{ id, label: name }] : []);
}

function parseDraft(raw: FormDataEntryValue | null): StockDraft | null {
  if (typeof raw !== 'string') return null;
  try { return stockDraft(JSON.parse(raw)); }
  catch { return null; }
}

type ReviewEvent = Parameters<NonNullable<Actions['review']>>[0];

async function scopedDraft(draft: StockDraft, locals: ReviewEvent['locals']) {
  const surface = host.recipeSurfaces;
  if (!surface) error(404);
  const skuIds = Object.keys(draft.skuUnits);
  const [locationRows, productRows] = await Promise.all([
    draft.locationId ? surface.modelRowsByIds(scopeModels.location, locals, [draft.locationId]) : [],
    surface.modelRowsByIds(scopeModels.product, locals, skuIds),
  ]);
  const location = labels(locationRows)[0];
  const products = labels(productRows);
  return {
    draft: {
      locationId: location?.id ?? '',
      skuUnits: Object.fromEntries(products.map(({ id }) => [id, draft.skuUnits[id]])),
    },
    products,
    location,
    omittedProducts: skuIds.length - products.length,
    omittedLocation: !!draft.locationId && !location,
  };
}

type ScopedDraft = Awaited<ReturnType<typeof scopedDraft>>;

function recoverDraft(scoped: ScopedDraft | null, expectedRevision: number, expectedApprovalId: string | null) {
  const keep = scoped && JSON.stringify(scoped.draft).length <= 65_536;
  return fail(409, {
    expectedRevision,
    expectedApprovalId,
    staleReview: true,
    ...(keep ? {
      draft: scoped.draft,
      location: scoped.location,
      omittedProducts: scoped.omittedProducts,
      omittedLocation: scoped.omittedLocation,
      reconcile: true,
    } : {}),
  });
}

/**
 * Units the person already approved while importing a workbook, offered as a
 * starting point the first time. They are saved only through the same review.
 */
async function importedUnits(event: Parameters<PageServerLoad>[0]): Promise<Record<string, string>> {
  const workbook = host.workbookImport;
  if (!workbook) return {};
  const { entries } = await workbook.list({ event }).catch(() => ({ entries: [] }));
  const latest = entries.find(({ receipt }) => receipt);
  const saved = latest && await workbook.load({ event, proposalId: latest.proposalId }).catch(() => null);
  if (!saved?.receipt) return {};
  const units = new Map([...saved.preview.sales, ...saved.preview.opening].map(({ productKey, unit }) => [productKey, unit]));
  return Object.fromEntries(saved.receipt.products.flatMap(({ key, skuId }) => units.get(key)?.trim() ? [[skuId, units.get(key)!]] : []));
}

async function status(fetch: typeof globalThis.fetch): Promise<ApprovalStatus> {
  const response = await fetch(endpoint);
  if (!response.ok) error(response.status);
  return response.json();
}

export const load: PageServerLoad = async (event) => {
  const { fetch, locals, parent, url } = event;
  const surface = host.recipeSurfaces;
  if (!surface) error(404);
  const current = await status(fetch);
  const { cookbookApp } = await parent();
  const recipes = cookbookApp?.cookbook.recipes ?? [];
  const locationPage = nativePage(url, 'location');
  const productPage = nativePage(url, 'products');
  const saved = savedDraft(current);
  const draft = saved && !saved.locationId && !Object.keys(saved.skuUnits).length
    ? { ...saved, skuUnits: await importedUnits(event) }
    : saved;
  const [locationRead, productRead, visibleDraft] = await Promise.all([
    surface.modelPage(scopeModels.location, locals, locationPage.page, locationPage.search),
    surface.modelPage(scopeModels.product, locals, productPage.page, productPage.search),
    draft ? scopedDraft(draft, locals) : null,
  ]);
  return {
    setupOperationId: randomUUID(), active: !!current.active, approvalId: current.savedApprovalId, revision: current.revision,
    draft: visibleDraft?.draft ?? null, selectedLocation: visibleDraft?.location,
    omittedProducts: draft === saved ? visibleDraft?.omittedProducts ?? 0 : 0, omittedLocation: visibleDraft?.omittedLocation ?? false,
    locations: labels(locationRead.rows), products: labels(productRead.rows),
    locationPage: { ...locationPage, more: locationRead.more, searchable: locationRead.searchable },
    productPage: { ...productPage, more: productRead.more, searchable: productRead.searchable },
    setupLinks: nativeRecordSetupForms.flatMap(({ form }) => recipes.includes(form.recipeId) ? [operationSetupLink(form)] : []),
    customers: recipes.includes('commerce.customers'),
  };
};

export const actions: Actions = {
  reviewLocation: async ({ fetch, request, url }) => {
    await status(fetch);
    if (!nativeSetupOperation) error(404);
    const form = await request.formData();
    const operationId = form.get('operationId');
    const name = form.get('name');
    if (typeof operationId !== 'string' || typeof name !== 'string' || !name.trim()) {
      return fail(400, { message: 'Enter a name for the stock location.', setupOperationId: typeof operationId === 'string' ? operationId : randomUUID(), setupName: typeof name === 'string' ? name : '' });
    }
    const response = await fetch(setupEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: url.origin },
      body: JSON.stringify({ action: 'preview', ...nativeSetupOperation, input: { operationId, name } }),
    });
    if (!response.ok) return fail(response.status, { message: 'The stock location could not be reviewed.', setupOperationId: operationId, setupName: name });
    const preview = await response.json();
    return { locationReview: { revision: preview.revision, digest: preview.digest, input: JSON.stringify(preview.input), name: preview.input.name as string } };
  },
  approveLocation: async ({ fetch, request, url }) => {
    await status(fetch);
    if (!nativeSetupOperation) error(404);
    const form = await request.formData();
    const revision = Number(form.get('revision'));
    const digest = form.get('digest');
    let input: unknown;
    try { input = JSON.parse(String(form.get('input'))); }
    catch { return fail(400, { message: 'Review the stock location again before confirming.' }); }
    if (!Number.isSafeInteger(revision) || typeof digest !== 'string') return fail(400, { message: 'Review the stock location again before confirming.' });
    const response = await fetch(setupEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: url.origin },
      body: JSON.stringify({ action: 'approve', ...nativeSetupOperation, revision, digest, input }),
    });
    if (!response.ok) return fail(response.status, { message: 'The stock location could not be created. Check for an existing location and review it again.' });
    redirect(303, '/operations/review');
  },
  review: async ({ fetch, request, locals, url }) => {
    const surface = host.recipeSurfaces;
    if (!surface) error(404);
    const current = await status(fetch);
    const form = await request.formData();
    const expectedRevision = Number(form.get('expectedRevision'));
    const expectedApprovalId = String(form.get('expectedApprovalId') ?? '') || null;
    const stale = expectedRevision !== current.revision || expectedApprovalId !== current.savedApprovalId;
    if (!savedDraft(current)) return fail(409, { message: 'The existing stock bindings have different settings and cannot be edited together.' });
    const draft = parseDraft(form.get('draft'));
    if (!draft) {
      if (stale) return recoverDraft(null, expectedRevision, expectedApprovalId);
      return fail(400, { message: 'The stock settings are invalid. Enter units for up to 1,000 products.' });
    }
    const scoped = await scopedDraft(draft, locals);
    if (stale || scoped.omittedProducts || scoped.omittedLocation) return recoverDraft(scoped, expectedRevision, expectedApprovalId);
    const { location, products } = scoped;
    const retry = { draft: scoped.draft, location, expectedRevision, expectedApprovalId };
    if (!location || !products.length) return fail(400, { ...retry, message: 'Choose a stock location and enter a unit for at least one product.' });
    const choices = nativeStockSelections();
    const sharedSettings = { targets: choices.map(({ recipeId, bindingId }) => ({ recipeId, bindingId })), value: draft };
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: url.origin },
      body: JSON.stringify({ action: 'preview', choices, sharedSettings, expectedRevision, expectedApprovalId }),
    });
    if (!response.ok) {
      const fresh = await scopedDraft(draft, locals);
      if (response.status === 409 || fresh.omittedProducts || fresh.omittedLocation) return recoverDraft(fresh, expectedRevision, expectedApprovalId);
      return fail(response.status, {
        ...retry,
        message: response.status === 413 ? 'The stock settings exceed the approval size limit. Shorten the units and review again.'
          : 'The installed recipes could not be reviewed with these settings.',
      });
    }
    const proposed = await response.json();
    return {
      review: {
        revision: proposed.revision,
        expectedApprovalId,
        digest: proposed.digest,
        operations: proposed.approval.operations as { recipeId: string; operations: string[] }[],
        sharedSettings: JSON.stringify(sharedSettings),
        location: location.label,
        units: products.map(({ id, label }) => ({ id, label, unit: draft.skuUnits[id] })),
      },
    };
  },
  revoke: async ({ fetch, request, url }) => {
    await status(fetch);
    const id = (await request.formData()).get('approvalId');
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', origin: url.origin }, body: JSON.stringify({ action: 'revoke', id }) });
    if (!response.ok) return fail(response.status, { message: 'Approval could not be revoked.' });
    redirect(303, '/operations');
  },
  approve: async ({ fetch, request, url, locals }) => {
    await status(fetch);
    const form = await request.formData();
    const revision = Number(form.get('revision'));
    const digest = form.get('digest');
    let sharedSettings: { value?: unknown } | null;
    try { sharedSettings = JSON.parse(String(form.get('sharedSettings'))); }
    catch { return fail(400, { message: 'Review the operations again before approving.' }); }
    if (!Number.isSafeInteger(revision) || typeof digest !== 'string') return fail(400, { message: 'Review the operations again before approving.' });
    const expectedApprovalId = String(form.get('expectedApprovalId') ?? '') || null;
    const draft = stockDraft(sharedSettings?.value);
    if (!draft) return fail(400, { message: 'Review the operations again before approving.' });
    const visible = await scopedDraft(draft, locals);
    if (visible.omittedProducts || visible.omittedLocation) return recoverDraft(visible, revision, expectedApprovalId);
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', origin: url.origin }, body: JSON.stringify({ action: 'approve', revision, digest, choices: nativeStockSelections(), sharedSettings, expectedRevision: revision, expectedApprovalId }) });
    if (!response.ok) {
      const scoped = await scopedDraft(draft, locals);
      if (response.status === 409 || scoped.omittedProducts || scoped.omittedLocation) return recoverDraft(scoped, revision, expectedApprovalId);
      return fail(response.status, {
        draft: scoped.draft,
        location: scoped.location,
        expectedRevision: revision,
        expectedApprovalId,
        message: 'Approval could not be saved. Review the current operations again.',
      });
    }
    redirect(303, '/operations');
  },
};
