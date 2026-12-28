// What a backup does with the tenant, and with the engine's record of package
// operations (#6516). A bundle never names the tenant of an app's own rows,
// but the official-document ledger is keyed by its tenant and stores it in
// each issued document, so there the tenant is data and travels as it is.
// These read `app.db` directly: SQLite only.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDatabase } from '@happyvertical/sql';
import { afterAll, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import {
  issueDocument,
  prepareDocumentIssuance,
  readIssuedDocument,
} from './db/document-issuance.ts';
import { PACKAGE_OPERATIONS_TABLE } from './db/package-operations.ts';
import type {
  DocumentIdentity,
  IssuableDocumentDraft,
} from './document-issuance.ts';
import { defaultDocumentNumbering } from './document-numbering.ts';
import {
  AppHost,
  type Command,
  exportUserApp,
  importUserApp,
  MemoryVersionStore,
} from './index.ts';
import { onPglite } from './pglite-env.ts';

const PACKAGES = [
  '@happyvertical/smrt-products',
  '@happyvertical/smrt-inventory',
];
const STOCK = 'inventory.stock';
// An installation's own tenant: not the engine's desktop default.
const TENANT = '00000000-0000-4000-8000-0000000000d7';
const OWNER_ID = '00000000-0000-4000-8000-00000000a001';
const packed = process.env.SMRT_APP_SHELL_WORKER === 'bundle';

const dirs: string[] = [];
const tmp = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), name));
  dirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** Run `fn` on the app's file, closed again before anything else opens it. */
async function onFile<T>(
  dataDir: string,
  fn: (db: Awaited<ReturnType<typeof getDatabase>>) => Promise<T>,
): Promise<T> {
  const db = await getDatabase({
    type: 'sqlite',
    url: join(dataDir, 'app.db'),
    cache: false,
  });
  try {
    return await fn(db);
  } finally {
    await db.close?.();
  }
}

const money = (amountMinor: number) => ({
  amountMinor: String(amountMinor),
  currency: 'CAD',
  scale: 2,
});

function invoice(id: string) {
  const identity: DocumentIdentity = {
    model: 'Invoice',
    modelStamp: 'invoices',
    recordId: id,
  };
  const draft: IssuableDocumentDraft = {
    kind: 'invoice',
    businessId: 'confirmed-business',
    revision: 'draft-revision',
    settingsRevision: 1,
    numbering: defaultDocumentNumbering('invoice'),
    allowManualNumber: true,
    header: {
      organization: 'Willow Creek Farm',
      organizationAddress: '123 Test Road',
      counterparty: 'Buyer',
      status: 'Draft',
      reference: 'legacy-number',
      date: '2026-03-10',
      dueDate: '2026-03-24',
    },
    lineModel: 'InvoiceLine',
    lines: [
      {
        id: `${id}-line`,
        subject: 'Synthetic produce',
        quantity: 2.5,
        unitPrice: money(400),
        amount: money(1000),
      },
    ],
    totals: { total: money(1000) },
  };
  return { identity, draft };
}

describe.skipIf(packed || onPglite)(
  'a backup of an app that issued documents',
  () => {
    it('brings them back in the tenant they were issued in', async () => {
      const dir = tmp('engine-backup-documents-');
      const store = new MemoryVersionStore();
      const host = await AppHost.open(dir, { store, tenantId: TENANT });
      await host.execute(
        hostOwner(host, OWNER_ID),
        {
          type: 'defineModel',
          name: 'Supplier',
          fields: { name: { type: 'text', required: true } },
        },
        { author: 'owner', approved: true },
      );
      await host.close();
      // The scope the engine issues in: the host's tenant and its one app.
      const scope = { tenantId: TENANT, appId: 'generated-app' };
      const issue = (
        dataDir: string,
        { identity, draft }: ReturnType<typeof invoice>,
      ) =>
        onFile(dataDir, (db) =>
          (db.transaction as NonNullable<typeof db.transaction>)(async (tx) => {
            await prepareDocumentIssuance(tx);
            return issueDocument(
              tx,
              {
                scope,
                identity,
                actorId: 'owner',
                expectedDraftRevision: draft.revision,
                expectedSettingsRevision: draft.settingsRevision,
                attemptId: randomUUID(),
              },
              { authorize: async () => {}, readDraft: async () => draft },
            );
          }),
        );
      const first = invoice('a');
      const issued = await issue(dir, first);

      const bundle = await exportUserApp({
        dataDir: dir,
        versions: await store.list(),
      });
      // The ledger's tenant is part of the row: the bundle carries it.
      expect(
        bundle.tables
          .find((t) => t.name === '_app_document_series')
          ?.rows.map((r) => r.tenant_id),
      ).toEqual([TENANT]);

      // Restored the way the CLI does it: no tenant named.
      const target = tmp('engine-backup-documents-back-');
      await importUserApp({ dataDir: target, bundle });
      const read = await onFile(target, (db) =>
        (db.transaction as NonNullable<typeof db.transaction>)((tx) =>
          readIssuedDocument(tx, scope, first.identity),
        ),
      );
      expect(read?.officialNumber).toBe(issued.officialNumber);
      // The series is still found in that tenant, at the number it reached:
      // the next document goes on from there, and no number is handed out
      // twice. (This app has no document list, so the restored ledger was
      // built from the backup's columns; one that has makes it at boot.)
      const series = await onFile(target, async (db) =>
        (
          await db.query(
            `SELECT high_water FROM _app_document_series WHERE tenant_id = ? AND app_id = ?`,
            [scope.tenantId, scope.appId],
          )
        ).rows.map((r: Record<string, unknown>) => Number(r.high_water)),
      );
      expect(series).toEqual([1]);
    }, 120_000);
  },
);

describe.skipIf(packed || onPglite)(
  "the record of who ran a package's operations, in a backup",
  () => {
    const open = (dir: string, store: MemoryVersionStore) =>
      AppHost.open(dir, { store, tenantId: TENANT, packages: PACKAGES });
    const receive = async (host: AppHost) => {
      const owner = () => hostOwner(host, OWNER_ID);
      const run = (command: Command) =>
        host.execute(owner(), command, { author: 'owner', approved: true });
      await run({ type: 'enableRecipe', recipe: 'products.clothing' });
      await run({ type: 'enableRecipe', recipe: STOCK });
      const product = await host.create(owner(), 'Product', { name: 'Mug' });
      const sku = await host.create(owner(), 'Sku', {
        productId: product.id,
        code: 'MUG-1',
      });
      const location = (await host.packageOperation(
        owner(),
        STOCK,
        'setupLocation',
        { operationId: randomUUID(), name: 'Shop' },
      )) as { id: string };
      await host.packageOperation(owner(), STOCK, 'postReceipt', {
        operationId: randomUUID(),
        skuId: sku.id,
        locationId: location.id,
        qty: 5,
      });
      return run;
    };
    const record = (dataDir: string) =>
      onFile(dataDir, async (db) => ({
        tenants: (
          await db.query(
            `SELECT DISTINCT tenant_id FROM ${PACKAGE_OPERATIONS_TABLE}`,
          )
        ).rows.map((r: Record<string, unknown>) => r.tenant_id),
        index: (
          await db.query(
            `SELECT name FROM sqlite_schema WHERE name = '_app_package_operations_once'`,
          )
        ).rows.length,
        count: Number(
          (
            await db.query(
              `SELECT count(*) AS n FROM ${PACKAGE_OPERATIONS_TABLE}`,
            )
          ).rows[0].n,
        ),
      }));

    it("carries the app's own tenant again once the restored app has started", async () => {
      const dir = tmp('engine-backup-record-');
      const store = new MemoryVersionStore();
      const host = await open(dir, store);
      await receive(host);
      await host.close();
      const bundle = await exportUserApp({
        dataDir: dir,
        versions: await store.list(),
      });
      const target = tmp('engine-backup-record-back-');
      await importUserApp({ dataDir: target, bundle, packages: PACKAGES });
      const back = await open(target, store);
      await back.close();
      expect(await record(target)).toEqual({
        tenants: [TENANT],
        index: 1,
        count: 2,
      });
    }, 120_000);

    it('keeps its one-row-per-request rule when the package was off at the backup', async () => {
      const dir = tmp('engine-backup-record-off-');
      const store = new MemoryVersionStore();
      const host = await open(dir, store);
      const run = await receive(host);
      // Both package recipes off again: the record and its rows stay.
      await run({ type: 'undo' });
      await run({ type: 'undo' });
      expect(host.def.recipes).toEqual([]);
      await host.close();
      const bundle = await exportUserApp({
        dataDir: dir,
        versions: await store.list(),
      });
      const target = tmp('engine-backup-record-off-back-');
      await importUserApp({ dataDir: target, bundle, packages: PACKAGES });
      // Made with the engine's own statements, not from column descriptors:
      // the unique index is there before any package is turned on again.
      expect(await record(target)).toMatchObject({ index: 1, count: 2 });
    }, 120_000);
  },
);
