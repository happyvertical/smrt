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
  /** A second code, from the column that names products. */
  key?: string;
  unit: string;
  location?: string;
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
              unit: row.unit,
              // One place each, so that two counts are never a problem here.
              location: row.location ?? `Shop ${index}`,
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
const keyOf = ({ product, code, key }: Row) =>
  key ? `external:${key}` : code ? `sku:${code}` : `name:${product}`;
const idOf = (row: Row) => `${row.role}:${keyOf(row)}`;
const match = (
  rows: readonly Row[],
  records: Partial<WorkbookAppRecords>,
  decisions: WorkbookDecisions,
) =>
  matchWorkbook(
    source(rows),
    { products: [], locations: [], balances: [], ...records },
    new WorkbookEvidence(),
    decisions,
  );

/** Every way to give each item one of its choices, or none. */
function* answered(
  choices: readonly (readonly [string, readonly string[]])[],
  given: Record<string, string> = {},
): Generator<Record<string, string>> {
  const [first, ...rest] = choices;
  if (!first) {
    yield given;
    return;
  }
  yield* answered(rest, given);
  for (const choice of first[1])
    yield* answered(rest, { ...given, [first[0]]: choice });
}

/** Run every case, and keep one example of each way to break the rule. */
function check() {
  const failures = new Map<string, string>();
  let count = 0;
  return {
    run(reason: string | undefined, entry: () => unknown) {
      count++;
      const kind = reason?.replace(/[KC]\d/gi, 'K');
      if (kind && !failures.has(kind))
        failures.set(kind, `${reason} ${JSON.stringify(entry())}`);
    },
    /** The number of cases is checked too, so that a change to it is seen. */
    done(cases: number) {
      expect([...failures.values()]).toEqual([]);
      expect(count).toBe(cases);
    },
  };
}

// Products -------------------------------------------------------------------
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
type Shape = Omit<Row, 'role'>;
const shape = (name: string, code = '', unit = 'each', key?: string): Shape => ({
  product: name,
  code,
  unit,
  ...(key ? { key } : {}),
});
const shapes = [
  shape('Eggs'),
  shape('Eggs', 'K1'),
  shape('Eggs', 'K2'),
  shape('Milk'),
  shape('Milk', 'K1'),
];
const dozen = shape('Eggs', 'K1', 'dozen');
const twoCodes = [
  shape('Eggs', '', 'each', 'C1'),
  shape('Eggs', 'K1', 'each', 'C1'),
];

function sheets(role: Role, from: readonly Shape[]): Row[][] {
  const row = (values: Shape, second = false): Row => ({
    ...values,
    role,
    // Rows with one code are one group, unless the code is written differently.
    ...(second && {
      code: values.code.toLowerCase(),
      ...(values.key ? { key: values.key.toLowerCase() } : {}),
    }),
  });
  return [
    [],
    ...from.map((first) => [row(first)]),
    ...from.flatMap((first) =>
      from
        .map((second) => [row(first), row(second, true)])
        .filter(([a, b]) => keyOf(a) !== keyOf(b)),
    ),
  ];
}

const codesOf = ({ code, key = '' }: Row) =>
  [code, key].filter(Boolean).map(normalized);
const sameCode = (a: Row, b: Row) =>
  a.product === b.product &&
  codesOf(a).some((code) => codesOf(b).includes(code));

/** What is wrong with the result, or nothing. */
function brokenProduct(
  rows: readonly Row[],
  products: WorkbookAppRecords['products'],
  answers: Record<string, string>,
): string | undefined {
  const { preview, questions, pending } = match(
    rows,
    { products },
    { products: answers },
  );
  const open = new Set(
    questions.products.flatMap(({ id, answer }) => (answer ? [] : [id])),
  );
  if (pending !== open.size > 0) return 'waits without showing a question';
  // Rows with an open question are not on a product yet.
  const keys = new Map(
    [...preview.opening, ...preview.sales].flatMap(({ row, productKey }) =>
      open.has(idOf(rows[row - 2])) ? [] : [[row - 2, productKey] as const],
    ),
  );
  /** The row a new product was made for. It has the key of that row. */
  const makerOf = (key: string | undefined) =>
    key === undefined || preview.links?.[key]
      ? undefined
      : rows.find(
          (row, at) =>
            keys.get(at) === key && keyOf(row) === key.split('#')[0],
        );
  const units = new Set([
    ...rows.map(({ unit }) => unit),
    ...products.flatMap((item) => item.units),
  ]);
  for (const [index, row] of rows.entries()) {
    const id = idOf(row);
    const given = answers[id];
    if (given === undefined) continue;
    const key = keys.get(index);
    if (open.has(id)) {
      const target = rows.findIndex((other) => `row:${idOf(other)}` === given);
      const there =
        given.startsWith('sku:') ||
        (rows[target]?.role === 'stock' &&
          row.role === 'sales' &&
          makerOf(keys.get(target)) === rows[target]);
      // Only stock in another unit, or a product that is gone, is refused.
      if (
        given === 'new' ||
        given === 'skip' ||
        (there && !(row.role === 'stock' && units.size > 1))
      )
        return `${id}: asked again, but ${given} can be used`;
      continue;
    }
    if (given === 'skip') {
      if (key !== undefined) return `${id}: left out, but imported`;
    } else if (key === undefined) return `${id}: ${given}, but not imported`;
    else if (given.startsWith('sku:')) {
      if (`sku:${preview.links?.[key]?.skuId}` !== given)
        return `${id}: not on ${given}`;
    } else {
      const maker = makerOf(key);
      // "New" for the same code, name and unit is one new product, when there
      // is only one that it can mean.
      const joined =
        maker &&
        sameCode(maker, row) &&
        maker.unit === row.unit &&
        !rows.some(
          (other, at) =>
            other !== maker &&
            other !== row &&
            sameCode(other, row) &&
            // Stock is read first, so its products are there to choose from.
            other.role === 'stock' &&
            row.role === 'sales' &&
            makerOf(keys.get(at)) === other,
        );
      if (given === 'new' && maker !== row && !joined)
        return `${id}: new, but merged into ${maker ? idOf(maker) : key}`;
      if (given !== 'new' && (!maker || `row:${idOf(maker)}` !== given))
        return `${id}: not on ${given}`;
    }
    // The person confirms the plan, so it has to say which answers it used.
    if (preview.decisions?.products?.[id] !== given)
      return `${id}: the review does not name the answer ${given}`;
  }
}

it('uses every answer about a product or asks again, for every small workbook', () => {
  const { run, done } = check();
  const all = (
    from: readonly Shape[],
    catalog: string,
    wanted: (rows: readonly Row[]) => boolean,
  ) => {
    const products = catalogs[catalog];
    for (const stock of sheets('stock', from))
      for (const sales of sheets('sales', from)) {
        const rows = [...stock, ...sales];
        if (!wanted(rows)) continue;
        const ids = rows.map(idOf);
        const choices = ids.map(
          (id, index) =>
            [
              id,
              [
                'new',
                'skip',
                ...products.map(({ skuId }) => `sku:${skuId}`),
                // The product of a row that was read before this one.
                ...ids.slice(0, index).map((other) => `row:${other}`),
              ],
            ] as const,
        );
        for (const answers of answered(choices))
          run(brokenProduct(rows, products, answers), () => ({
            rows,
            catalog,
            answers,
          }));
      }
  };
  // Every shape with every product and four rows takes minutes.
  for (const catalog of Object.keys(catalogs))
    all([...shapes, dozen], catalog, (rows) => rows.length < 4);
  all(
    [...shapes, dozen, ...twoCodes],
    'empty',
    (rows) => rows.length < 4 && rows.some(({ key }) => key),
  );
  all(shapes.slice(0, 4), 'empty', (rows) => rows.length === 4);
  done(425_602);
}, 60_000);

// Places ---------------------------------------------------------------------
it('uses every answer about a place or asks again', () => {
  const { run, done } = check();
  const names = ['Shop', 'shop', 'Main store', 'main store'];
  const locations = [
    { id: 'l1', name: 'Shop', active: true },
    { id: 'l2', name: 'Back room', active: true },
  ];
  const products = [product('s1', 'Eggs', 'K1'), product('s2', 'Tea', 'K2')];
  const balances = [
    { skuId: 's1', locationId: 'l1', available: 12, allocated: 0 },
  ];
  // With stock, without stock, and new.
  const items = [shape('Eggs', 'K1'), shape('Tea', 'K2'), shape('Milk', 'K3')];
  for (const first of items)
    for (const second of items)
      for (const at of names)
        for (const to of names) {
          if (first === second) continue;
          const rows: Row[] = [
            { ...first, role: 'stock', location: at },
            { ...second, role: 'stock', location: to },
          ];
          const choices = [...new Set([at, to])].map(
            (name) =>
              [
                name,
                ['new', 'location:l1', 'location:l2', 'location:gone'],
              ] as const,
          );
          for (const answers of answered(choices))
            for (const answer of [undefined, 'skip', 'new']) {
              const { preview, questions, pending } = match(
                rows,
                { products, locations, balances },
                {
                  locations: answers,
                  ...(answer && {
                    products: { [idOf(rows[0])]: answer },
                  }),
                },
              );
              const shown = new Map(
                questions.locations.map((question) => [
                  normalized(question.name),
                  question,
                ]),
              );
              const open = [...shown.values()].some(({ answer }) => !answer);
              let reason =
                pending === open || questions.problems.length
                  ? undefined
                  : 'waits without showing a question';
              for (const { row, location } of preview.opening) {
                const name = rows[row - 2].location ?? '';
                // Answers are for the place, however the rows left write it.
                const given = Object.entries(answers).flatMap(([key, value]) =>
                  normalized(key) === normalized(name) ? [value] : [],
                );
                if (!given.length) continue;
                const place = locations.find((entry) => entry.name === location);
                const question = shown.get(normalized(name));
                if (question && !question.answer) {
                  // Two answers for one place, a place that is gone, and a
                  // second place with the name of one in the app.
                  const [only] = given;
                  if (
                    new Set(given).size === 1 &&
                    only !== 'location:gone' &&
                    !(only === 'new' && normalized(name) === 'shop')
                  )
                    reason ??= `${name}: asked again, but ${only} can be used`;
                  const offered = question.options.map(({ value }) => value);
                  for (const value of given)
                    if (/l\d$/.test(value) && !offered.includes(value))
                      reason ??= `${name}: asked again without ${value}`;
                  continue;
                }
                for (const value of given) {
                  const used =
                    value === 'new'
                      ? !place && normalized(location) === normalized(name)
                      : `location:${place?.id}` === value;
                  if (!used)
                    reason ??= `${name}: ${value} is dropped, and used ${location}`;
                  const recorded = Object.entries(
                    preview.decisions?.locations ?? {},
                  ).some(
                    ([key, saved]) =>
                      normalized(key) === normalized(name) && saved === value,
                  );
                  if (!recorded)
                    reason ??= `${name}: the review does not name ${value}`;
                }
              }
              run(reason, () => ({ rows, answers, answer }));
            }
        }
  done(5760);
});
