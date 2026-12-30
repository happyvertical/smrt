import { describe, expect, it, vi } from 'vitest';
import {
  createGuardedJsonField,
  field,
  guardedJsonArray,
  guardedJsonRecord,
  isJsonArray,
  isJsonRecord,
  type Meta,
  meta,
  ObjectRegistry,
  parseGuardedJson,
  SmrtCollection,
  SmrtObject,
  serializeGuardedJson,
  smrt,
  ValidationError,
} from '../index';
import { buildItemOptions } from '../service-options';
import { getTestDatabase } from '../testing';

@smrt({ tableStrategy: 'sti' })
class HydrationBaseModel extends SmrtObject {
  @field({ type: 'text' })
  title: string = 'default-title';
  @field({ type: 'integer' })
  count: number = 10;
  @field({ type: 'decimal' })
  ratio: number = 0.5;
  @field({ type: 'boolean' })
  enabled: boolean = true;
  @field({ type: 'integer', nullable: true })
  nullableCount: number | null = 42;
  @field({ type: 'json' })
  tags: Array<string | { id: number }> = [{ id: 1 }];
  @field({ type: 'json' })
  config: Record<string, unknown> = { nested: { value: 1 } };
  @field({ type: 'datetime' })
  publishedAt: Date = new Date('2020-01-01T00:00:00.000Z');
  private _upperLabel = '';

  get label(): string {
    return this._upperLabel;
  }

  set label(val: string) {
    this._upperLabel = val.toUpperCase();
  }

  get readOnlyComputed(): string {
    return `${this.title}:${this.count}`;
  }
}

@smrt()
class HydrationStiChildModel extends HydrationBaseModel {
  @field({ type: 'integer' })
  override count: number = 99;
  @meta()
  childNote: Meta<string> = 'child-default';
  @meta()
  extraFlag: Meta<boolean> = false;
}

class HydrationBaseCollection extends SmrtCollection<HydrationBaseModel> {
  static readonly _itemClass = HydrationBaseModel;
}

const customMetadataJson = guardedJsonRecord({ fieldName: 'metadata' });

@smrt()
class CustomNormalizedModel extends SmrtObject {
  @field({ type: 'text' })
  name: string = '';
  @field({ type: 'text' })
  derivedNameSlug: string = '';
  @field({ type: 'text' })
  metadata: string = '';
  @field({ type: 'text', nullable: true })
  placeId: string | null = null;
  @field({ type: 'integer' })
  clampedScore: number = 0;
  @field({ type: 'integer' })
  unconditionalScore: number = 0;
  @field({ type: 'boolean' })
  strictClamp: boolean = false;
  protected references: string[] = ['internal-sentinel'];

  constructor(
    options: {
      name?: string;
      metadata?: Record<string, unknown> | string;
      placeId?: string | null;
      clampedScore?: number;
      unconditionalScore?: number;
      strictClamp?: boolean;
      [key: string]: unknown;
    } = {},
  ) {
    super(options);
    // Unconditional normalization (`score = 0` + `Math.max(0, options.x ?? 0)`):
    this.unconditionalScore = Math.max(0, options.unconditionalScore ?? 0);
    // Reads `options.name` to derive `derivedNameSlug` WITHOUT assigning
    // `this.name`; framework hydration must still set `this.name`!
    if (typeof options.name === 'string' && options.name.length > 0) {
      this.derivedNameSlug = options.name.toLowerCase().replace(/\s+/g, '-');
    }
    if (options.metadata !== undefined) {
      this.metadata = customMetadataJson.serialize(options.metadata);
    }
    if (options.placeId !== undefined) {
      this.placeId = options.placeId || null;
    }
    if (options.strictClamp && options.clampedScore !== undefined) {
      this.clampedScore = Math.max(0, options.clampedScore);
    }
  }

  getReferencesSnapshot(): string[] {
    return this.references;
  }

  getMetadata(): Record<string, unknown> {
    return customMetadataJson.parse(this.metadata);
  }
}

class CustomNormalizedCollection extends SmrtCollection<CustomNormalizedModel> {
  static readonly _itemClass = CustomNormalizedModel;
}

describe('Issue #6626 — @smrt() constructor option hydration & guarded JSON helper', () => {
  it('preserves defined constructor options synchronously across ES2022 field initializers without manual copying', () => {
    const inputTags = ['alpha', { id: 99 }];
    const inputConfig = { nested: { value: 2 } };
    const customDate = new Date('2025-06-15T12:00:00.000Z');

    const instance = new HydrationBaseModel({
      title: '',
      count: 0,
      ratio: 0.0,
      enabled: false,
      nullableCount: null,
      tags: inputTags,
      config: inputConfig,
      publishedAt: customDate,
      label: 'hello',
    });

    // Falsy and null option values must override non-falsy defaults
    expect(instance.title).toBe('');
    expect(instance.count).toBe(0);
    expect(instance.ratio).toBe(0);
    expect(instance.enabled).toBe(false);
    expect(instance.nullableCount).toBeNull();
    expect(instance.publishedAt).toBe(customDate);
    expect(instance.label).toBe('HELLO');

    // Arrays and nested plain objects must override nested defaults and deep-clone
    expect(instance.tags).toEqual(['alpha', { id: 99 }]);
    expect(instance.tags).not.toBe(inputTags);
    expect(instance.config).toEqual({ nested: { value: 2 } });
    expect(instance.config).not.toBe(inputConfig);
    expect((instance.config as { nested: object }).nested).not.toBe(
      inputConfig.nested,
    );

    // Instance identity and registry lookup stay intact
    expect(instance).toBeInstanceOf(HydrationBaseModel);
    expect(instance).toBeInstanceOf(SmrtObject);
    expect(instance.constructor).toBe(HydrationBaseModel);
    expect(ObjectRegistry.getClassByConstructor(HydrationBaseModel)?.name).toBe(
      'HydrationBaseModel',
    );
  });

  it('keeps class defaults when options keys are undefined or omitted', () => {
    const instance = new HydrationBaseModel({
      title: undefined,
      count: undefined,
    });
    expect(instance.title).toBe('default-title');
    expect(instance.count).toBe(10);
    expect(instance.enabled).toBe(true);
    expect(instance.nullableCount).toBe(42);
  });

  it('works across multi-level / STI inheritance chains on both direct construction and collection.create()', async () => {
    const directChild = new HydrationStiChildModel({
      title: 'Inherited Title',
      count: 7,
      childNote: 'Custom STI Note',
      extraFlag: true,
    });
    expect(directChild.title).toBe('Inherited Title');
    expect(directChild.count).toBe(7);
    expect(directChild.childNote).toBe('Custom STI Note');
    expect(directChild.extraFlag).toBe(true);
    expect(directChild).toBeInstanceOf(HydrationStiChildModel);
    expect(directChild).toBeInstanceOf(HydrationBaseModel);

    const defaultChild = new HydrationStiChildModel({});
    expect(defaultChild.count).toBe(99);
    expect(defaultChild.childNote).toBe('child-default');

    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['HydrationBaseModel', 'HydrationStiChildModel'],
    });
    const collection = await HydrationBaseCollection.create({ db });
    const created = (await collection.create({
      _meta_type:
        ObjectRegistry.getClassByConstructor(HydrationStiChildModel)
          ?.qualifiedName ?? 'HydrationStiChildModel',
      title: 'Persisted Child',
      count: 3,
      config: { nested: { value: 2 } },
      tags: [{ id: 7 }],
      childNote: 'Stored in meta',
      extraFlag: true,
    })) as HydrationStiChildModel;

    expect(created.title).toBe('Persisted Child');
    expect(created.count).toBe(3);
    expect(created.config).toEqual({ nested: { value: 2 } });
    expect(created.tags).toEqual([{ id: 7 }]);
    expect(created.childNote).toBe('Stored in meta');
    expect(created.extraFlag).toBe(true);

    const loaded = (await collection.get(
      String(created.id),
    )) as HydrationStiChildModel;
    expect(loaded).toBeInstanceOf(HydrationStiChildModel);
    expect(loaded.title).toBe('Persisted Child');
    expect(loaded.count).toBe(3);
    expect(loaded.config).toEqual({ nested: { value: 2 } });
    expect(loaded.tags).toEqual([{ id: 7 }]);
    expect(loaded.childNote).toBe('Stored in meta');
    expect(loaded.extraFlag).toBe(true);
  });

  it('prevents unguarded prototype, service, or arbitrary unknown property injection', async () => {
    const payload = JSON.parse(
      '{"title":"Safe","evilInjected":"nope","_persisted":true,"__proto__":{"polluted":true},"constructor":"bad","readOnlyComputed":"override"}',
    );
    const instance = new HydrationBaseModel(payload);

    expect(instance.title).toBe('Safe');
    expect('evilInjected' in instance).toBe(false);
    expect(instance.isPersisted).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(instance.constructor).toBe(HydrationBaseModel);
    expect(instance.readOnlyComputed).toBe('Safe:10');

    await instance.initialize();
    expect('evilInjected' in instance).toBe(false);
    expect(instance.isPersisted).toBe(false);
  });

  it('preserves custom constructor normalizations (including normalizations to field defaults) and protects undecorated internal state', async () => {
    const direct = new CustomNormalizedModel({
      name: 'Direct Name',
      metadata: { score: 12, nested: true },
      placeId: '',
      strictClamp: true,
      clampedScore: -15,
      unconditionalScore: -5,
      references: 'corrupt-injection',
    });
    expect(direct.name).toBe('Direct Name');
    expect(direct.derivedNameSlug).toBe('direct-name');
    expect(direct.metadata).toBe('{"score":12,"nested":true}');
    expect(direct.getMetadata()).toEqual({ score: 12, nested: true });
    expect(direct.placeId).toBeNull();
    expect(direct.clampedScore).toBe(0);
    expect(direct.unconditionalScore).toBe(0);
    expect(direct.getReferencesSnapshot()).toEqual(['internal-sentinel']);

    const unclamped = new CustomNormalizedModel({
      name: 'Raw Negative',
      strictClamp: false,
      clampedScore: -9,
    });
    expect(unclamped.name).toBe('Raw Negative');
    expect(unclamped.derivedNameSlug).toBe('raw-negative');
    expect(unclamped.clampedScore).toBe(-9);

    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['CustomNormalizedModel'],
    });
    const collection = await CustomNormalizedCollection.create({ db });
    const saved = await collection.create({
      name: 'Via Collection',
      metadata: { stage: 'finals' } as unknown as string,
      placeId: '',
      strictClamp: true,
      clampedScore: -5,
      unconditionalScore: -8,
      references: 'corrupt-via-collection',
    } as Record<string, unknown>);
    expect(saved.name).toBe('Via Collection');
    expect(saved.derivedNameSlug).toBe('via-collection');
    expect(saved.metadata).toBe('{"stage":"finals"}');
    expect(saved.getMetadata()).toEqual({ stage: 'finals' });
    expect(saved.placeId).toBeNull();
    expect(saved.clampedScore).toBe(0);
    expect(saved.unconditionalScore).toBe(0);
    expect(saved.getReferencesSnapshot()).toEqual(['internal-sentinel']);

    const reloaded = await collection.get(String(saved.id));
    expect(reloaded?.getMetadata()).toEqual({ stage: 'finals' });
    expect(reloaded?.placeId).toBeNull();
    expect(reloaded?.clampedScore).toBe(0);
  });

  it('preserves exact constructor identity for imperative smrt(cfg)(Ctor) calls while unwrapping @smrt() proxies cleanly', () => {
    @smrt({ packageName: '@fixture/p21-base', tableName: 'p21_identity_items' })
    class DecoratedParent extends SmrtObject {
      @field({ type: 'text' })
      label: string = '';
    }

    class ImperativeReplacement extends DecoratedParent {}
    smrt({
      packageName: '@fixture/p21-app',
      name: 'DecoratedParent',
      replaceParent: true,
    })(ImperativeReplacement);

    const instance = new ImperativeReplacement({ label: 'replaced' });
    expect(instance.constructor).toBe(ImperativeReplacement);
    expect(instance.label).toBe('replaced');
  });

  it('hydrates Date fields across vi.setSystemTime MockDate vs cached NativeDate probe defaults', async () => {
    @smrt()
    class ExpiringGrantModel extends SmrtObject {
      @field({ type: 'text' })
      tokenHash: string = '';
      @field({ type: 'datetime' })
      expiresAt: Date = new Date();
    }

    class ExpiringGrantCollection extends SmrtCollection<ExpiringGrantModel> {
      static readonly _itemClass = ExpiringGrantModel;
    }

    // Warm the constructor default probe while real Date is active.
    const initial = new ExpiringGrantModel({ tokenHash: 'warm' });
    expect(initial.expiresAt).toBeInstanceOf(Date);

    const baseTime = new Date('2026-06-01T00:00:00.000Z').getTime();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(baseTime + 590_000);
      const pastExpiry = new Date(baseTime + 300_000);
      const futureExpiry = new Date(baseTime + 600_000);

      const directPast = new ExpiringGrantModel({
        tokenHash: 'past-direct',
        expiresAt: pastExpiry,
      });
      expect(directPast.expiresAt.getTime()).toBe(pastExpiry.getTime());

      const db = await getTestDatabase({
        type: 'sqlite',
        url: ':memory:',
        classes: ['ExpiringGrantModel'],
      });
      const grants = await ExpiringGrantCollection.create({ db });
      const created = await grants.create({
        tokenHash: 'future-persisted',
        expiresAt: futureExpiry,
      });
      expect(created.expiresAt.getTime()).toBe(futureExpiry.getTime());

      const reloaded = await grants.get(String(created.id));
      expect(reloaded?.expiresAt.getTime()).toBe(futureExpiry.getTime());
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves SMRT_ROW_VALUES for service-named fields even when a constructor inspects options.<service> under native class-field semantics', async () => {
    @smrt()
    class ServiceNamedFieldModel extends SmrtObject {
      @field({ type: 'text' })
      metrics: string = '[]';

      constructor(options: Record<string, unknown> = {}) {
        super(options);
        // Simulate ES2022 `useDefineForClassFields: true` (`CreateDataProperty`)
        // overwriting the base constructor's write-tracking accessor before
        // the subclass constructor body executes.
        Object.defineProperty(this, 'metrics', {
          value: '[]',
          writable: true,
          enumerable: true,
          configurable: true,
        });
        if (typeof options.metrics === 'string') {
          this.metrics = options.metrics;
        }
      }
    }

    const serviceConfig = { enabled: true };
    const explicit = JSON.stringify([{ name: 'sessions' }]);
    const { options } = buildItemOptions(
      { metrics: explicit },
      { _skipLoad: true },
      {
        db: undefined,
        ai: undefined,
        decisions: undefined,
        metrics: serviceConfig,
      },
    );

    const instance = new ServiceNamedFieldModel(options);
    expect(instance.metrics).toBe(explicit);
    expect(instance.options.metrics).toBe(serviceConfig);

    await instance.initialize();
    expect(instance.metrics).toBe(explicit);
    expect(instance.options.metrics).toBe(serviceConfig);
  });

  it('lets authoritative DB hydration overwrite legacy constructor empty-string fallbacks with stored null', async () => {
    @smrt()
    class LegacyFallbackHydrationModel extends SmrtObject {
      @field({ type: 'text', nullable: true })
      promotedAssetId: string | null = '';

      constructor(options: { promotedAssetId?: string | null } = {}) {
        super(options);
        if (options.promotedAssetId !== undefined) {
          this.promotedAssetId = options.promotedAssetId || '';
        }
      }
    }

    class LegacyFallbackHydrationCollection extends SmrtCollection<LegacyFallbackHydrationModel> {
      static readonly _itemClass = LegacyFallbackHydrationModel;
    }

    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['LegacyFallbackHydrationModel'],
    });
    const collection = await LegacyFallbackHydrationCollection.create({ db });
    const created = await collection.create({ promotedAssetId: null });
    expect(created.promotedAssetId).toBe('');

    // Simulate a nullable SQLite/Postgres column stored as NULL (such as an
    // unset @foreignKey or @crossPackageRef) hydrated via collection.list().
    await db.query(
      `UPDATE ${collection.tableName} SET promoted_asset_id = NULL WHERE id = ?`,
      [created.id],
    );

    const listed = await collection.list({});
    expect(listed).toHaveLength(1);
    expect(listed[0].promotedAssetId).toBeNull();
  });

  it('preserves caller-supplied STI discriminator field when parent copies options and child overrides the field initializer', () => {
    @smrt({ tableStrategy: 'sti' })
    class StiParentContract extends SmrtObject {
      @field({ type: 'text' })
      contractType: string = 'order';

      constructor(options: { contractType?: string } = {}) {
        super(options);
        if (options.contractType !== undefined) {
          this.contractType = options.contractType;
        }
      }
    }

    @smrt()
    class StiChildOrder extends StiParentContract {
      override contractType: string = 'order';

      constructor(options: { contractType?: string } = {}) {
        super(options);
        // Simulate ES2022 `useDefineForClassFields: true` subclass field
        // initialization running after `super(options)` copied `options.contractType`.
        Object.defineProperty(this, 'contractType', {
          value: 'order',
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }

    const asEstimate = new StiChildOrder({ contractType: 'estimate' });
    expect(asEstimate.contractType).toBe('estimate');
  });

  describe('guarded JSON field helpers', () => {
    it('validates record shapes and isolates fallback mutations', () => {
      const helper = guardedJsonRecord<{ count: number }>({
        fallback: { count: 0 },
        guard: (v): v is { count: number } => typeof v.count === 'number',
        fieldName: 'stats',
      });

      const firstFallback = helper.parse('');
      firstFallback.count = 999;
      expect(helper.parse('')).toEqual({ count: 0 });
      expect(helper.parse('not-json')).toEqual({ count: 0 });
      expect(helper.parse('null')).toEqual({ count: 0 });
      expect(helper.parse('[1, 2, 3]')).toEqual({ count: 0 });
      expect(helper.parse('"string"')).toEqual({ count: 0 });
      expect(helper.parse('{"count":"wrong"}')).toEqual({ count: 0 });
      expect(helper.parse('{"count":7}')).toEqual({ count: 7 });

      expect(helper.serialize({ count: 4 })).toBe('{"count":4}');
      expect(helper.serialize('{"count":9}')).toBe('{"count":9}');
      expect(() =>
        helper.serialize('[1,2]' as unknown as { count: number }),
      ).toThrow(ValidationError);
      expect(() =>
        helper.serialize('{bad' as unknown as { count: number }),
      ).toThrow(ValidationError);
      expect(() =>
        helper.serialize(null as unknown as { count: number }),
      ).toThrow(ValidationError);

      // Legitimate JSON keys named 'constructor' or 'prototype' must round-trip
      // as safe own data properties without loss while '__proto__' is stripped.
      const anyRecord = guardedJsonRecord({ fieldName: 'metadata' });
      const parsedSpecial = anyRecord.parse(
        '{"constructor":"Acme Builder","prototype":{"v":2},"__proto__":{"polluted":true},"keep":1}',
      );
      expect(Object.hasOwn(parsedSpecial, 'constructor')).toBe(true);
      expect(parsedSpecial.constructor).toBe('Acme Builder');
      expect(parsedSpecial.prototype).toEqual({ v: 2 });
      expect(Object.hasOwn(parsedSpecial, '__proto__')).toBe(false);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      const hostObj = { metadata: anyRecord.serialize(parsedSpecial) };
      anyRecord.update(hostObj, 'metadata', (prev) => ({ ...prev, extra: 42 }));
      const roundTripped = anyRecord.parse(hostObj.metadata);
      expect(roundTripped.constructor).toBe('Acme Builder');
      expect(roundTripped.prototype).toEqual({ v: 2 });
      expect(roundTripped.extra).toBe(42);
    });

    it('validates array shapes with optional element guards and supports instance read/write/update', () => {
      const tagsField = guardedJsonArray<string>({
        itemGuard: (item): item is string => typeof item === 'string',
        fieldName: 'tagsJson',
      });

      expect(isJsonRecord({ a: 1 })).toBe(true);
      expect(isJsonRecord(null)).toBe(false);
      expect(isJsonRecord([1])).toBe(false);
      expect(
        isJsonArray<number>((x): x is number => typeof x === 'number')([1, 2]),
      ).toBe(true);
      expect(
        isJsonArray<number>((x): x is number => typeof x === 'number')([
          1,
          '2',
        ]),
      ).toBe(false);

      const host = { tagsJson: '' };
      expect(tagsField.read(host, 'tagsJson')).toEqual([]);
      tagsField.write(host, 'tagsJson', ['news', 'featured']);
      expect(host.tagsJson).toBe('["news","featured"]');
      tagsField.update(host, 'tagsJson', (prev) => [...prev, 'pinned']);
      expect(tagsField.read(host, 'tagsJson')).toEqual([
        'news',
        'featured',
        'pinned',
      ]);

      host.tagsJson = '{"not":"an-array"}';
      expect(tagsField.read(host, 'tagsJson')).toEqual([]);
      expect(() => tagsField.write(host, 'tagsJson', '[1, 2]')).toThrow(
        ValidationError,
      );

      // Fallback-on-invalid serialization option
      const lenient = createGuardedJsonField<number[]>({
        fallback: [0],
        guard: isJsonArray((x): x is number => typeof x === 'number'),
        onInvalid: 'fallback',
      });
      expect(parseGuardedJson('invalid', { fallback: [1] })).toEqual([1]);
      expect(
        serializeGuardedJson('invalid', {
          fallback: [0],
          guard: isJsonArray((x): x is number => typeof x === 'number'),
          onInvalid: 'fallback',
        }),
      ).toBe('[0]');
      expect(lenient.serialize('{"bad":true}')).toBe('[0]');
    });
  });
});
