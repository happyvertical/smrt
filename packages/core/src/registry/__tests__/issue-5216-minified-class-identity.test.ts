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
      afterQuery(className, results) {
        beforeQueryNames.push(`after:${className}`);
        return results;
      },
      beforeDelete(_instance, context) {
        beforeQueryNames.push(`delete:${context.className}`);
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
    expect(beforeQueryNames).toContain('after:MinifiedInvoice5216');

    await loadedInvoice?.delete();
    expect(beforeDeleteSpy).toHaveBeenCalledTimes(1);
    expect(beforeQueryNames).toContain('delete:MinifiedInvoice5216');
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

  it('preserves collection exposure caps, _smrt_contexts memory isolation, and semantic search when classes are mangled to "a"', async () => {
    const mockAi = {
      embed: async (texts: string | string[]) => {
        const list = Array.isArray(texts) ? texts : [texts];
        return {
          embeddings: list.map((text) =>
            text.includes('quantum') ? [1, 0, 0] : [0, 1, 0],
          ),
        };
      },
    };

    class RawNote extends SmrtObject {
      body = '';
    }
    field({ type: 'text' })(RawNote.prototype, 'body');
    mangleName(RawNote, 'a');
    smrt({
      name: 'MinifiedNote5216',
      packageName: '@test/mem5216',
      api: { exclude: ['delete'] },
      embeddings: {
        fields: ['body'],
        provider: 'ai',
        autoGenerate: false,
      },
    })(RawNote);

    class RawMemo extends SmrtObject {
      summary = '';
    }
    field({ type: 'text' })(RawMemo.prototype, 'summary');
    mangleName(RawMemo, 'a');
    smrt({
      name: 'MinifiedMemo5216',
      packageName: '@test/mem5216',
    })(RawMemo);

    class RawNoteCollection extends SmrtCollection<RawNote> {
      static readonly _itemClass = RawNote;
    }
    mangleName(RawNoteCollection, 'a');
    smrt({
      name: 'MinifiedNoteCollection5216',
      packageName: '@test/mem5216',
    })(RawNoteCollection);
    ObjectRegistry.register(RawNoteCollection as unknown as typeof SmrtObject, {
      name: 'MinifiedNoteCollection5216',
      packageName: '@test/mem5216',
    });

    class RawMemoCollection extends SmrtCollection<RawMemo> {
      static readonly _itemClass = RawMemo;
    }
    mangleName(RawMemoCollection, 'a');
    smrt({
      name: 'MinifiedMemoCollection5216',
      packageName: '@test/mem5216',
    })(RawMemoCollection);

    // Decorating the collection with its own @smrt({ name }) must NOT rename the item model
    expect(ObjectRegistry.getClassByConstructor(RawNote)?.qualifiedName).toBe(
      '@test/mem5216:MinifiedNote5216',
    );

    // Collection config must inherit/cap item model's api.exclude even when _itemClass.name === 'a'
    const noteCollectionConfig = ObjectRegistry.getConfig(
      '@test/mem5216:MinifiedNoteCollection5216',
    );
    const apiConfig =
      typeof noteCollectionConfig.api === 'object'
        ? noteCollectionConfig.api
        : undefined;
    expect(apiConfig?.exclude).toContain('delete');

    // Passing the collection class name to getTestDatabase resolves schema via getStaticItemClassName -> constructor index
    const db = await getTestDatabase({
      classes: [
        '@test/mem5216:MinifiedNoteCollection5216',
        '@test/mem5216:MinifiedMemo5216',
      ],
    });

    const notes = await RawNoteCollection.create({
      db,
      ai: mockAi as never,
    });
    const memos = await RawMemoCollection.create({
      db,
      ai: mockAi as never,
    });

    // Collection memory (_smrt_contexts) must isolate two collections whose _itemClass.name === 'a'
    await notes.remember({
      scope: 'parser/default',
      key: 'strategy',
      value: 'note-parser',
    });
    await memos.remember({
      scope: 'parser/default',
      key: 'strategy',
      value: 'memo-parser',
    });

    expect(
      await notes.recall({ scope: 'parser/default', key: 'strategy' }),
    ).toBe('note-parser');
    expect(
      await memos.recall({ scope: 'parser/default', key: 'strategy' }),
    ).toBe('memo-parser');
    expect(
      (await notes.recallAll({ scope: 'parser/default' })).get('strategy'),
    ).toBe('note-parser');
    await notes.forget({ scope: 'parser/default', key: 'strategy' });
    expect(
      await notes.recall({ scope: 'parser/default', key: 'strategy' }),
    ).toBeNull();
    expect(
      await memos.recall({ scope: 'parser/default', key: 'strategy' }),
    ).toBe('memo-parser');

    // Embeddings generation + semanticSearch / semanticSearchIds / findSimilar / generateMissingEmbeddings
    const quantumNote = await notes.create({
      body: 'quantum computing breakthroughs',
      ai: mockAi as never,
    });
    await quantumNote.save();
    await quantumNote.generateEmbeddings();

    const gardenNote = await notes.create({
      body: 'organic vegetable gardening',
      ai: mockAi as never,
    });
    await gardenNote.save();
    const batchStats = await notes.generateMissingEmbeddings();
    expect(batchStats.generated).toBeGreaterThanOrEqual(1);

    const searchHits = await notes.semanticSearch('quantum physics', {
      limit: 1,
    });
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0]?.id).toBe(quantumNote.id);

    const idHits = await notes.semanticSearchIds('quantum physics', {
      limit: 1,
    });
    expect(idHits).toHaveLength(1);
    expect(idHits[0]?.id).toBe(quantumNote.id);

    const similar = await notes.findSimilar(quantumNote, {
      limit: 2,
      excludeSelf: false,
    });
    expect(similar[0]?.id).toBe(quantumNote.id);
  });

  it('disambiguates mixed-case minifier identifiers ("aB", "Ab") and prevents HMR field-signature misbinding across sibling tables', () => {
    const pkg = '@test/hmr5216';
    const manifest: SmartObjectManifest = {
      version: '1.0.0',
      timestamp: 0,
      packageName: pkg,
      stampsConstructors: true,
      objects: {
        [`${pkg}:Foo`]: {
          name: 'foo',
          className: 'Foo',
          qualifiedName: `${pkg}:Foo`,
          packageName: pkg,
          collection: 'foos',
          filePath: 'src/foo.ts',
          fields: { sharedField: { type: 'text' } },
          methods: {},
          decoratorConfig: { tableName: 'foos_5216' },
          schema: {
            tableName: 'foos_5216',
            ddl: '',
            columns: { shared_field: { type: 'TEXT' } },
            indexes: [],
            version: '1',
          },
        },
        [`${pkg}:Bar`]: {
          name: 'bar',
          className: 'Bar',
          qualifiedName: `${pkg}:Bar`,
          packageName: pkg,
          collection: 'bars',
          filePath: 'src/bar.ts',
          fields: { sharedField: { type: 'text' } },
          methods: {},
          decoratorConfig: {},
          schema: {
            tableName: 'bars_5216',
            ddl: '',
            columns: { shared_field: { type: 'TEXT' } },
            indexes: [],
            version: '1',
          },
        },
      },
    };

    ObjectRegistry.registerPackageManifest(manifest);

    // 1. Mixed-case minifier identifier "aB" with explicit tableName resolves to Foo
    class InitialFoo extends SmrtObject {
      static __smrtPackage__ = pkg;
      sharedField = '';
    }
    field({ type: 'text' })(InitialFoo.prototype, 'sharedField');
    mangleName(InitialFoo, 'aB');
    smrt({ tableName: 'foos_5216' })(InitialFoo);

    expect(
      ObjectRegistry.getClassByConstructor(InitialFoo)?.qualifiedName,
    ).toBe(`${pkg}:Foo`);

    // 2. HMR reload of Foo (fresh constructor mangled to "Ab" with tableName: 'foos_5216')
    // while Bar (same sharedField, unclaimed stub) is still in the package manifest:
    // must resolve to Foo and NEVER fall through to field-signature matching onto Bar!
    class ReloadedFoo extends SmrtObject {
      static __smrtPackage__ = pkg;
      sharedField = '';
    }
    field({ type: 'text' })(ReloadedFoo.prototype, 'sharedField');
    mangleName(ReloadedFoo, 'Ab');
    smrt({ tableName: 'foos_5216' })(ReloadedFoo);

    expect(
      ObjectRegistry.getClassByConstructor(ReloadedFoo)?.qualifiedName,
    ).toBe(`${pkg}:Foo`);
    // Bar must remain untouched (still a manifest stub, not hijacked by ReloadedFoo)
    expect(
      (
        ObjectRegistry.getClass(`${pkg}:Bar`)?.constructor as {
          _isManifestStub?: boolean;
        }
      )?._isManifestStub,
    ).toBe(true);

    // 3. A constructor with an explicit unmatched tableName must never bind to Bar via sharedField
    class UnmatchedTable extends SmrtObject {
      static __smrtPackage__ = pkg;
      sharedField = '';
    }
    field({ type: 'text' })(UnmatchedTable.prototype, 'sharedField');
    mangleName(UnmatchedTable, 'aC');
    smrt({ tableName: 'unrelated_table_5216' })(UnmatchedTable);

    expect(
      ObjectRegistry.getClassByConstructor(UnmatchedTable)?.qualifiedName,
    ).not.toBe(`${pkg}:Bar`);
    expect(
      (
        ObjectRegistry.getClass(`${pkg}:Bar`)?.constructor as {
          _isManifestStub?: boolean;
        }
      )?._isManifestStub,
    ).toBe(true);
  });

  it('never uses unclaimed stub status as an STI shared-table tie-breaker or binds omitted tableName to explicit-table manifest entries', () => {
    // 1. Two STI siblings sharing table + field signature: reloading minified StiFoo
    // while StiBar is still a stub must NOT tie-break onto StiBar.
    const stiPkg = '@test/stihmr5216';
    ObjectRegistry.registerPackageManifest({
      version: '1.0.0',
      timestamp: 0,
      packageName: stiPkg,
      stampsConstructors: true,
      objects: {
        [`${stiPkg}:StiBase`]: {
          name: 'stibase',
          className: 'StiBase',
          qualifiedName: `${stiPkg}:StiBase`,
          packageName: stiPkg,
          collection: 'stibases',
          filePath: 'src/base.ts',
          fields: {},
          methods: {},
          decoratorConfig: {
            tableStrategy: 'sti',
            tableName: 'sti_shared_5216',
          },
          schema: {
            tableName: 'sti_shared_5216',
            ddl: '',
            columns: {},
            indexes: [],
            version: '1',
          },
        },
        [`${stiPkg}:StiFoo`]: {
          name: 'stifoo',
          className: 'StiFoo',
          qualifiedName: `${stiPkg}:StiFoo`,
          packageName: stiPkg,
          collection: 'stifoos',
          filePath: 'src/foo.ts',
          extends: 'StiBase',
          extendsQualified: `${stiPkg}:StiBase`,
          fields: { sharedField: { type: 'text' } },
          methods: {},
          decoratorConfig: {},
          schema: {
            tableName: 'sti_shared_5216',
            ddl: '',
            columns: { shared_field: { type: 'TEXT' } },
            indexes: [],
            version: '1',
          },
        },
        [`${stiPkg}:StiBar`]: {
          name: 'stibar',
          className: 'StiBar',
          qualifiedName: `${stiPkg}:StiBar`,
          packageName: stiPkg,
          collection: 'stibars',
          filePath: 'src/bar.ts',
          extends: 'StiBase',
          extendsQualified: `${stiPkg}:StiBase`,
          fields: { sharedField: { type: 'text' } },
          methods: {},
          decoratorConfig: {},
          schema: {
            tableName: 'sti_shared_5216',
            ddl: '',
            columns: { shared_field: { type: 'TEXT' } },
            indexes: [],
            version: '1',
          },
        },
      },
    });

    class LiveStiBase extends SmrtObject {
      static __smrtPackage__ = stiPkg;
    }
    mangleName(LiveStiBase, 'a');
    smrt({
      name: 'StiBase',
      tableStrategy: 'sti',
      tableName: 'sti_shared_5216',
    })(LiveStiBase);

    class LiveStiFoo extends LiveStiBase {
      static __smrtPackage__ = stiPkg;
      sharedField = '';
    }
    field({ type: 'text' })(LiveStiFoo.prototype, 'sharedField');
    mangleName(LiveStiFoo, 'b');
    smrt({ name: 'StiFoo' })(LiveStiFoo);

    class AmbiguousReloadedStiChild extends LiveStiBase {
      static __smrtPackage__ = stiPkg;
      sharedField = '';
    }
    field({ type: 'text' })(AmbiguousReloadedStiChild.prototype, 'sharedField');
    mangleName(AmbiguousReloadedStiChild, 'c');
    smrt()(AmbiguousReloadedStiChild);

    // Must NOT hijack unclaimed StiBar via claim-status tie-breaking
    expect(
      ObjectRegistry.getClassByConstructor(AmbiguousReloadedStiChild)
        ?.qualifiedName,
    ).not.toBe(`${stiPkg}:StiBar`);
    expect(
      (
        ObjectRegistry.getClass(`${stiPkg}:StiBar`)?.constructor as {
          _isManifestStub?: boolean;
        }
      )?._isManifestStub,
    ).toBe(true);

    // 2. Package whose only manifest model declares an explicit decoratorConfig.tableName:
    // a minified constructor omitting runtime tableName must NOT bind to it.
    const explicitOnlyPkg = '@test/explicitonly5216';
    ObjectRegistry.registerPackageManifest({
      version: '1.0.0',
      timestamp: 0,
      packageName: explicitOnlyPkg,
      stampsConstructors: true,
      objects: {
        [`${explicitOnlyPkg}:ExplicitOnlyModel`]: {
          name: 'explicitonlymodel',
          className: 'ExplicitOnlyModel',
          qualifiedName: `${explicitOnlyPkg}:ExplicitOnlyModel`,
          packageName: explicitOnlyPkg,
          collection: 'explicitonlymodels',
          filePath: 'src/explicit.ts',
          fields: { code: { type: 'text' } },
          methods: {},
          decoratorConfig: { tableName: 'custom_explicit_5216' },
          schema: {
            tableName: 'custom_explicit_5216',
            ddl: '',
            columns: { code: { type: 'TEXT' } },
            indexes: [],
            version: '1',
          },
        },
      },
    });

    class OmittedTableCtor extends SmrtObject {
      static __smrtPackage__ = explicitOnlyPkg;
      code = '';
    }
    field({ type: 'text' })(OmittedTableCtor.prototype, 'code');
    mangleName(OmittedTableCtor, 'a');
    smrt()(OmittedTableCtor);

    expect(
      ObjectRegistry.getClassByConstructor(OmittedTableCtor)?.qualifiedName,
    ).not.toBe(`${explicitOnlyPkg}:ExplicitOnlyModel`);
    expect(
      (
        ObjectRegistry.getClass(`${explicitOnlyPkg}:ExplicitOnlyModel`)
          ?.constructor as {
          _isManifestStub?: boolean;
        }
      )?._isManifestStub,
    ).toBe(true);
  });

  it('preserves collection exposure caps and instantiation when a minified base model is replaced via replaceParent: true', async () => {
    class BaseCustomer extends SmrtObject {
      email = '';
    }
    field({ type: 'text' })(BaseCustomer.prototype, 'email');
    mangleName(BaseCustomer, 'a');
    smrt({
      name: 'Customer5216',
      packageName: '@test/pkg5216',
    })(BaseCustomer);

    class BaseCustomerCollection extends SmrtCollection<BaseCustomer> {
      static readonly _itemClass = BaseCustomer;
    }
    mangleName(BaseCustomerCollection, 'a');
    smrt({
      name: 'CustomerCollection5216',
      packageName: '@test/pkg5216',
    })(BaseCustomerCollection);
    ObjectRegistry.register(
      BaseCustomerCollection as unknown as typeof SmrtObject,
      {
        name: 'CustomerCollection5216',
        packageName: '@test/pkg5216',
      },
    );

    class AppCustomer extends BaseCustomer {
      loyaltyTier = 'gold';
    }
    field({ type: 'text' })(AppCustomer.prototype, 'loyaltyTier');
    mangleName(AppCustomer, 'b');
    smrt({
      name: 'Customer5216',
      packageName: '@test/app5216',
      replaceParent: true,
      api: { exclude: ['delete'] },
    })(AppCustomer);

    // Base collection's getConfig must resolve the replacing AppCustomer even when BaseCustomer.name === 'a'
    const collectionConfig = ObjectRegistry.getConfig(
      '@test/pkg5216:CustomerCollection5216',
    );
    const apiConfig =
      typeof collectionConfig.api === 'object'
        ? collectionConfig.api
        : undefined;
    expect(apiConfig?.exclude).toContain('delete');

    const db = await getTestDatabase({
      classes: ['@test/pkg5216:CustomerCollection5216'],
    });
    const customers = await BaseCustomerCollection.create({ db });
    const created = await customers.create({
      email: 'alice@example.test',
    } as never);
    expect(created).toBeInstanceOf(AppCustomer);
  });
});
