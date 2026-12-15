import { randomUUID } from 'node:crypto';
import { host } from '#lib/server/smrt.js';
import { error, fail, redirect } from '@sveltejs/kit';
import { operationSetupLink } from '../../../lib/native-operations/forms.js';
import { scopeModels } from '../../../lib/native-operations/profile-models.js';
import { nativeRecordSetupForms, nativeSetupOperation, nativeStockSelections } from '../../../lib/server/native-recipes.js';
import type { Actions, PageServerLoad } from './$types';

const endpoint = '/api/recipes/approval';
const setupEndpoint = '/api/recipes/setup';
async function status(fetch: typeof globalThis.fetch) {
  const response = await fetch(endpoint);
  if (!response.ok) error(response.status);
  return response.json();
}

export const load: PageServerLoad = async ({ fetch, locals, parent }) => {
  const surface = host.recipeSurfaces;
  if (!surface) error(404);
  const current = await status(fetch);
  const { cookbookApp } = await parent();
  const recipes = cookbookApp?.cookbook.recipes ?? [];
  const [locations, products] = await Promise.all([
    surface.references(scopeModels.location, locals),
    surface.references(scopeModels.product, locals),
  ]);
  return {
    setupOperationId: randomUUID(), active: !!current.active, approvalId: current.savedApprovalId as string | null, locations, products,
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
      return fail(400, { message: 'Enter a name for the stock location.', setupOperationId: typeof operationId === 'string' ? operationId : randomUUID() });
    }
    const response = await fetch(setupEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: url.origin },
      body: JSON.stringify({ action: 'preview', ...nativeSetupOperation, input: { operationId, name } }),
    });
    if (!response.ok) return fail(response.status, { message: 'The stock location could not be reviewed.', setupOperationId: operationId });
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
    await status(fetch);
    const form = await request.formData();
    const [locations, products] = await Promise.all([
      surface.references(scopeModels.location, locals),
      surface.references(scopeModels.product, locals),
    ]);
    const locationId = form.get('location');
    const location = locations.find(({ id }) => id === locationId);
    const skuUnits = Object.fromEntries(products.flatMap(({ id }) => {
      const unit = form.get(`unit:${id}`);
      return typeof unit === 'string' && unit.trim() ? [[id, unit.trim()]] : [];
    }));
    if (!location || !Object.keys(skuUnits).length) return fail(400, { message: 'Choose a stock location and enter a unit for at least one product.' });
    const choices = nativeStockSelections();
    const settings = Object.fromEntries(choices.map(({ recipeId, bindingId }) => [recipeId, { [bindingId]: { locationId, skuUnits } }]));
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', origin: url.origin }, body: JSON.stringify({ action: 'preview', choices, settings }) });
    if (!response.ok) return fail(response.status, { message: 'The installed recipes could not be reviewed with these settings.' });
    const proposed = await response.json();
    return {
      review: {
        revision: proposed.revision,
        digest: proposed.digest,
        operations: proposed.approval.operations as { recipeId: string; operations: string[] }[],
        settings: JSON.stringify(settings),
        location: location.label,
        units: products.flatMap(({ id, label }) => skuUnits[id] ? [{ label, unit: skuUnits[id] }] : []),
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
  approve: async ({ fetch, request, url }) => {
    await status(fetch);
    const form = await request.formData();
    const revision = Number(form.get('revision'));
    const digest = form.get('digest');
    let settings: unknown;
    try { settings = JSON.parse(String(form.get('settings'))); }
    catch { return fail(400, { message: 'Review the operations again before approving.' }); }
    if (!Number.isSafeInteger(revision) || typeof digest !== 'string') return fail(400, { message: 'Review the operations again before approving.' });
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', origin: url.origin }, body: JSON.stringify({ action: 'approve', revision, digest, choices: nativeStockSelections(), settings }) });
    if (!response.ok) return fail(response.status, { message: 'Approval could not be saved. Review the current operations again.' });
    redirect(303, '/operations');
  },
};
