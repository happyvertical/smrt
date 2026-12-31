// A workbook fills an app's package models through the packages' own
// operations (#6692). Runs on SQLite (the default config) and on brokered
// PGlite (`pnpm test:pglite`).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSheet,
  createWorkbook,
  getSpreadsheets,
} from '@happyvertical/spreadsheets';
import { afterAll, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { PermissionDeniedError } from './errors.ts';
import {
  AppHost,
  type Command,
  enginePrincipal,
  MemoryVersionStore,
} from './index.ts';
import {
  importWorkbookPackages,
  reviewWorkbookPackageImport,
  WorkbookPackageRefusal,
} from './workbook-package-apply.ts';
import type { WorkbookPackageMapping } from './workbook-package-plan.ts';

const PACKAGES = [
  '@happyvertical/smrt-products',
  '@happyvertical/smrt-inventory',
];
const TENANT = '00000000-0000-4000-8000-0000000000d7';
const OWNER_ID = '00000000-0000-4000-8000-00000000b001';
// The packed worker cannot load a package yet (`package-recipes.test.ts`).
const packed = process.env.SMRT_APP_SHELL_WORKER === 'bundle';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

type Rows = (string | number | null)[][];
/** A workbook as a person saves it: written to .xlsx and read back. */
async function saved(...sheets: [string, Rows][]) {
  const xlsx = await getSpreadsheets({ type: 'xlsx' });
  return xlsx.read(
    await xlsx.write(
      createWorkbook(
        sheets.map(([name, rows]) => {
          const sheet = createSheet(name);
          rows.forEach((values, row) => {
            values.forEach((value, column) => {
              if (value !== null)
                sheet.cells.set(row + 1, column + 1, {
                  value,
                  type: typeof value === 'number' ? 'number' : 'text',
                });
            });
          });
          return sheet;
        }),
      ),
    ),
  );
}

/** A stock sheet onto what the catalogue and the stock recipes declare. */
const STOCK: WorkbookPackageMapping = {
  version: 1,
  tables: [
    {
      key: 'stock',
      sheet: 'Stock',
      headerRow: 1,
      columns: { code: 'Code', item: 'Item', qty: 'Quantity' },
      names: ['code', 'item'],
      count: 'qty',
      unique: ['code'],
      steps: [
        {
          key: 'product',
          recipe: 'products.simple',
          operation: 'setupStockProduct',
          each: ['code'],
          input: { name: { column: 'item' }, skuCode: { column: 'code' } },
          figures: ['name'],
        },
        {
          key: 'place',
          recipe: 'inventory.stock',
          operation: 'setupLocation',
          each: [],
          input: { name: { value: 'Shop' }, mode: { value: 'named' } },
          identity: ['name', 'mode'],
        },
        {
          key: 'opening',
          recipe: 'inventory.stock',
          operation: 'postReceipt',
          unless: { column: 'qty', equals: 0 },
          input: {
            skuId: { step: 'product', result: 'skuId' },
            locationId: { step: 'place', result: 'id' },
            qty: { column: 'qty' },
            reasonCode: { value: 'opening-balance' },
            note: { value: 'Workbook opening balance' },
          },
          identity: ['reasonCode'],
          figures: ['qty', 'note'],
        },
      ],
    },
  ],
};

const headings = ['Code', 'Item', 'Unit', 'Price', 'Quantity'];

type Book = Awaited<ReturnType<typeof saved>>;

async function open(name: string) {
  const dir = mkdtempSync(join(tmpdir(), name));
  dirs.push(dir);
  const host = await AppHost.open(dir, {
    store: new MemoryVersionStore(),
    tenantId: TENANT,
    packages: PACKAGES,
  });
  const owner = () => hostOwner(host, OWNER_ID);
  const run = (command: Command) =>
    host.execute(owner(), command, { author: 'owner', approved: true });
  await run({ type: 'enableRecipe', recipe: 'products.simple' });
  await run({ type: 'enableRecipe', recipe: 'inventory.stock' });
  /** Which stock unit each product name got, from the packages' answers. */
  const units = new Map<string, string>();
  const review = (book: Book, mapping = STOCK) =>
    reviewWorkbookPackageImport(host, owner(), book, mapping);
  /** Review, then import what was reviewed. */
  const bring = async (book: Book, mapping = STOCK) => {
    const plan = await review(book, mapping);
    const receipt = await importWorkbookPackages(
      host,
      owner(),
      book,
      mapping,
      plan.fingerprint,
    );
    for (const made of plan.runs)
      if (made.step === 'product')
        units.set(
          String(made.input.name),
          String(receipt.answers[made.id].skuId),
        );
    return { plan, receipt };
  };
  /** What the app's own lists say: product names, and stock on hand by name. */
  const state = async () => {
    const levels = await host.list(owner(), 'StockLevel');
    return {
      products: (await host.list(owner(), 'Product'))
        .map((p) => String(p.name))
        .sort(),
      onHand: Object.fromEntries(
        [...units].flatMap(([name, skuId]) => {
          const level = levels.find((l) => l.skuId === skuId);
          return level ? [[name, Number(level.qty)]] : [];
        }),
      ),
      movements: (await host.list(owner(), 'StockMovement')).length,
      places: (await host.list(owner(), 'InventoryLocation')).map((l) =>
        String(l.name),
      ),
    };
  };
  return { host, owner, review, bring, state };
}

describe.skipIf(packed)('a stock workbook in an app with packages on', () => {
  it('is reviewed first, then fills products and opening stock through the packages', async () => {
    const { host, review, bring, state } = await open('engine-workbook-fill-');
    try {
      const book = await saved([
        'Stock',
        [
          headings,
          ['M1', 'Mug', 'each', 4, 10],
          ['B1', 'Bowl', 'each', 6, 5],
          [],
          // Below a blank row, and one with nothing on the shelf.
          ['J1', 'Jug', 'each', 9, 0],
          ['Total', null, null, null, 15],
        ],
      ]);
      // A typed total could be a row called Total: refused by its number
      // until the person says which it is.
      await expect(review(book)).rejects.toMatchObject({
        code: 'rows',
        sheet: 'Stock',
        rows: [6],
      });
      const mapping = {
        ...STOCK,
        tables: [{ ...STOCK.tables[0], leaveOut: [6] }],
      };
      const plan = await review(book, mapping);
      expect(plan.review.repeat).toBe('same_person');
      expect(plan.review.tables).toMatchObject([
        {
          sheet: 'Stock',
          rows: 3,
          total: { heading: 'Quantity', sum: 15 },
          leftOut: [{ reason: 'named', from: 6, to: 6, count: 1 }],
          steps: [
            {
              key: 'product',
              description: 'Add one product and its stock-keeping unit.',
              runs: 3,
            },
            { key: 'place', runs: 1 },
            { key: 'opening', runs: 2, skipped: 1 },
          ],
        },
      ]);
      // Looking wrote nothing.
      expect(await state()).toEqual({
        products: [],
        onHand: {},
        movements: 0,
        places: [],
      });

      const { receipt } = await bring(book, mapping);
      expect(receipt.ran).toBe(6);
      expect(await state()).toEqual({
        products: ['Bowl', 'Jug', 'Mug'],
        onHand: { Mug: 10, Bowl: 5 },
        movements: 2,
        places: ['Shop'],
      });
    } finally {
      await host.close();
    }
  }, 120_000);

  it('adds nothing twice: the same workbook again, and a later one that repeats it', async () => {
    const { host, bring, state } = await open('engine-workbook-again-');
    try {
      const rows: Rows = [
        headings,
        ['M1', 'Mug', 'each', 4, 10],
        ['B1', 'Bowl', 'each', 6, 5],
      ];
      await bring(await saved(['Stock', rows]));
      const first = await state();
      // The same file, read again from its bytes.
      await bring(await saved(['Stock', rows]));
      expect(await state()).toEqual(first);
      // Next month's file: the same two in another order, with other columns
      // and spaces around them, and one new product.
      await bring(
        await saved([
          'Stock',
          [
            ['Item', 'Quantity', 'Shelf', 'Code'],
            ['Bowl', 5, 'b', 'B1'],
            ['Plate', 8, 'c', 'P1'],
            ['Mug ', 10, 'a', ' M1'],
          ],
        ]),
      );
      const second = {
        products: ['Bowl', 'Mug', 'Plate'],
        onHand: { Mug: 10, Bowl: 5, Plate: 8 },
        movements: 3,
        places: ['Shop'],
      };
      expect(await state()).toEqual(second);
      // A file that spells a known code another way asks for the same
      // product. The package will not take another spelling for it, so it is
      // refused by its row: never a second Bowl. (Linking it needs a way to
      // read the catalogue's stock units, which a simple catalogue does not
      // offer yet.)
      await expect(
        bring(await saved(['Stock', [headings, ['b1', 'Bowl', 'each', 6, 5]]])),
      ).rejects.toMatchObject({
        name: 'WorkbookPackageRefusal',
        run: { rows: [2], operation: 'setupStockProduct' },
      });
      expect(await state()).toEqual(second);
    } finally {
      await host.close();
    }
  }, 120_000);

  it("saves nothing when its package refuses a row, and gives the package's reason and the row", async () => {
    const { host, bring, state } = await open('engine-workbook-refused-');
    try {
      const rows = (bowls: number): Rows => [
        headings,
        ['M1', 'Mug', 'each', 4, 10],
        ['B1', 'Bowl', 'each', 6, bowls],
        ['P1', 'Plate', 'each', 3, 8],
      ];
      const refusal = await bring(await saved(['Stock', rows(-5)])).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(refusal).toBeInstanceOf(WorkbookPackageRefusal);
      expect(refusal).toMatchObject({
        run: { sheet: 'Stock', rows: [3], operation: 'postReceipt' },
        reason: expect.stringMatching(/\S/),
        message: expect.stringMatching(
          /^Worksheet “Stock”, row 3: .+ Nothing from this workbook was saved\./,
        ),
      });
      // Not half an import: the good rows before the refused one are not in
      // either, nor the place the sheet's stock was going to.
      expect(await state()).toEqual({
        products: [],
        onHand: {},
        movements: 0,
        places: [],
      });
      // With the row put right the whole workbook is in, each thing once.
      await bring(await saved(['Stock', rows(5)]));
      expect(await state()).toEqual({
        products: ['Bowl', 'Mug', 'Plate'],
        onHand: { Mug: 10, Bowl: 5, Plate: 8 },
        movements: 3,
        places: ['Shop'],
      });
    } finally {
      await host.close();
    }
  }, 120_000);

  it('does not count stock twice when a later workbook counts a product again', async () => {
    const { host, bring, state } = await open('engine-workbook-recount-');
    try {
      await bring(
        await saved(['Stock', [headings, ['M1', 'Mug', 'each', 4, 10]]]),
      );
      await expect(
        bring(await saved(['Stock', [headings, ['M1', 'Mug', 'each', 4, 7]]])),
      ).rejects.toMatchObject({
        name: 'WorkbookPackageRefusal',
        run: { rows: [2], operation: 'postReceipt' },
      });
      expect((await state()).onHand).toEqual({ Mug: 10 });
    } finally {
      await host.close();
    }
  }, 120_000);

  it('runs nothing when the workbook is not the one that was reviewed', async () => {
    const { host, owner, review, state } = await open('engine-workbook-stale-');
    try {
      const reviewed = await review(
        await saved(['Stock', [headings, ['M1', 'Mug', 'each', 4, 10]]]),
      );
      await expect(
        importWorkbookPackages(
          host,
          owner(),
          await saved(['Stock', [headings, ['M1', 'Mug', 'each', 4, 11]]]),
          STOCK,
          reviewed.fingerprint,
        ),
      ).rejects.toMatchObject({ code: 'refused' });
      expect((await state()).products).toEqual([]);
    } finally {
      await host.close();
    }
  }, 120_000);

  it('waits while changes to the app are waiting, and asks only what the caller may run', async () => {
    const { host, owner, review, state } = await open('engine-workbook-gates-');
    try {
      const book = await saved([
        'Stock',
        [headings, ['M1', 'Mug', 'each', 4, 10]],
      ]);
      const reviewed = await review(book);
      host.setFrozen(true);
      try {
        await expect(
          importWorkbookPackages(
            host,
            owner(),
            book,
            STOCK,
            reviewed.fingerprint,
          ),
        ).rejects.toMatchObject({ code: 'changes_waiting' });
      } finally {
        host.setFrozen(false);
      }
      expect((await state()).products).toEqual([]);

      // A person who may receive stock but not add products cannot have a
      // sheet add products for them, and a guest is offered nothing.
      const staff = enginePrincipal({
        kind: 'user',
        tenantId: TENANT,
        userId: '00000000-0000-4000-8000-00000000b002',
        permissions: ['inventory.stock.receive'],
      });
      await expect(
        reviewWorkbookPackageImport(host, staff, book, STOCK),
      ).rejects.toThrow('Table 1, step 1 is not offered by this app.');
      await expect(
        reviewWorkbookPackageImport(
          host,
          enginePrincipal({ kind: 'guest', tenantId: TENANT, permissions: [] }),
          book,
          STOCK,
        ),
      ).rejects.toBeInstanceOf(PermissionDeniedError);
      expect((await state()).products).toEqual([]);
    } finally {
      await host.close();
    }
  }, 120_000);
});
