import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { openAppDatabase } from './app-runtime.ts';
import {
  AppHost,
  appPermissionSlugs,
  type Command,
  checkUserAppBundle,
  enginePrincipal,
  exportUserApp,
  importUserApp,
  MemoryVersionStore,
  type SalePostingDef,
  verifyUserApp,
} from './index.ts';
import { onPglite } from './pglite-env.ts';
import { validateRestoredSales } from './sale-posting.ts';

const store = new MemoryVersionStore();
const dir = mkdtempSync(join(tmpdir(), 'smrt-sales-'));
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
const money = { currency: 'USD', scale: 2 };
let host: AppHost;
const owner = () => hostOwner(host);
const execute = (command: Command) =>
  host.execute(owner(), command, { author: 'owner', approved: true });
const createProduct = async (onHand: number) =>
  String((await host.create(owner(), 'Product', { onHand })).id);
const makeDraft = async (items: [string, number, number][]) => {
  const sale = String(
    (await host.create(owner(), 'Sale', { name: 'Draft' })).id,
  );
  const lines: string[] = [];
  for (const [product, quantity, unitPrice] of items) {
    const row = await host.create(owner(), 'SaleLine', {
      sale,
      product,
      quantity,
      unitPrice,
    });
    lines.push(String(row.id));
  }
  return { sale, lines };
};
const stock = async (id: string) =>
  (await host.get(owner(), 'Product', id)).onHand;

beforeAll(async () => {
  host = await AppHost.open(dir, { store });
  await execute({
    type: 'defineModel',
    name: 'Product',
    fields: { onHand: { type: 'integer', required: true } },
  });
  await execute({
    type: 'defineModel',
    name: 'Sale',
    fields: {
      name: { type: 'text' },
      gross: { type: 'money', money },
      requestFingerprint: { type: 'text' },
    },
  });
  await execute({
    type: 'hideField',
    model: 'Sale',
    field: 'requestFingerprint',
  });
  await execute({
    type: 'defineModel',
    name: 'SaleLine',
    fields: {
      sale: { type: 'reference', ref: 'Sale', required: true },
      product: { type: 'reference', ref: 'Product', required: true },
      quantity: { type: 'integer', required: true },
      unitPrice: { type: 'money', required: true, money },
      memo: { type: 'text' },
    },
  });
  if (onPglite) return;
  await expect(
    execute({
      type: 'defineSalePosting',
      definition: {
        ...binding,
        stock: { ...binding.stock, onHand: 'missing' },
      },
    }),
  ).rejects.toThrow(/Invalid sale posting binding/);
  const draft = await host.forkDraft(owner(), `${dir}-draft`, {
    store: new MemoryVersionStore(),
  });
  try {
    await draft.execute(
      hostOwner(draft),
      { type: 'defineSalePosting', definition: binding },
      { author: 'owner' },
    );
    expect(host.describe().salePosting).toBeUndefined();
    const reviewed = await host.previewPublish(draft);
    await host.publishDraft(owner(), draft, {
      author: 'owner',
      approved: true,
      expect: reviewed.digest,
    });
  } finally {
    await draft.close();
    rmSync(`${dir}-draft`, { force: true, recursive: true });
  }
});
afterAll(async () => {
  await host?.close();
  rmSync(dir, { force: true, recursive: true });
});

it.skipIf(!onPglite)(
  'refuses a valid sale binding on a nonlocal backend',
  async () => {
    await expect(
      execute({ type: 'defineSalePosting', definition: binding }),
    ).rejects.toThrow(/available only in a local app/);
    expect(host.describe().salePosting).toBeUndefined();
  },
);

describe.skipIf(onPglite)('local sale posting', () => {
  it('checks generated child mutations and approval eligibility against the same sale as posting', async () => {
    const product = await createProduct(10);
    const old = await makeDraft([[product, 1, 400]]);
    const other = await makeDraft([[product, 1, 400]]);
    const [lineId] = old.lines;
    const remove = (id: string, approved?: boolean) =>
      host.rest(
        owner(),
        { method: 'DELETE', url: `/api/sale_lines/${id}` },
        { approved },
      );
    await expect(remove(lineId)).rejects.toMatchObject({
      code: 'approval_required',
    });
    await expect(host.postSale(owner(), old.sale)).resolves.toMatchObject({
      gross: 400,
      alreadyPosted: false,
    });
    await expect(remove(lineId)).rejects.toMatchObject({
      code: 'refused',
      message: expect.stringMatching(/Posted sale/),
    });
    await expect(remove(lineId, true)).resolves.toMatchObject({ status: 409 });
    await expect(
      host.callAppTool(owner(), 'sale_delete', { id: old.sale }),
    ).rejects.toMatchObject({ code: 'refused' });
    await expect(
      host.callAppTool(owner(), 'saleline_update', {
        id: lineId,
        sale: other.sale,
      }),
    ).resolves.toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'refused' } },
    });
    await expect(
      host.callAppTool(owner(), 'saleline_update', {
        id: other.lines[0],
        sale: old.sale,
      }),
    ).resolves.toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'refused' } },
    });
    const [post, mutation] = await Promise.allSettled([
      host.postSale(owner(), other.sale),
      host.rest(owner(), {
        method: 'PATCH',
        url: `/api/sale_lines/${other.lines[0]}`,
        body: JSON.stringify({ quantity: 2 }),
      }),
    ]);
    expect(post.status).toBe('fulfilled');
    expect(mutation.status).toBe('fulfilled');
    if (mutation.status !== 'fulfilled') throw mutation.reason;
    expect([200, 409]).toContain(mutation.value.status);
    const gross = mutation.value.status === 200 ? 800 : 400;
    await expect(host.postSale(owner(), other.sale)).resolves.toMatchObject({
      gross,
      alreadyPosted: true,
    });
    expect(await stock(product)).toBe(gross === 800 ? 7 : 8);
  });

  it('posts a saved sale of two different products, combines duplicate lines, and reopens safely', async () => {
    const a = await createProduct(10);
    const b = await createProduct(6);
    const { sale, lines } = await makeDraft([
      [a, 1, 500],
      [b, 1, 800],
      [a, 1, 500],
    ]);
    expect(host.describe().salePosting).toEqual(binding);
    expect(await host.getSalePostingState(owner(), 'Sale', sale)).toBe('draft');
    expect(await host.postSale(owner(), sale)).toEqual({
      id: sale,
      gross: 1800,
      alreadyPosted: false,
    });
    expect(await stock(a)).toBe(8);
    expect(await stock(b)).toBe(5);
    expect(await host.getSalePostingState(owner(), 'Sale', sale)).toBe(
      'posted',
    );
    expect(await host.postSale(owner(), sale)).toEqual({
      id: sale,
      gross: 1800,
      alreadyPosted: true,
    });
    await host.close();
    host = await AppHost.open(dir, { store });
    expect(await host.postSale(owner(), sale)).toMatchObject({
      gross: 1800,
      alreadyPosted: true,
    });
    expect(await stock(a)).toBe(8);
    expect(await host.get(owner(), 'Sale', sale)).toMatchObject({
      gross: 1800,
    });
    await expect(
      host.update(owner(), 'SaleLine', lines[0], { quantity: 9 }),
    ).rejects.toThrow();
    await expect(host.remove(owner(), 'Sale', sale)).rejects.toThrow();
    await expect(host.remove(owner(), 'Product', a)).rejects.toThrow();
    await expect(
      host.create(owner(), 'SaleLine', {
        sale,
        product: a,
        quantity: 1,
        unitPrice: 500,
      }),
    ).rejects.toThrow();
    const rest = await host.rest(owner(), {
      method: 'POST',
      url: '/api/sales',
      body: JSON.stringify({ name: 'Forged', gross: 999 }),
    });
    expect(rest.status).toBeGreaterThanOrEqual(400);
    const tool = await host.callAppTool(owner(), 'saleline_update', {
      id: lines[0],
      quantity: 8,
    });
    expect(tool.isError).toBe(true);
    await expect(execute({ type: 'undo' })).rejects.toThrow(
      /cannot change after a sale is posted/,
    );
    const defineTransaction = {
      type: 'defineTransaction',
      definition: {
        kind: 'sale',
        model: 'Sale',
        header: { total: 'gross' },
        lines: {
          model: 'SaleLine',
          parentField: 'sale',
          subject: 'product',
          quantity: 'quantity',
          unitPrice: 'unitPrice',
        },
      },
    } as const;
    await execute(defineTransaction);
    await execute({ type: 'removeTransaction', model: 'Sale' });
    await host.close();
    host = await AppHost.open(dir, { store });
    expect(host.describe().transactions).toBeUndefined();
    expect(host.def.transactionViewDisabled).toEqual(['Sale']);
    await expect(
      host.update(owner(), 'SaleLine', lines[0], { quantity: 9 }),
    ).rejects.toThrow();
    expect(host.describe().salePosting).toEqual(binding);
    expect(await stock(a)).toBe(8);
    await execute({ type: 'undo' });
    expect(host.describe().transactions).toEqual([
      defineTransaction.definition,
    ]);
    expect(host.def.transactionViewDisabled).toBeUndefined();
    await execute({ type: 'removeTransaction', model: 'Sale' });
    await execute(defineTransaction);
    expect(host.def.transactionViewDisabled).toBeUndefined();
    expect(host.describe().transactions).toEqual([
      defineTransaction.definition,
    ]);
  });

  it('refuses invalid numerics, shortage, concurrent oversell and non-owner access', async () => {
    const a = await createProduct(10);
    const b = await createProduct(2);
    const failed = await makeDraft([
      [a, 4, 500],
      [b, 3, 800],
    ]);
    await expect(host.postSale(owner(), failed.sale)).rejects.toThrow(
      /enough stock/,
    );
    expect(await stock(a)).toBe(10);
    expect(await stock(b)).toBe(2);
    expect(await host.get(owner(), 'Sale', failed.sale)).toMatchObject({
      gross: null,
    });
    await host.update(owner(), 'SaleLine', failed.lines[1], { quantity: 0 });
    await expect(host.postSale(owner(), failed.sale)).rejects.toThrow(
      /positive/,
    );
    await host.update(owner(), 'SaleLine', failed.lines[1], {
      quantity: Number.MAX_SAFE_INTEGER,
    });
    await expect(host.postSale(owner(), failed.sale)).rejects.toThrow(
      /exact whole-number range/,
    );
    const edits = await Promise.all([
      makeDraft([[a, 6, 100]]),
      makeDraft([[a, 6, 100]]),
    ]);
    const posted = await Promise.allSettled(
      edits.map((d) => host.postSale(owner(), d.sale)),
    );
    expect(posted.map((p) => p.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(await stock(a)).toBe(4);
    const deletedProduct = await createProduct(1);
    const stale = await makeDraft([[deletedProduct, 1, 800]]);
    await host.remove(owner(), 'Product', deletedProduct);
    await expect(host.postSale(owner(), stale.sale)).rejects.toThrow(/missing/);
    expect(await host.get(owner(), 'Sale', stale.sale)).toMatchObject({
      gross: null,
    });
    const member = enginePrincipal({
      kind: 'user',
      tenantId: host.tenantId,
      userId: 'member',
      permissions: appPermissionSlugs(host.def),
    });
    await expect(host.postSale(member, failed.sale)).rejects.toThrow(/owner/);
    await expect(
      host.postSale(
        hostOwner({ def: host.def, tenantId: randomUUID() }),
        failed.sale,
      ),
    ).rejects.toThrow(/tenant/);
    host.setFrozen(true);
    await expect(host.postSale(owner(), failed.sale)).rejects.toThrow(
      /waiting changes/,
    );
    host.setFrozen(false);
  });

  it('rolls back a compound sale and reuses its id only for the exact payload after success', async () => {
    const a = await createProduct(10);
    const b = await createProduct(1);
    const id = randomUUID();
    const input = {
      id,
      data: { name: 'One click' },
      lines: [
        { product: a, quantity: 2, unitPrice: 500 },
        { product: b, quantity: 2, unitPrice: 800 },
      ],
    };
    const initialLines = (await host.list(owner(), 'SaleLine')).length;
    await expect(host.createPostedSale(owner(), input)).rejects.toThrow(
      /enough stock/,
    );
    expect(await stock(a)).toBe(10);
    expect(await host.list(owner(), 'SaleLine')).toHaveLength(initialLines);
    await expect(host.get(owner(), 'Sale', id)).rejects.toThrow(/no Sale/);
    await host.update(owner(), 'Product', b, { onHand: 3 });
    expect(await host.createPostedSale(owner(), input)).toEqual({
      id,
      gross: 2600,
      alreadyPosted: false,
    });
    await host.restartApp();
    expect(await host.createPostedSale(owner(), input)).toEqual({
      id,
      gross: 2600,
      alreadyPosted: true,
    });
    await expect(
      host.createPostedSale(owner(), {
        ...input,
        data: { name: 'Different' },
      }),
    ).rejects.toThrow(/different details/);
    expect(await stock(a)).toBe(8);
    expect(await stock(b)).toBe(1);
    expect(await host.list(owner(), 'SaleLine')).toHaveLength(initialLines + 2);
  });

  it('restores a free historical item while keeping recorded sale validation strict', async () => {
    const line = {
      id: 'historical-sale',
      gross: 0,
      fingerprint: null,
      line_id: 'historical-item',
      product: 'product',
      stock_id: 'product',
      quantity: 2,
      unitPrice: 0,
    };
    const restore = (row: Record<string, unknown>) =>
      validateRestoredSales(
        { query: async () => ({ rows: [row] }) } as unknown as Parameters<
          typeof validateRestoredSales
        >[0],
        binding,
      );
    await expect(restore(line)).resolves.toBeUndefined();
    await expect(restore({ ...line, gross: 50 })).rejects.toThrow(
      'The backup has an inconsistent posted sale total.',
    );
    await expect(
      restore({ ...line, fingerprint: 'a'.repeat(64) }),
    ).rejects.toThrow('The backup has an invalid posted sale header.');
  });

  it('restores posted sales, their replay identity, and stock from a complete backup', async () => {
    const a = await createProduct(10);
    const b = await createProduct(8);
    const input = {
      id: randomUUID(),
      data: { name: 'Portable' },
      lines: [
        { product: a, quantity: 2, unitPrice: 500 },
        { product: b, quantity: 1, unitPrice: 800 },
      ],
    };
    const draft = await makeDraft([[a, 0, 500]]);
    await host.createPostedSale(owner(), input);
    const lines = (await host.list(owner(), 'SaleLine')).filter(
      (line) => line.sale === input.id,
    );
    const versions = await store.list();
    const bundle = JSON.parse(
      JSON.stringify(await exportUserApp({ dataDir: dir, versions })),
    );
    const target = `${dir}-restore`;
    const corrupt = `${dir}-invalid`;
    try {
      expect(await importUserApp({ dataDir: target, bundle })).toMatchObject({
        status: 'imported',
      });
      expect((await verifyUserApp({ dataDir: target, bundle })).ok).toBe(true);
      expect(await importUserApp({ dataDir: target, bundle })).toMatchObject({
        status: 'already-imported',
      });
      const restored = await AppHost.open(target, { store });
      try {
        const principal = hostOwner(restored);
        await expect(
          restored.createPostedSale(principal, input),
        ).resolves.toEqual({
          id: input.id,
          gross: 1800,
          alreadyPosted: true,
        });
        await expect(
          restored.createPostedSale(principal, {
            ...input,
            data: { name: 'Different' },
          }),
        ).rejects.toThrow(/different details/);
        expect(await restored.get(principal, 'Product', a)).toMatchObject({
          onHand: 8,
        });
        expect(await restored.get(principal, 'Product', b)).toMatchObject({
          onHand: 7,
        });
        expect(await restored.get(principal, 'Sale', draft.sale)).toMatchObject(
          { gross: null },
        );
        expect(
          await restored.get(principal, 'SaleLine', draft.lines[0]),
        ).toMatchObject({ quantity: 0 });
        for (const line of lines)
          expect(
            await restored.get(principal, 'SaleLine', String(line.id)),
          ).toEqual(line);
        await expect(
          restored.update(principal, 'Sale', input.id, { name: 'Changed' }),
        ).rejects.toThrow(/read-only/);
        await expect(
          restored.update(principal, 'SaleLine', String(lines[0].id), {
            memo: 'Changed',
          }),
        ).rejects.toThrow(/read-only/);
        await expect(restored.remove(principal, 'Product', a)).rejects.toThrow(
          /read-only/,
        );
      } finally {
        await restored.close();
      }

      // A recomputed digest can establish consistency of the bundle bytes,
      // but it cannot certify that a posted total agrees with its lines.
      const db = await openAppDatabase(target);
      try {
        await db.query('DROP TRIGGER _app_sale_header_update');
        await db.query('UPDATE u_sales SET gross = 1 WHERE id = ?', [input.id]);
      } finally {
        await db.close();
      }
      const inconsistent = await exportUserApp({ dataDir: target, versions });
      expect(checkUserAppBundle(inconsistent)).toEqual([]);
      await expect(
        importUserApp({ dataDir: corrupt, bundle: inconsistent }),
      ).rejects.toThrow(/posted sale total/i);
      expect(existsSync(join(corrupt, 'app.db'))).toBe(false);
      expect(await importUserApp({ dataDir: corrupt, bundle })).toMatchObject({
        status: 'imported',
      });
    } finally {
      rmSync(target, { recursive: true, force: true });
      rmSync(corrupt, { recursive: true, force: true });
    }
  });

  it('applies and undoes nonbinding schema rewrites without opening posted rows to ordinary writes', async () => {
    const product = await createProduct(5);
    const {
      sale,
      lines: [line],
    } = await makeDraft([[product, 2, 500]]);
    await host.update(owner(), 'Sale', sale, { name: '123' });
    await host.update(owner(), 'SaleLine', line, { memo: 'Old memo' });
    await host.postSale(owner(), sale);

    await execute({
      type: 'changeFieldType',
      model: 'Sale',
      field: 'name',
      to: { type: 'integer' },
    });
    expect(await host.get(owner(), 'Sale', sale)).toMatchObject({
      name: 123,
      gross: 1000,
    });
    await execute({ type: 'removeField', model: 'SaleLine', field: 'memo' });
    await execute({ type: 'undo' });
    expect(await host.get(owner(), 'SaleLine', line)).toMatchObject({
      id: line,
      sale,
      product,
      unitPrice: 500,
      quantity: 2,
      memo: 'Old memo',
    });
    const version = host.version;
    await expect(
      execute({
        type: 'changeFieldType',
        model: 'SaleLine',
        field: 'quantity',
        to: { type: 'number' },
      }),
    ).rejects.toThrow();
    expect(host.version).toBe(version);

    // Stop a trusted conversion after it archives values and adds its
    // temporary column. The transaction must roll back the DDL and guards.
    const db = await openAppDatabase(dir);
    try {
      await db.query(`CREATE TRIGGER force_sale_rewrite_failure
        BEFORE UPDATE OF name__new ON u_sales
        BEGIN SELECT RAISE(ABORT, 'forced sale rewrite failure'); END`);
    } finally {
      await db.close();
    }
    await expect(
      execute({
        type: 'changeFieldType',
        model: 'Sale',
        field: 'name',
        to: { type: 'text' },
      }),
    ).rejects.toThrow(/forced sale rewrite failure/);
    expect(host.version).toBe(version);
    expect(await store.current()).toBe(version);
    expect(await host.get(owner(), 'Sale', sale)).toMatchObject({
      name: 123,
      gross: 1000,
    });
    expect(await stock(product)).toBe(3);
    await expect(
      host.update(owner(), 'Sale', sale, { name: 234 }),
    ).rejects.toThrow(/read-only/);
    await expect(
      host.update(owner(), 'SaleLine', line, { memo: 'New memo' }),
    ).rejects.toThrow(/read-only/);
  });
});
