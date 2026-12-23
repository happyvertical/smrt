// An import that takes longer than a webview will wait: it runs apart from the
// request, its progress is answered without the database, and it stays one
// all-or-nothing apply.
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSheet,
  createWorkbook,
  getSpreadsheets,
} from '@happyvertical/spreadsheets';
import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  type App,
  application,
  compileFixture,
  type Fixture,
  origin,
  selectTemplate,
  templateId,
} from './support/nativeCookbookApp.js';

let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

let root: string;
let data: Fixture;
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-workbook-run-')));
  data = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const cookie = 'sid=owner-window';

function get(path: string, headers: Record<string, string>) {
  const url = new URL(path, origin);
  return { url, request: new Request(url, { headers }) } as RequestEvent;
}

async function reviewed(app: App, rows: number) {
  const stock = createSheet('Stock');
  const put = (row: number, cells: (string | number)[]) =>
    cells.forEach((value, col) => {
      stock.cells.set(row, col + 1, {
        value,
        type: typeof value === 'number' ? 'number' : 'text',
      });
    });
  put(1, ['ID', 'Name', 'On hand', 'Location']);
  for (let row = 0; row < rows; row++)
    put(row + 2, [`P${row}`, `Product ${row}`, 5, 'Shop']);
  const sales = createSheet('Sales');
  const sold = (row: number, cells: (string | number)[]) =>
    cells.forEach((value, col) => {
      sales.cells.set(row, col + 1, {
        value,
        type: typeof value === 'number' ? 'number' : 'text',
      });
    });
  sold(1, ['Date', 'Document', 'Row', 'ID', 'Name', 'Quantity', 'Price']);
  for (let row = 0; row < 150; row++)
    sold(row + 2, ['2026-12-01', 'R1', `R1-${row}`, 'P0', 'Product 0', 1, 2]);
  const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(
    createWorkbook([stock, sales]),
  );
  const ok = async (key: 'inspect' | 'preview' | 'save', args: object) => {
    const response = await app.workbook(key, args as never);
    expect(response.ok, await response.clone().text()).toBe(true);
    return (await response.json()) as {
      uploadId: string;
      digest: string;
      proposalId: string;
    };
  };
  const { uploadId } = await ok('inspect', { bytes, filename: 'run.xlsx' });
  const input = {
    uploadId,
    openingOn: '2026-12-01',
    mapping: {
      stock: {
        sheet: 'Stock',
        headerRow: 1,
        productKey: 1,
        product: 2,
        quantity: 3,
        unit: { value: 'each' },
        location: { column: 4 },
      },
      sales: {
        sheet: 'Sales',
        headerRow: 1,
        date: 1,
        transaction: { column: 2 },
        rowKey: 3,
        productKey: 4,
        product: 5,
        quantity: 6,
        unitPrice: 7,
        unit: { value: 'each' },
        currency: { value: 'CAD' },
      },
    },
  };
  const review = await ok('preview', input);
  return ok('save', { ...input, digest: review.digest });
}

it('runs apart from the request and answers progress and reloads from memory', async () => {
  const app = await application(join(root, 'owner'), data);
  try {
    await selectTemplate(app, 'fresh');
    await selectTemplate(app, templateId);
    const { proposalId, digest } = await reviewed(app, 120);
    const imports = () => {
      const service = app.host().workbookImport;
      expect(service).toBeDefined();
      return service as NonNullable<typeof service>;
    };
    // The owner's request, as the page sends it: with its cookie header. The
    // response is awaited, so it has really left before anything is checked.
    const owned = async (
      use: (event: RequestEvent) => Promise<unknown>,
    ): Promise<unknown> => {
      let outcome: unknown;
      const response = await app.request(
        '/fixture/workbook',
        {},
        true,
        async (event) => {
          const request = new Request(event.request.url, {
            method: 'POST',
            headers: { origin, cookie },
          });
          outcome = await use({ ...event, request } as RequestEvent).catch(
            (error: unknown) => error,
          );
          return new Response('ok');
        },
      );
      expect(response.status).toBe(200);
      return outcome;
    };
    const begin = (event: RequestEvent, given = digest) =>
      imports().startApply({
        event,
        proposalId,
        digest: given,
        waiting: 'Importing: {percent}% <done>',
        answerMs: 0,
      });

    // A refusal is still the request's own answer.
    expect(await owned((event) => begin(event, 'changed'))).toMatchObject({
      status: 409,
    });

    // Started, then pressed again: both answer while the one run goes on.
    const answers = await owned(async (event) => [
      await begin(event),
      await begin(event),
    ]);
    expect(answers).toMatchObject([
      { proposalId, state: 'running' },
      { proposalId, state: 'running' },
    ]);
    const progress = () =>
      imports().whileImporting(
        get(`/workbook/progress?proposal=${proposalId}`, { cookie }),
      );
    const polled = performance.now();
    const answer = progress();
    expect(performance.now() - polled).toBeLessThan(200);
    expect(await answer?.json()).toMatchObject({ state: 'running' });

    const reload = imports().whileImporting(
      get('/workbook', { cookie, accept: 'text/html' }),
    );
    const page = await reload?.text();
    expect(page).toContain('http-equiv="refresh"');
    expect(page).toMatch(/Importing: \d+% &#60;done&#62;/);
    // Nobody else is shown anything about it.
    expect(
      imports().whileImporting(
        get(`/workbook/progress?proposal=${proposalId}`, {
          cookie: 'sid=other',
        }),
      ),
    ).toBeNull();
    expect(
      imports().whileImporting(get('/workbook', { accept: 'text/html' })),
    ).toBeNull();

    let last = { state: 'running', done: 0, total: 0 };
    await vi.waitFor(
      async () => {
        const seen = await progress()?.json();
        expect(seen.done).toBeGreaterThanOrEqual(last.done);
        last = seen;
        expect(seen.state).toBe('done');
      },
      { timeout: 60_000, interval: 100 },
    );
    expect(last.done).toBe(last.total);
    expect(
      imports().whileImporting(
        get('/workbook', { cookie, accept: 'text/html' }),
      ),
    ).toBeNull();

    const loaded = (await (
      await app.workbook('load', { proposalId })
    ).json()) as { receipt: { openings: unknown[]; sales: unknown[] } };
    expect(loaded.receipt.openings).toHaveLength(120);
    expect(loaded.receipt.sales).toHaveLength(1);
    // Replaying returns the same receipt and imports nothing again.
    expect(await owned((event) => begin(event))).toHaveProperty('state');
    const again = (await (
      await app.workbook('apply', { proposalId, digest })
    ).json()) as { receipt: unknown };
    expect(again.receipt).toEqual(loaded.receipt);
  } finally {
    await app.close();
  }
});
