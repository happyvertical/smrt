import { beforeEach, expect, it, vi } from 'vitest';
import { commerceStockForms, commerceStockRecipeSurface } from '../../commerce/src/index.js';
import { scopeModels } from '../cookbook-template/src/lib/native-operations/profile-models.js';

const fakes = vi.hoisted(() => ({ surface: {} as Record<string, unknown> }));
vi.mock('#lib/server/smrt.js', () => ({ host: { get recipeSurfaces() { return fakes.surface; } } }));
vi.mock('../cookbook-template/src/lib/server/native-recipes.js', async () => ({
  nativeOperationForms: commerceStockForms,
  nativeRecordSetupLink: () => null,
}));
import { actions, load } from '../cookbook-template/src/routes/operations/[recipe]/[operation]/+page.server.js';

const recipe = 'commerce.market-stock';
const sale = { id: 'sale-12345', status: 'draft', currency: 'CAD', reference: '', customerId: 'nameless' };
const lines = [
  { id: 'l1', contractId: sale.id, skuId: 'bread', quantity: 1, unitPrice: 450 },
  { id: 'l2', contractId: sale.id, skuId: 'gone', quantity: 2, unitPrice: 300 },
];
const invoke = vi.fn(async () => ({ receipt: { contractId: sale.id } }));
const rows: Record<string, Record<string, unknown>[]> = {
  [scopeModels.order]: [sale],
  // Nobody ever named this customer, so the sale has no label of its own.
  [scopeModels.customer]: [{ id: 'nameless', profileId: '' }],
  [scopeModels.product]: [{ id: 'bread', name: 'Bread' }],
  [scopeModels.profile]: [],
};

beforeEach(() => {
  invoke.mockClear();
  fakes.surface = {
    definitions: async () => [{ recipeId: recipe, operations: commerceStockRecipeSurface(recipe, async () => { throw new Error('unused'); }, () => true).operations }],
    referenceLabelField: () => 'name',
    modelRowsByIds: async (model: string, _locals: object, ids: string[]) => (rows[model] ?? []).filter(({ id }) => ids.includes(String(id))),
    modelRecord: async (model: string, id: string) => (rows[model] ?? []).find((row) => row.id === id) ?? null,
    modelChildren: async () => lines,
    modelPage: async (model: string, _locals: object, _page: number, search: string) => ({ rows: search ? [] : rows[model] ?? [], more: false, searchable: true }),
    invoke,
  };
});

function event(operation: string, form?: Record<string, string>, query = '') {
  const url = new URL(`https://app.test/operations/${recipe}/${operation}?record=${sale.id}${query}`);
  return {
    url, locals: {}, params: { recipe, operation }, parent: async () => ({}),
    request: new Request(url, form ? { method: 'POST', body: new URLSearchParams(form) } : {}),
  } as never;
}
const operationId = '00000000-0000-4000-8000-000000000001';

it('works on a sale that has no name to show, as its page offers', async () => {
  expect(await load(event('cancelDraftOrder'))).toMatchObject({ record: { selected: { contractId: { id: sale.id, label: '#sale-123' } } } });
  const sent = { operationId, contractId: sale.id, effectiveAt: '2026-12-14' };
  expect(await actions.default(event('cancelDraftOrder', sent))).toMatchObject({ order: sale.id });
  expect(invoke).toHaveBeenCalledWith(recipe, 'cancelDraftOrder', {}, expect.objectContaining({ contractId: sale.id }));

  // An id this person cannot read is still refused before anything runs.
  invoke.mockClear();
  expect(await actions.default(event('cancelDraftOrder', { ...sent, contractId: 'someone-elses' }))).toMatchObject({ status: 400 });
  expect(invoke).not.toHaveBeenCalled();
});

it('does not say products are missing when a search on a later row finds none', async () => {
  const missing = async (query: string) => ((await load(event('changeDraftOrder', undefined, query))) as { missing: { name: string }[] }).missing.map(({ name }) => name);
  expect(await missing('&lines.skuId.q=nothing')).not.toContain('lines.skuId.1');
  rows[scopeModels.product] = [];
  expect(await missing('')).toContain('lines.skuId.1');
});
