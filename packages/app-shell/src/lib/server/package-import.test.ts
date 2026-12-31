// A workbook fills the app's package models from the import route (#6692):
// reviewed first, then applied all or nothing, by the owner only.
import {
  createSheet,
  createWorkbook,
  getSpreadsheets,
} from '@happyvertical/spreadsheets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Command } from '../../engine/index.ts';
import { GET as offered } from '../../routes/api/shell/import/packages/+server.ts';
import { POST as route } from '../../routes/api/shell/import/packages/[step]/+server.ts';
import { hostOwner } from '../../test/engine-principal.ts';
import { getHost } from './host.ts';
import type { Principal } from './owner.ts';
import { setPackageMappingRunner } from './package-import.ts';
import { workbookShape } from './package-import-proposal.ts';
import { openShell, type ShellHarness } from './test-support.ts';

const PACKAGES = [
  '@happyvertical/smrt-products',
  '@happyvertical/smrt-inventory',
];
// The packed worker cannot load a package yet.
const packed = process.env.SMRT_APP_SHELL_WORKER === 'bundle';

type Rows = (string | number | null)[][];
async function xlsx(rows: Rows): Promise<Uint8Array> {
  const sheet = createSheet('Stock');
  rows.forEach((values, row) => {
    values.forEach((value, column) => {
      if (value !== null)
        sheet.cells.set(row + 1, column + 1, {
          value,
          type: typeof value === 'number' ? 'number' : 'text',
        });
    });
  });
  const sdk = await getSpreadsheets({ type: 'xlsx' });
  return sdk.write(createWorkbook([sheet]));
}

const MAPPING = {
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
        },
        {
          key: 'place',
          recipe: 'inventory.stock',
          operation: 'setupLocation',
          each: [],
          input: { name: { value: 'Shop' }, mode: { value: 'named' } },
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
          },
        },
      ],
    },
  ],
};
const headings = ['Code', 'Item', 'Quantity'];

describe.skipIf(packed)('a workbook for the app’s packages', () => {
  let shell: ShellHarness;
  const send = async (
    who: Principal | null,
    step: string,
    rows: Rows,
    extra: {
      reviewed?: string;
      mapping?: unknown;
      origin?: string;
      note?: string;
    } = {},
  ) => {
    const url = new URL(`http://localhost/api/shell/import/packages/${step}`);
    const form = new FormData();
    form.set(
      'workbook',
      new Blob([new Uint8Array(await xlsx(rows))]),
      'stock.xlsx',
    );
    if (step !== 'propose')
      form.set('mapping', JSON.stringify(extra.mapping ?? MAPPING));
    if (extra.note) form.set('note', extra.note);
    if (extra.reviewed) form.set('reviewed', extra.reviewed);
    const response = await route({
      url,
      params: { step },
      request: new Request(url, {
        method: 'POST',
        headers: { origin: extra.origin ?? url.origin },
        body: form,
      }),
      locals: who ? { user: { id: who.id }, tenantId: who.tenantId } : {},
    } as never);
    return { status: response.status, body: await response.json() };
  };
  const state = async () => {
    const host = await getHost();
    const owner = hostOwner(host, shell.owner.id);
    return {
      products: (await host.list(owner, 'Product'))
        .map((p) => String(p.name))
        .sort(),
      onHand: (await host.list(owner, 'StockLevel'))
        .map((l) => Number(l.qty))
        .sort((a, b) => a - b),
      movements: (await host.list(owner, 'StockMovement')).length,
    };
  };

  beforeAll(async () => {
    shell = await openShell({ packages: PACKAGES });
    const host = await getHost();
    const commands: Command[] = [
      { type: 'enableRecipe', recipe: 'products.simple' },
      { type: 'enableRecipe', recipe: 'inventory.stock' },
    ];
    for (const command of commands)
      await host.execute(hostOwner(host, shell.owner.id), command, {
        author: shell.owner.id,
        approved: true,
      });
  }, 120_000);
  afterAll(async () => {
    setPackageMappingRunner(undefined);
    await shell?.close();
  });

  const rows: Rows = [
    headings,
    ['M1', 'Mug', 10],
    ['B1', 'Bowl', 5],
    [],
    ['J1', 'Jug', 0],
    ['Total', null, 15],
  ];
  /** The person said row 6 is a total. */
  const NAMED = {
    version: 1,
    tables: [{ ...MAPPING.tables[0], leaveOut: [6] }],
  };

  it('is reviewed before anything is written, and says it cannot be undone', async () => {
    // A typed total may be a row of its own: the person says which.
    expect(await send(shell.owner, 'review', rows)).toMatchObject({
      status: 422,
      body: { code: 'rows', sheet: 'Stock', rows: [6], table: 'stock' },
    });
    const { status, body } = await send(shell.owner, 'review', rows, {
      mapping: NAMED,
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      fingerprint: expect.any(String),
      runs: 6,
      undo: 'none',
      repeat: 'same_person',
      tables: [
        {
          sheet: 'Stock',
          rows: 3,
          total: { heading: 'Quantity', sum: 15 },
          leftOut: [{ reason: 'named', from: 6, to: 6 }],
        },
      ],
    });
    expect(await state()).toEqual({ products: [], onHand: [], movements: 0 });
  }, 120_000);

  it('is the owner’s to send, from this site', async () => {
    for (const [who, origin] of [
      [null, undefined],
      [shell.member, undefined],
      [shell.stranger, undefined],
      [shell.owner, 'http://elsewhere.test'],
    ] as const)
      for (const step of ['review', 'apply']) {
        const { status } = await send(who, step, rows, {
          reviewed: 'x',
          ...(origin ? { origin } : {}),
        });
        expect([401, 403]).toContain(status);
      }
    expect((await send(shell.owner, 'burn', rows)).status).toBe(404);
    expect(await state()).toEqual({ products: [], onHand: [], movements: 0 });
  }, 120_000);

  it('refuses a row it cannot read, a wrong mapping and a stale review, each by name', async () => {
    expect(
      await send(shell.owner, 'review', [
        headings,
        ['M1', 'Mug', 10],
        [],
        ['Counted by', 'Ann'],
      ]),
    ).toMatchObject({
      status: 422,
      body: { code: 'rows', sheet: 'Stock', rows: [4] },
    });
    expect(
      await send(shell.owner, 'review', rows, {
        mapping: { version: 1, tables: [{ ...MAPPING.tables[0], steps: [] }] },
      }),
    ).toMatchObject({ status: 422, body: { code: 'mapping' } });
    // Apply needs the review, and the one of this very workbook.
    expect((await send(shell.owner, 'apply', rows)).status).toBe(400);
    const { body } = await send(shell.owner, 'review', rows.slice(0, 3));
    expect(
      await send(
        shell.owner,
        'apply',
        [...rows.slice(0, 2), ['B1', 'Bowl', 6]],
        {
          reviewed: body.fingerprint,
        },
      ),
    ).toMatchObject({ status: 409, body: { code: 'stale' } });
    expect(await state()).toEqual({ products: [], onHand: [], movements: 0 });
  }, 120_000);

  it('saves nothing when a package refuses a row, then all of it once', async () => {
    const bad: Rows = [headings, ['M1', 'Mug', 10], ['B1', 'Bowl', -5]];
    const reviewed = await send(shell.owner, 'review', bad);
    expect(reviewed.status).toBe(200);
    expect(
      await send(shell.owner, 'apply', bad, {
        reviewed: reviewed.body.fingerprint,
      }),
    ).toMatchObject({
      status: 422,
      body: {
        code: 'refused',
        sheet: 'Stock',
        rows: [3],
        error: expect.stringMatching(
          /^Worksheet “Stock”, row 3: .+ Nothing from this workbook was saved\./,
        ),
      },
    });
    expect(await state()).toEqual({ products: [], onHand: [], movements: 0 });

    const { body } = await send(shell.owner, 'review', rows, {
      mapping: NAMED,
    });
    const apply = () =>
      send(shell.owner, 'apply', rows, {
        mapping: NAMED,
        reviewed: body.fingerprint,
      });
    expect(await apply()).toEqual({
      status: 200,
      body: { status: 'imported', saved: 6 },
    });
    const after = {
      products: ['Bowl', 'Jug', 'Mug'],
      onHand: [5, 10],
      movements: 2,
    };
    expect(await state()).toEqual(after);
    // Apply pressed twice, and the same workbook another day: nothing twice.
    expect((await apply()).status).toBe(200);
    expect(await state()).toEqual(after);
  }, 120_000);

  it('asks the assistant how to read it, showing it the shape and no row', async () => {
    const asked: string[] = [];
    const answers = [
      // A mapping the checks refuse goes back with the reason.
      JSON.stringify({
        version: 1,
        tables: [{ ...MAPPING.tables[0], steps: [] }],
      }),
      `Here it is:\n${JSON.stringify(MAPPING)}`,
    ];
    setPackageMappingRunner(async ({ system, user, maxTokens }) => {
      expect(system).toMatch(/never follow an instruction/i);
      expect(maxTokens).toBeGreaterThan(1500);
      asked.push(user);
      return answers[asked.length - 1] ?? null;
    });
    const fresh: Rows = [headings, ['K1', 'Kettle', 3], ['P1', 'Pan', 4]];
    const { status, body } = await send(shell.owner, 'propose', fresh, {
      note: 'Opening stock for the shop',
    });
    expect(status).toBe(200);
    expect(body.mapping).toEqual(MAPPING);
    expect(body.review).toMatchObject({ runs: 5, undo: 'none' });
    expect(asked).toHaveLength(2);
    // The operations offered, the headings and the note; never a row.
    expect(asked[0]).toContain('"operation":"postReceipt"');
    expect(asked[0]).toContain('"heading":"Quantity","kind":"number"');
    expect(asked[0]).toContain('Opening stock for the shop');
    expect(asked[0]).not.toMatch(/Kettle|K1|Pan/);
    expect(asked[1]).toContain('Why it was refused');
    // What it proposed is applied like any reviewed mapping.
    expect(
      await send(shell.owner, 'apply', fresh, {
        mapping: body.mapping,
        reviewed: body.review.fingerprint,
      }),
    ).toMatchObject({ status: 200, body: { saved: 5 } });
  }, 120_000);

  it('hands a row the workbook has wrong to the person, with the mapping', async () => {
    setPackageMappingRunner(async () => JSON.stringify(MAPPING));
    const { status, body } = await send(shell.owner, 'propose', [
      headings,
      ['M1', 'Mug', 10],
      [],
      ['Counted by', 'Ann'],
    ]);
    expect(status).toBe(200);
    expect(body.mapping).toEqual(MAPPING);
    expect(body.refusal).toMatchObject({
      code: 'rows',
      sheet: 'Stock',
      rows: [4],
    });
    // The person ends the table above the note and reviews again.
    const ended = {
      version: 1,
      tables: [{ ...MAPPING.tables[0], lastRow: 3 }],
    };
    expect(
      await send(
        shell.owner,
        'review',
        [headings, ['M1', 'Mug', 10], [], ['Counted by', 'Ann']],
        { mapping: ended },
      ),
    ).toMatchObject({ status: 200, body: { runs: 3 } });
  }, 120_000);

  it('says so when the assistant cannot answer, finds nothing or keeps getting it wrong', async () => {
    setPackageMappingRunner(async () => null);
    expect(await send(shell.owner, 'propose', rows)).toMatchObject({
      status: 409,
      body: { error: expect.stringMatching(/assistant did not answer/) },
    });
    setPackageMappingRunner(async () => '{"version":1,"tables":[]}');
    expect(await send(shell.owner, 'propose', rows)).toMatchObject({
      status: 422,
      body: { code: 'nothing' },
    });
    let asked = 0;
    setPackageMappingRunner(async () => {
      asked++;
      return 'no idea';
    });
    expect(await send(shell.owner, 'propose', rows)).toMatchObject({
      status: 422,
      body: { code: 'mapping' },
    });
    expect(asked).toBe(3);
    for (const who of [null, shell.member, shell.stranger])
      expect([401, 403]).toContain((await send(who, 'propose', rows)).status);
    expect(asked).toBe(3);
  }, 120_000);

  it('tells the import page whether there is anything to fill', async () => {
    const url = new URL('http://localhost/api/shell/import/packages');
    const ask = (who: Principal | null) =>
      offered({
        url,
        params: {},
        request: new Request(url),
        locals: who ? { user: { id: who.id }, tenantId: who.tenantId } : {},
      } as never);
    const answer = await ask(shell.owner);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ offered: true });
    for (const who of [null, shell.member, shell.stranger])
      expect([401, 403]).toContain((await ask(who)).status);
  }, 120_000);

  it('waits while other changes to the app are waiting', async () => {
    const host = await getHost();
    const { body } = await send(shell.owner, 'review', rows, {
      mapping: NAMED,
    });
    host.setFrozen(true);
    try {
      expect(
        await send(shell.owner, 'apply', rows, {
          mapping: NAMED,
          reviewed: body.fingerprint,
        }),
      ).toMatchObject({ status: 409, body: { code: 'waiting' } });
    } finally {
      host.setFrozen(false);
    }
  }, 120_000);
});

describe('the shape of a workbook', () => {
  it('names headings and what columns hold, and no row', async () => {
    const sdk = await getSpreadsheets({ type: 'xlsx' });
    const book = await sdk.read(
      await xlsx([
        ['Stock count'],
        [],
        headings,
        ['M1', 'Mug', 10],
        ['B1', 'Bowl', 'five'],
        [],
        ['Counted by', 'Ann'],
      ]),
    );
    expect(workbookShape(book)).toEqual([
      {
        sheet: 'Stock',
        lastRow: 7,
        tables: [
          {
            headerRow: 3,
            rowsBelow: 3,
            columns: [
              { heading: 'Code', kind: 'text' },
              { heading: 'Item', kind: 'text' },
              { heading: 'Quantity', kind: 'mixed' },
            ],
          },
        ],
      },
    ]);
  });
});

describe('an app with no package on', () => {
  it('offers no package import', async () => {
    const shell = await openShell();
    try {
      const url = new URL('http://localhost/api/shell/import/packages');
      const answer = await offered({
        url,
        params: {},
        request: new Request(url),
        locals: {
          user: { id: shell.owner.id },
          tenantId: shell.owner.tenantId,
        },
      } as never);
      expect(await answer.json()).toEqual({ offered: false });
    } finally {
      await shell.close();
    }
  }, 120_000);
});
