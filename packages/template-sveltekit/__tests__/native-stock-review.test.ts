import { beforeEach, expect, it, vi } from 'vitest';

const market = { recipeId: 'commerce.market-stock', bindingId: 'stock' };
const purchase = { recipeId: 'commerce.purchase-stock', bindingId: 'stock' };
vi.mock('#lib/server/smrt.js', () => ({
  host: {
    recipeSurfaces: {
      modelRowsByIds: async (_model: string, _locals: unknown, ids: string[]) => {
        // As the host refuses it.
        if (ids.length > 1000) throw new Error('Check the selected records.');
        return ids.map((id) => ({ id, name: `Name ${id}` }));
      },
      modelRecord: async (_model: string, id: string) => ({ id, name: id }),
    },
  },
}));
vi.mock('../cookbook-template/src/lib/server/native-recipes.js', () => ({
  nativeRecordSetupForms: [],
  nativeSetupOperation: undefined,
  nativeStockSelections: (recipes?: readonly string[]) =>
    [market, purchase].filter(
      ({ recipeId }) => !recipes || recipes.includes(recipeId),
    ),
}));
import { actions } from '../cookbook-template/src/routes/operations/review/+page.server.js';

const draft = JSON.stringify({ locationId: 'l1', skuUnits: { s1: 'dozen' } });
let sent: { action: string; choices: unknown[]; sharedSettings: { targets: unknown[] } }[];
function event(recipes: string[], fields: Record<string, string>) {
  const url = new URL('http://127.0.0.1/operations/review');
  return {
    url,
    locals: {},
    request: new Request(url, {
      method: 'POST',
      body: new URLSearchParams(fields),
    }),
    fetch: async (_url: string, init?: RequestInit) => {
      if (!init) return Response.json({ revision: 1, active: null, savedApprovalId: null, recipes });
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ revision: 1, digest: 'd', approval: { operations: [] } });
    },
  } as never;
}
beforeEach(() => {
  sent = [];
});

it('asks to approve only the stock features this app has', async () => {
  // The wizard gives a shop with sales no purchasing; asking for both was refused.
  const result = await actions.review(
    event(['commerce.market-stock'], { expectedRevision: '1', draft }),
  );
  expect(result).toMatchObject({ review: { digest: 'd' } });
  expect(sent).toMatchObject([
    { action: 'preview', choices: [market], sharedSettings: { targets: [market] } },
  ]);
  expect(sent[0].choices).toHaveLength(1);

  const shared = JSON.stringify({ targets: [market], value: JSON.parse(draft) });
  await expect(
    actions.approve(
      event(['commerce.market-stock'], { revision: '1', digest: 'd', sharedSettings: shared }),
    ),
  ).rejects.toMatchObject({ status: 303, location: '/operations' });
  expect(sent[1]).toMatchObject({ action: 'approve', choices: [market] });
  expect(sent[1].choices).toHaveLength(1);
});

it('says so when the app has nothing that changes stock', async () => {
  const result = await actions.review(
    event(['commerce.sales'], { expectedRevision: '1', draft }),
  );
  expect(result).toMatchObject({ status: 400 });
  expect(sent).toEqual([]);
});

it('takes every product a workbook can bring', async () => {
  const skuUnits = Object.fromEntries(
    Array.from({ length: 20_000 }, (_, index) => [`s${index}`, 'dozen']),
  );
  const result = await actions.review(
    event(['commerce.market-stock'], {
      expectedRevision: '1',
      draft: JSON.stringify({ locationId: 'l1', skuUnits }),
    }),
  );
  expect(result).toMatchObject({ review: { digest: 'd' } });
  expect((result as { review: { units: unknown[] } }).review.units).toHaveLength(20_000);
});
