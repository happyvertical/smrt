import { expect, it } from 'vitest';
import type {
  NativeWorkbookPreview,
  WorkbookDecisions,
} from '../host/workbook.js';
import {
  matchWorkbook,
  type WorkbookAppRecords,
  WorkbookEvidence,
} from '../host/workbook-match.js';
import { normalized } from '../host/workbook-repeats.js';

/**
 * An answer is used or asked again. It is never replaced in silence, whatever
 * the other rows, the other answers and the app hold.
 */
type Role = 'stock' | 'sales';
interface Row {
  role: Role;
  product: string;
  code: string;
}
interface Case {
  rows: Row[];
  catalog: string;
  answers: Record<string, string>;
}

const product = (
  skuId: string,
  name: string,
  code?: string,
  units: string[] = [],
) => ({
  productId: `p-${skuId}`,
  skuId,
  skuCode: code ?? `SKU-${skuId}`,
  ownCode: !!code,
  name,
  units,
});
const catalogs: Record<string, WorkbookAppRecords['products']> = {
  empty: [],
  'without a code': [product('s1', 'Eggs')],
  'with this code': [product('s1', 'Eggs', 'K1')],
  'with another code': [product('s1', 'Eggs', 'E0')],
  'two of one name': [product('s1', 'Eggs'), product('s2', 'Eggs', 'E0')],
  'in another unit': [product('s1', 'Eggs', 'K1', ['dozen'])],
};
const shapes = [
  ['Eggs', ''],
  ['Eggs', 'K1'],
  ['Eggs', 'K2'],
  ['Milk', ''],
  ['Milk', 'K1'],
] as const;

const keyOf = ({ product, code }: Row) =>
  code ? `sku:${code}` : `name:${product}`;
const idOf = (row: Row) => `${row.role}:${keyOf(row)}`;

function sheets(role: Role): Row[][] {
  const row = ([name, code]: (typeof shapes)[number], second = false): Row => ({
    role,
    product: name,
    // Rows with one code are one group, unless the code is written differently.
    code: second ? code.toLowerCase() : code,
  });
  return [
    [],
    ...shapes.map((shape) => [row(shape)]),
    ...shapes.flatMap((first) =>
      shapes
        .map((second) => [row(first), row(second, true)])
        .filter(([a, b]) => keyOf(a) !== keyOf(b)),
    ),
  ];
}

function source(rows: readonly Row[]): NativeWorkbookPreview {
  const read = (role: Role) =>
    rows.flatMap((row, index) =>
      row.role === role
        ? [
            {
              row: index + 2,
              sourceRowId: `row-${index}`,
              productKey: keyOf(row),
              product: row.product,
              ...(row.code ? { sku: row.code } : {}),
              quantity: 1,
              unit: 'each',
              // One place each, so that two counts are never a problem here.
              location: `Shop ${index}`,
              date: '2026-12-01',
              amountMinor: 100,
              currency: 'CAD',
              transactionKey: `sale-${index}`,
            },
          ]
        : [],
    );
  return {
    mapping: { stock: { sheet: 'stock' }, sales: { sheet: 'sales' } },
    opening: read('stock'),
    sales: read('sales'),
  } as unknown as NativeWorkbookPreview;
}

function match({ rows, catalog, answers }: Case) {
  return matchWorkbook(
    source(rows),
    { products: catalogs[catalog], locations: [], balances: [] },
    new WorkbookEvidence(),
    { products: answers } satisfies WorkbookDecisions,
  );
}

/** What is wrong with the result, or nothing. */
function broken(entry: Case): string | undefined {
  const { preview, questions, pending } = match(entry);
  const { rows, answers } = entry;
  const open = questions.products.filter(({ answer }) => !answer);
  const lost = open.find(
    ({ id, options }) =>
      ['new', 'skip'].includes(answers[id]) ||
      options.some(
        ({ value, otherUnit }) => !otherUnit && value === answers[id],
      ),
  );
  if (lost) return `${lost.id}: asks again, but ${answers[lost.id]} is offered`;
  if (pending)
    return open.length ? undefined : 'waits without showing a question';
  const placed = new Map(
    [...preview.opening, ...preview.sales].map((row) => [row.row, row]),
  );
  for (const [index, row] of rows.entries()) {
    const id = idOf(row);
    const given = answers[id];
    if (given === undefined) continue;
    const result = placed.get(index + 2);
    if (given === 'skip') {
      if (result) return `${id}: left out, but imported`;
      continue;
    }
    if (!result) return `${id}: ${given}, but not imported`;
    const key = result.productKey;
    const link = preview.links?.[key];
    const sharing = rows.filter(
      (_, other) => placed.get(other + 2)?.productKey === key,
    );
    if (given.startsWith('sku:')) {
      if (`sku:${link?.skuId}` !== given) return `${id}: not on ${given}`;
    } else if (given.startsWith('row:')) {
      if (link || !sharing.some((other) => `row:${idOf(other)}` === given))
        return `${id}: not on ${given}`;
    } else {
      if (link) return `${id}: new, but linked to ${link.skuId}`;
      // The product has the key of the row it was made for.
      const maker = sharing.find((other) => keyOf(other) === key.split('#')[0]);
      const same =
        maker?.code &&
        normalized(maker.code) === normalized(row.code) &&
        maker.product === row.product;
      if (maker !== row && !same)
        return `${id}: new, but merged into ${maker && idOf(maker)}`;
    }
  }
  // The person confirms the plan, so it has to say which answers it used.
  for (const [id, given] of Object.entries(answers))
    if (preview.decisions?.products?.[id] !== given)
      return `${id}: the review does not name the answer ${given}`;
}

/** Every answer the review can offer for each group, whatever the others say. */
function* cases(rows: Row[], catalog: string): Generator<Case> {
  const ids = rows.map(idOf);
  const choices = rows.map((_, index) => [
    undefined,
    'new',
    'skip',
    ...catalogs[catalog].map(({ skuId }) => `sku:${skuId}`),
    // A row can be linked to the product of a row that was read before it.
    ...ids.slice(0, index).map((id) => `row:${id}`),
  ]);
  const answers: (string | undefined)[] = [];
  function* fill(index: number): Generator<Case> {
    if (index === rows.length) {
      yield {
        rows,
        catalog,
        answers: Object.fromEntries(
          ids.flatMap((id, at) => {
            const answer = answers[at];
            return answer ? [[id, answer]] : [];
          }),
        ),
      };
      return;
    }
    for (const choice of choices[index]) {
      answers[index] = choice;
      yield* fill(index + 1);
    }
  }
  yield* fill(0);
}

it('uses every answer or asks again, for every small workbook', () => {
  let count = 0;
  const failures = new Map<string, string>();
  for (const catalog of Object.keys(catalogs))
    for (const stock of sheets('stock'))
      for (const sales of sheets('sales'))
        // Four rows with products in the app too take most of a minute.
        if (stock.length + sales.length < 4 || catalog === 'empty')
          for (const entry of cases([...stock, ...sales], catalog)) {
            count++;
            const reason = broken(entry);
            const kind = reason?.replace(/K\d/gi, 'K');
            if (kind && !failures.has(kind))
              failures.set(kind, `${reason} ${JSON.stringify(entry)}`);
          }
  expect([...failures.values()]).toEqual([]);
  // The number of cases, so that a change to them is seen.
  expect(count).toBe(371_848);
}, 60_000);
