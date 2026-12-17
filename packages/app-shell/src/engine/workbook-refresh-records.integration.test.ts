import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import type { Command } from './commands.ts';
import type { FieldDef, SalePostingDef } from './definition.ts';
import { AppHost, getBusinessSettings, MemoryVersionStore } from './index.ts';
import { onPglite } from './pglite-env.ts';
import {
  salesTargetSignature,
  type WorkbookSalesAppend,
  workbookLinksDigest,
} from './workbook-refresh-records.ts';

const sourceDigest = 'aa'.repeat(32);
const sourceId = '284131c1-a9be-458d-b900-b7fd34e067a4';
const lineage = (digest: string, sheet: string, row: number) => ({
  workbookRow: row,
  workbookLookup: JSON.stringify([digest, sheet, row]),
  workbookSourceDigest: digest,
  workbookSourceSheet: sheet,
});
const money = { type: 'money', money: { currency: 'USD', scale: 2 } } as const;
const lineageFields: Record<string, FieldDef> = {
  workbookRow: { type: 'integer' },
  workbookLookup: { type: 'text' },
  workbookSourceDigest: { type: 'text' },
  workbookSourceSheet: { type: 'text' },
};
const binding: SalePostingDef = {
  sale: { model: 'Sale', gross: 'gross', request: 'requestFingerprint' },
  line: {
    model: 'SaleLine',
    sale: 'sale',
    product: 'product',
    quantity: 'quantity',
    unitPrice: 'unitPrice',
  },
  stock: { model: 'Product', onHand: 'onHand' },
};

it.skipIf(onPglite)(
  'replays only proved append rows, once, through a local draft and the guarded Sales tables',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smrt-workbook-refresh-'));
    const store = new MemoryVersionStore();
    const liveDir = join(dir, 'live');
    let live = await AppHost.open(liveDir, { store });
    let draft: AppHost | undefined;
    const setup = (host: AppHost, command: Command) =>
      host.execute(hostOwner(host), command, { author: 'owner' });
    const fork = (name: string) =>
      live.forkDraft(hostOwner(live), join(dir, name), {
        store: new MemoryVersionStore(),
      });
    const publish = async (copy: AppHost) => {
      const preview = await live.previewPublish(copy);
      await live.publishDraft(hostOwner(live), copy, {
        approved: true,
        author: 'owner',
        expect: preview.digest,
      });
    };
    try {
      draft = await fork('original');
      await setup(draft, {
        type: 'defineModel',
        name: 'Product',
        fields: {
          workbookLookup: { type: 'text' },
          onHand: { type: 'integer' },
          reorderAt: { type: 'integer' },
          needsReorder: {
            type: 'boolean',
            calculated: {
              op: 'lte',
              left: { col: 'onHand' },
              right: { col: 'reorderAt' },
            },
          },
        },
      });
      await setup(draft, {
        type: 'defineModel',
        name: 'Sale',
        fields: {
          ...lineageFields,
          name: { type: 'text' },
          gross: money,
          requestFingerprint: { type: 'text' },
        },
      });
      await setup(draft, {
        type: 'defineModel',
        name: 'SaleLine',
        fields: {
          ...lineageFields,
          sale: { type: 'reference', ref: 'Sale', required: true },
          product: { type: 'reference', ref: 'Product', required: true },
          quantity: { type: 'integer', required: true },
          unitPrice: { ...money, required: true },
        },
      });
      const original = lineage(sourceDigest, 'History', 2);
      await setup(draft, {
        type: 'loadRecords',
        model: 'Product',
        mode: 'insert',
        rows: [{ workbookLookup: '["one"]', onHand: 12, reorderAt: 11 }],
      });
      await setup(draft, {
        type: 'loadRecords',
        model: 'Sale',
        mode: 'insert',
        rows: [{ ...original, gross: 100, requestFingerprint: null }],
      });
      await setup(draft, {
        type: 'loadRecords',
        model: 'SaleLine',
        mode: 'insert',
        references: {
          sale: { model: 'Sale', by: 'workbookLookup' },
          product: { model: 'Product', by: 'workbookLookup' },
        },
        rows: [
          {
            ...original,
            sale: original.workbookLookup,
            product: '["one"]',
            quantity: 1,
            unitPrice: 100,
          },
        ],
      });
      await setup(draft, {
        type: 'hideField',
        model: 'Sale',
        field: 'requestFingerprint',
      });
      const saved = draft;
      const fields = Object.keys(lineageFields);
      expect(
        await saved.readStoredRows(
          hostOwner(saved),
          'Sale',
          [...fields, 'gross', 'requestFingerprint'],
          'workbookRow',
        ),
      ).toMatchObject([{ ...original, gross: 100, requestFingerprint: null }]);
      expect(
        await saved.readStoredRows(
          hostOwner(saved),
          'SaleLine',
          fields,
          'workbookRow',
        ),
      ).toMatchObject([original]);
      await draft.initializeWorkbookSalePosting(
        hostOwner(draft),
        binding,
        { sourceDigest, sales: 1, lines: 1 },
        'owner',
      );
      await setup(draft, {
        type: 'setBusinessSettings',
        expectedRevision: 0,
        patch: {
          organizationName: 'Verified Farm',
          organizationAddress: '1 Farm Road',
        },
      });
      await publish(draft);
      const settings = getBusinessSettings(live.def);
      expect(settings?.values.organizationName).toBe('Verified Farm');

      draft = await fork('append');
      const added = lineage(sourceId, 'History', 3);
      const seed: WorkbookSalesAppend = {
        sourceId,
        sourceDigest,
        etlFingerprint: 'bb'.repeat(32),
        targetSignature: salesTargetSignature(live.def),
        sourcePrefixes: { history: { endRow: 3, digest: 'cc'.repeat(32) } },
        previousLinks: workbookLinksDigest([
          ['["History",2]', '["History",2]'],
        ]),
        sales: [{ ...added, name: 'Imported', gross: 250 }],
        items: [
          {
            ...added,
            sale: added.workbookLookup,
            product: '["one"]',
            quantity: 2,
            unitPrice: 125,
          },
        ],
        revenue: 250,
      };
      await expect(
        live.appendWorkbookSales(hostOwner(live), seed, 'owner'),
      ).rejects.toThrow(/working copy/);
      await expect(
        draft.appendWorkbookSales(
          { ...hostOwner(draft), tenantId: 'foreign' },
          seed,
          'owner',
        ),
      ).rejects.toThrow();
      const copy = draft;
      const stage = (input = seed) =>
        copy.appendWorkbookSales(hostOwner(copy), input, 'owner');
      await expect(
        stage({ ...seed, previousLinks: 'ff'.repeat(32) }),
      ).rejects.toThrow(/does not match/);
      const failed = { ...seed, sales: [{ ...seed.sales[0], name: [] }] };
      await expect(stage(failed)).rejects.toThrow(/does not match/);

      await stage();
      await expect(stage()).rejects.toThrow(/does not match/);
      expect(await live.list(hostOwner(live), 'Sale')).toHaveLength(1);
      expect(await draft.list(hostOwner(draft), 'Sale')).toHaveLength(2);

      const [stock] = await live.list(hostOwner(live), 'Product');
      expect(stock).toMatchObject({
        onHand: 12,
        reorderAt: 11,
        needsReorder: false,
      });
      const manual = await live.create(hostOwner(live), 'Sale', {
        name: 'Manual sale',
      });
      await live.create(hostOwner(live), 'SaleLine', {
        sale: manual.id,
        product: stock.id,
        quantity: 1,
        unitPrice: 400,
      });
      await live.postSale(hostOwner(live), String(manual.id));
      const preview = await live.previewPublish(draft);
      expect(preview.versions[0].steps).toEqual([]);
      expect(preview.versions[0].dataSteps).toMatchObject([
        {
          op: 'appendWorkbookSales',
          counts: { sales: 1, items: 1, revenue: 250 },
        },
      ]);

      const commit = vi
        .spyOn(store, 'commit')
        .mockRejectedValueOnce(new Error('commit failed'));
      await expect(publish(draft)).rejects.toThrow(/commit failed/);
      commit.mockRestore();
      expect(await live.list(hostOwner(live), 'Sale')).toHaveLength(2);
      await publish(draft);
      expect(getBusinessSettings(live.def)).toEqual(settings);
      await live.close();
      live = await AppHost.open(liveDir, { store });

      const sales = await live.list(hostOwner(live), 'Sale');
      expect(sales.map(({ gross }) => gross).sort()).toEqual([100, 250, 400]);
      expect(
        await live.get(hostOwner(live), 'Product', String(stock.id)),
      ).toMatchObject({ onHand: 11, reorderAt: 11, needsReorder: true });
      const imported = sales.find(({ gross }) => gross === 250);
      if (!imported) throw new Error('Imported sale was not published.');
      await expect(
        live.create(hostOwner(live), 'Sale', { gross: 7 }),
      ).rejects.toThrow();
      await expect(
        live.postSale(hostOwner(live), String(imported.id)),
      ).resolves.toMatchObject({ alreadyPosted: true });
      await live.execute(
        hostOwner(live),
        { type: 'undo' },
        { author: 'owner', approved: true },
      );
      expect(await live.list(hostOwner(live), 'Sale')).toHaveLength(2);
      expect(
        await live.get(hostOwner(live), 'Product', String(stock.id)),
      ).toMatchObject({ onHand: 11, reorderAt: 11, needsReorder: true });
    } finally {
      await draft?.close();
      await live.close();
      rmSync(dir, { force: true, recursive: true });
    }
  },
);
