import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SmrtCollection } from '../../collection.js';
import { field } from '../../decorators/index.js';
import { ConfigurationError } from '../../errors.js';
import { GlobalInterceptors } from '../../interceptors.js';
import { SmrtObject } from '../../object.js';
import { ObjectRegistry, smrt } from '../../registry.js';
import type { SmartObjectManifest } from '../../scanner/types.js';
import { getTestDatabase } from '../../testing/database.js';

function mangleName<T extends Function>(fn: T, mangled = 'a'): T {
  Object.defineProperty(fn, 'name', {
    value: mangled,
    configurable: true,
  });
  return fn;
}

describe('issue #5216: registry and runtime survive identifier minification', () => {
  beforeEach(() => {
    ObjectRegistry.clear();
    GlobalInterceptors.clear();
  });

  afterEach(() => {
    GlobalInterceptors.clear();
    ObjectRegistry.clear();
  });

  it('registers multiple @smrt({ name }) classes mangled to "a", runs CRUD, hooks, tools, and query interceptors', async () => {
    const beforeDeleteSpy = vi.fn();
    const beforeQueryNames: string[] = [];

    class RawInvoice extends SmrtObject {
      invoiceNumber = '';
      amountCents = 0;
    }
    field({ type: 'text', required: true })(
      RawInvoice.prototype,
      'invoiceNumber',
    );
    field({ type: 'integer' })(RawInvoice.prototype, 'amountCents');
    mangleName(RawInvoice, 'a');
    smrt({
      name: 'MinifiedInvoice5216',
      packageName: '@test/minify5216',
      hooks: { beforeDelete: beforeDeleteSpy },
    })(RawInvoice);

    class RawReceipt extends SmrtObject {
      receiptCode = '';
    }
    field({ type: 'text', required: true })(
      RawReceipt.prototype,
      'receiptCode',
    );
    mangleName(RawReceipt, 'a');
    smrt({
      name: 'MinifiedReceipt5216',
      packageName: '@test/minify5216',
    })(RawReceipt);

    class RawInvoiceCollection extends SmrtCollection<RawInvoice> {
      static readonly _itemClass = RawInvoice;
    }
    mangleName(RawInvoiceCollection, 'a');
    smrt()(RawInvoiceCollection);

    class RawReceiptCollection extends SmrtCollection<RawReceipt> {
      static readonly _itemClass = RawReceipt;
    }
    mangleName(RawReceiptCollection, 'a');
    smrt()(RawReceiptCollection);

    expect(RawInvoice.name).toBe('a');
    expect(RawReceipt.name).toBe('a');

    const invoiceReg = ObjectRegistry.getClassByConstructor(RawInvoice);
    const receiptReg = ObjectRegistry.getClassByConstructor(RawReceipt);
    expect(invoiceReg?.qualifiedName).toBe(
      '@test/minify5216:MinifiedInvoice5216',
    );
    expect(receiptReg?.qualifiedName).toBe(
      '@test/minify5216:MinifiedReceipt5216',
    );
    expect(invoiceReg?.schema?.tableName).toBe('minified_invoice5216s');
    expect(receiptReg?.schema?.tableName).toBe('minified_receipt5216s');

    const schemas = ObjectRegistry.getAllSchemasAsDefinitions({
      tables: ['minified_invoice5216s', 'minified_receipt5216s'],
    });
    expect(Object.keys(schemas).sort()).toEqual([
      'minified_invoice5216s',
      'minified_receipt5216s',
    ]);

    const db = await getTestDatabase({
      classes: [
        '@test/minify5216:MinifiedInvoice5216',
        '@test/minify5216:MinifiedReceipt5216',
      ],
    });

    GlobalInterceptors.register({
      name: 'query-spy-5216',
      beforeQuery(className, query) {
        beforeQueryNames.push(className);
        return query;
      },
    });

    const invoices = await RawInvoiceCollection.create({ db });
    const receipts = await RawReceiptCollection.create({ db });

    const createdInvoice = await invoices.create({
      invoiceNumber: 'INV-001',
      amountCents: 2500,
    });
    await createdInvoice.save();

    const createdReceipt = await receipts.create({
      receiptCode: 'RCPT-001',
    });
    await createdReceipt.save();

    const loadedInvoice = await invoices.get({ id: createdInvoice.id });
    const loadedReceipt = await receipts.get({ id: createdReceipt.id });
    expect(loadedInvoice?.invoiceNumber).toBe('INV-001');
    expect(loadedInvoice?.amountCents).toBe(2500);
    expect(loadedInvoice?.toJSON()).toMatchObject({
      invoiceNumber: 'INV-001',
      amountCents: 2500,
    });
    expect(loadedReceipt?.receiptCode).toBe('RCPT-001');

    await invoices.query('SELECT * FROM minified_invoice5216s');
    expect(beforeQueryNames).toContain('MinifiedInvoice5216');

    await loadedInvoice?.delete();
    expect(beforeDeleteSpy).toHaveBeenCalledTimes(1);
  });

  it('disambiguates package-stamped manifest-backed classes mangled to "a" without table claim collisions (_smrt_billing_relationships pattern)', async () => {
    const pkg = '@test/tenancy5216';
    const manifest: SmartObjectManifest = {
      version: '1.0.0',
      timestamp: 0,
      packageName: pkg,
      stampsConstructors: true,
      objects: {
        [`${pkg}:BillingRelationship`]: {
          name: 'billingrelationship',
          className: 'BillingRelationship',
          qualifiedName: `${pkg}:BillingRelationship`,
          packageName: pkg,
          collection: 'billingrelationships',
          filePath: 'src/billing-relationship.ts',
          fields: {
            childTenantId: { type: 'text', required: true },
            resellerTenantId: { type: 'text', required: true },
          },
          methods: {},
          decoratorConfig: {
            tableName: '_smrt_billing_relationships_5216',
            conflictColumns: ['child_tenant_id'],
          },
          schema: {
            tableName: '_smrt_billing_relationships_5216',
            ddl: '',
            columns: {
              child_tenant_id: { type: 'TEXT', notNull: true },
              reseller_tenant_id: { type: 'TEXT', notNull: true },
            },
            indexes: [
              {
                name: '_smrt_billing_relationships_5216_child_idx',
                columns: ['child_tenant_id'],
                unique: true,
              },
            ],
            version: '1',
          },
        },
        [`${pkg}:TenantMembership`]: {
          name: 'tenantmembership',
          className: 'TenantMembership',
          qualifiedName: `${pkg}:TenantMembership`,
          packageName: pkg,
          collection: 'tenantmemberships',
          filePath: 'src/tenant-membership.ts',
          fields: {
            memberRole: { type: 'text', required: true },
          },
          methods: {},
          decoratorConfig: {},
          schema: {
            tableName: 'tenant_memberships_5216',
            ddl: '',
            columns: {
              member_role: { type: 'TEXT', notNull: true },
            },
            indexes: [],
            version: '1',
          },
        },
      },
    };

    ObjectRegistry.registerPackageManifest(manifest);

    // Class 1: explicit tableName + __smrtPackage__, no config.name, mangled to 'a'
    class RawBillingRelationship extends SmrtObject {
      static __smrtPackage__ = pkg;
      childTenantId = '';
      resellerTenantId = '';
    }
    field({ type: 'text', required: true })(
      RawBillingRelationship.prototype,
      'childTenantId',
    );
    field({ type: 'text', required: true })(
      RawBillingRelationship.prototype,
      'resellerTenantId',
    );
    mangleName(RawBillingRelationship, 'a');
    smrt({
      tableName: '_smrt_billing_relationships_5216',
      conflictColumns: ['child_tenant_id'],
    })(RawBillingRelationship);

    // Class 2: field-decorator disambiguated + __smrtPackage__, no config.name, ALSO mangled to 'a'
    class RawTenantMembership extends SmrtObject {
      static __smrtPackage__ = pkg;
      memberRole = 'admin';
    }
    field({ type: 'text', required: true })(
      RawTenantMembership.prototype,
      'memberRole',
    );
    mangleName(RawTenantMembership, 'a');
    smrt()(RawTenantMembership);

    class RawBillingCollection extends SmrtCollection<RawBillingRelationship> {
      static readonly _itemClass = RawBillingRelationship;
    }
    mangleName(RawBillingCollection, 'a');

    expect(
      ObjectRegistry.getClassByConstructor(RawBillingRelationship)
        ?.qualifiedName,
    ).toBe(`${pkg}:BillingRelationship`);
    expect(
      ObjectRegistry.getClassByConstructor(RawTenantMembership)?.qualifiedName,
    ).toBe(`${pkg}:TenantMembership`);
    expect(ObjectRegistry.getClass(`${pkg}:a` as never)).toBeUndefined();

    // Must NOT throw CONFIG_TABLE_NAME_COLLISION on _smrt_billing_relationships_5216!
    const definitions = ObjectRegistry.getAllSchemasAsDefinitions({
      tables: ['_smrt_billing_relationships_5216', 'tenant_memberships_5216'],
    });
    expect(Object.keys(definitions).sort()).toEqual([
      '_smrt_billing_relationships_5216',
      'tenant_memberships_5216',
    ]);

    const db = await getTestDatabase({
      classes: [`${pkg}:BillingRelationship`, `${pkg}:TenantMembership`],
    });
    const coll = await RawBillingCollection.create({ db });
    const row = await coll.create({
      childTenantId: 'tenant-child',
      resellerTenantId: 'tenant-parent',
    });
    await row.save();
    const fetched = await coll.list({});
    expect(fetched).toHaveLength(1);
    expect(fetched[0]?.childTenantId).toBe('tenant-child');
  });

  it('preserves STI discriminators and polymorphic hydration when base and subtypes are mangled to "a"', async () => {
    class RawEvent extends SmrtObject {
      title = '';
    }
    field({ type: 'text' })(RawEvent.prototype, 'title');
    mangleName(RawEvent, 'a');
    smrt({
      name: 'Event5216',
      packageName: '@test/sti5216',
      tableStrategy: 'sti',
    })(RawEvent);

    class RawMeeting extends RawEvent {
      room = '';
    }
    field({ type: 'text' })(RawMeeting.prototype, 'room');
    mangleName(RawMeeting, 'a');
    smrt({
      name: 'Meeting5216',
      packageName: '@test/sti5216',
    })(RawMeeting);

    class RawWebinar extends RawEvent {
      streamUrl = '';
    }
    field({ type: 'text' })(RawWebinar.prototype, 'streamUrl');
    mangleName(RawWebinar, 'a');
    smrt({
      name: 'Webinar5216',
      packageName: '@test/sti5216',
    })(RawWebinar);

    class RawEventCollection extends SmrtCollection<RawEvent> {
      static readonly _itemClass = RawEvent;
    }
    mangleName(RawEventCollection, 'a');
    smrt()(RawEventCollection);

    const db = await getTestDatabase({
      classes: [
        '@test/sti5216:Event5216',
        '@test/sti5216:Meeting5216',
        '@test/sti5216:Webinar5216',
      ],
    });

    const meeting = new RawMeeting({
      db,
      title: 'Board Sync',
      room: 'Conf-A',
    });
    await meeting.initialize();
    await meeting.save();

    const webinar = new RawWebinar({
      db,
      title: 'Launch Live',
      streamUrl: 'https://example.test/live',
    });
    await webinar.initialize();
    await webinar.save();

    const events = await RawEventCollection.create({ db });
    const all = await events.list({});
    expect(all).toHaveLength(2);
    expect(all.some((item) => item instanceof RawMeeting)).toBe(true);
    expect(all.some((item) => item instanceof RawWebinar)).toBe(true);
  });

  it('fails fast with ConfigurationError naming identifier minification when unannotated classes collide on mangled ".name"', () => {
    class FirstUnannotated extends SmrtObject {
      alpha = '';
    }
    class SecondUnannotated extends SmrtObject {
      beta = '';
    }
    mangleName(FirstUnannotated, 'a');
    mangleName(SecondUnannotated, 'a');

    smrt()(FirstUnannotated);

    let caught: unknown;
    try {
      smrt()(SecondUnannotated);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ConfigurationError);
    expect((caught as ConfigurationError).code).toBe(
      'CONFIG_MINIFIED_CLASS_NAME_COLLISION',
    );
    expect((caught as Error).message).toMatch(/identifier minification/i);
    expect((caught as Error).message).toMatch(/keepNames/);
    expect((caught as Error).message).toMatch(/@smrt\(\{ name:/);
  });

  it('names identifier minification when unannotated mangled classes in different packages collide on a derived table claim', () => {
    class PkgOneMangled extends SmrtObject {}
    class PkgTwoMangled extends SmrtObject {}
    mangleName(PkgOneMangled, 'a');
    mangleName(PkgTwoMangled, 'a');

    smrt({ packageName: '@test/pkg-one-5216' })(PkgOneMangled);
    smrt({ packageName: '@test/pkg-two-5216' })(PkgTwoMangled);

    let caught: unknown;
    try {
      ObjectRegistry.getAllSchemasAsDefinitions({ tables: ['as'] });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ConfigurationError);
    expect((caught as ConfigurationError).code).toBe(
      'CONFIG_TABLE_NAME_COLLISION',
    );
    expect((caught as Error).message).toMatch(/identifier minification/i);
    expect((caught as Error).message).toMatch(/keepNames/);
  });
});
