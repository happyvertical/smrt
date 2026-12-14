import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { openAppDatabase } from './app-runtime.ts';
import type { Command } from './commands.ts';
import type { FieldDef, SalePostingDef } from './definition.ts';
import { AppHost, MemoryVersionStore } from './index.ts';
import { onPglite } from './pglite-env.ts';

const money = { type: 'money', money: { currency: 'USD', scale: 2 } } as const;
const lineage: Record<string, FieldDef> = {
  workbookRow: { type: 'integer' },
  workbookLookup: { type: 'text' },
  workbookSourceDigest: { type: 'text' },
  workbookSourceSheet: { type: 'text' },
};
const sourceDigest = 'ab'.repeat(32);
const provenance = (sheet: string, row: number) => ({
  workbookRow: row,
  workbookLookup: JSON.stringify([sourceDigest, sheet, row]),
  workbookSourceDigest: sourceDigest,
  workbookSourceSheet: sheet,
});
const definition: SalePostingDef = {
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
const binding: Command = { type: 'defineSalePosting', definition };

it.skipIf(onPglite)(
  'binds only verified workbook history and preserves the sale guards through replay',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smrt-workbook-sale-seed-'));
    const live = await AppHost.open(join(dir, 'live'), {
      store: new MemoryVersionStore(),
    });
    const store = new MemoryVersionStore();
    let draft: AppHost | undefined;
    try {
      await live.execute(
        hostOwner(live),
        {
          type: 'defineModel',
          name: 'Product',
          fields: { onHand: { type: 'integer' } },
        },
        { author: 'owner' },
      );
      const product = await live.create(hostOwner(live), 'Product', {
        onHand: 12,
      });
      draft = await live.forkDraft(hostOwner(live), join(dir, 'draft'), {
        store,
      });
      const saved = draft;
      const run = (command: Command) =>
        saved.execute(hostOwner(saved), command, { author: 'owner' });
      const seed = { sourceDigest, sales: 1, lines: 1 };
      await run({
        type: 'defineModel',
        name: 'Sale',
        fields: {
          ...lineage,
          gross: money,
          requestFingerprint: { type: 'text' },
        },
      });
      await run({
        type: 'hideField',
        model: 'Sale',
        field: 'requestFingerprint',
      });
      await run({
        type: 'defineModel',
        name: 'SaleLine',
        fields: {
          ...lineage,
          sale: { type: 'reference', ref: 'Sale', required: true },
          product: { type: 'reference', ref: 'Product', required: true },
          quantity: { type: 'integer' },
          unitPrice: money,
        },
      });
      const saleProvenance = provenance('Receipts', 2);
      await run({
        type: 'loadRecords',
        mode: 'insert',
        model: 'Sale',
        rows: [{ ...saleProvenance, gross: 700 }],
      });
      const item = provenance('Receipt Lines', 4);
      await run({
        type: 'loadRecords',
        mode: 'insert',
        model: 'SaleLine',
        references: { sale: { model: 'Sale', by: 'workbookLookup' } },
        rows: [
          {
            ...item,
            sale: saleProvenance.workbookLookup,
            product: product.id,
            quantity: 2,
            unitPrice: 350,
          },
        ],
      });
      const [sold] = await saved.list(hostOwner(saved), 'Sale');
      const [line] = await saved.list(hostOwner(saved), 'SaleLine');
      const seedBinding = (override = seed) =>
        saved.initializeWorkbookSalePosting(
          hostOwner(saved),
          definition,
          override,
          'owner',
        );
      const before = saved.version;
      const spoof = { ...binding, workbookSaleSeed: seed };
      await expect(run(spoof)).rejects.toThrow(
        /needs empty gross and request fields/,
      );
      await expect(
        live.initializeWorkbookSalePosting(
          hostOwner(live),
          definition,
          seed,
          'owner',
        ),
      ).rejects.toThrow(/local workbook import draft/);
      await expect(
        seedBinding({ ...seed, sourceDigest: 'cd'.repeat(32) }),
      ).rejects.toThrow(/do not match the verified workbook/);
      await expect(seedBinding({ ...seed, lines: 2 })).rejects.toThrow(
        /do not match the verified workbook/,
      );

      await saved.update(hostOwner(saved), 'SaleLine', String(line.id), {
        workbookLookup: 'spoofed',
      });
      await expect(seedBinding()).rejects.toThrow(
        /do not match the verified workbook/,
      );
      await saved.update(hostOwner(saved), 'SaleLine', String(line.id), {
        workbookLookup: item.workbookLookup,
      });
      await saved.update(hostOwner(saved), 'Sale', String(sold.id), {
        gross: 701,
      });
      await expect(seedBinding()).rejects.toThrow(
        /inconsistent posted sale total/,
      );
      await saved.update(hostOwner(saved), 'Sale', String(sold.id), {
        gross: 700,
      });
      const db = await openAppDatabase(join(dir, 'draft'));
      try {
        await db.query(
          'UPDATE u_sales SET request_fingerprint = ? WHERE id = ?',
          ['ef'.repeat(32), sold.id],
        );
        await expect(seedBinding()).rejects.toThrow(
          /do not match the verified workbook/,
        );
        await db.query(
          'UPDATE u_sales SET request_fingerprint = NULL WHERE id = ?',
          [sold.id],
        );
      } finally {
        await db.close();
      }

      const append = vi
        .spyOn(store, 'append')
        .mockRejectedValueOnce(new Error('draft version write failed'));
      await expect(seedBinding()).rejects.toThrow(/draft version write failed/);
      append.mockRestore();
      expect(saved.version).toBe(before);
      expect(saved.def.salePosting).toBeUndefined();
      expect(
        (await saved.get(hostOwner(saved), 'Sale', String(sold.id))).gross,
      ).toBe(700);
      await saved.update(hostOwner(saved), 'SaleLine', String(line.id), {
        workbookLookup: item.workbookLookup,
      });

      for (const field of Object.keys(lineage))
        await run({ type: 'hideField', model: 'Sale', field });
      await seedBinding();
      expect(
        (await saved.draftChain()).versions.at(-1)?.migration?.steps,
      ).toEqual([{ op: 'initializeWorkbookSalePosting', seed }]);
      const preview = await live.previewPublish(saved);
      await live.publishDraft(hostOwner(live), saved, {
        author: 'owner',
        approved: true,
        expect: preview.digest,
      });
      expect(live.def.salePosting).toEqual(definition);
      expect(
        await live.getSalePostingState(
          hostOwner(live),
          'Sale',
          String(sold.id),
        ),
      ).toBe('historical');
      await expect(
        live.postSale(hostOwner(live), String(sold.id)),
      ).resolves.toEqual({ id: sold.id, gross: 700, alreadyPosted: true });
      expect(
        (await live.get(hostOwner(live), 'Product', String(product.id))).onHand,
      ).toBe(12);
      await expect(
        live.update(hostOwner(live), 'SaleLine', String(line.id), {
          quantity: 9,
        }),
      ).rejects.toThrow();
      await expect(
        live.create(hostOwner(live), 'Sale', { gross: 700 }),
      ).rejects.toThrow();
      await expect(
        live.execute(hostOwner(live), { type: 'undo' }, { author: 'owner' }),
      ).rejects.toThrow(/cannot change after a sale is posted/);
    } finally {
      await draft?.close();
      await live.close();
      rmSync(dir, { force: true, recursive: true });
    }
  },
);
