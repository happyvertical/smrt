import { describe, expect, it } from 'vitest';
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
import { getTestDatabase } from '../testing';

@smrt({ tableStrategy: 'sti' })
class HydrationBaseModel extends SmrtObject {
  @field({ type: 'text' })
  title: string = 'default-title';
  count: number = 10;
  ratio: number = 0.5;
  enabled: boolean = true;
  @field({ type: 'integer', nullable: true })
  nullableCount: number | null = 42;
  tags: string[] = [];
  config: Record<string, unknown> = {};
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
  metadata: string = '';

  constructor(
    options: {
      name?: string;
      metadata?: Record<string, unknown> | string;
      [key: string]: unknown;
    } = {},
  ) {
    super(options);
    if (options.metadata !== undefined) {
      this.metadata = customMetadataJson.serialize(options.metadata);
    }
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
    const inputTags = ['alpha', 'beta'];
    const inputConfig = { nested: 1 };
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

    // Arrays and plain objects must be shallow-cloned (no shared reference aliasing)
    expect(instance.tags).toEqual(['alpha', 'beta']);
    expect(instance.tags).not.toBe(inputTags);
    expect(instance.config).toEqual({ nested: 1 });
    expect(instance.config).not.toBe(inputConfig);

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
      childNote: 'Stored in meta',
      extraFlag: true,
    })) as HydrationStiChildModel;

    expect(created.title).toBe('Persisted Child');
    expect(created.count).toBe(3);
    expect(created.childNote).toBe('Stored in meta');
    expect(created.extraFlag).toBe(true);

    const loaded = (await collection.get(
      String(created.id),
    )) as HydrationStiChildModel;
    expect(loaded).toBeInstanceOf(HydrationStiChildModel);
    expect(loaded.title).toBe('Persisted Child');
    expect(loaded.count).toBe(3);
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

  it('preserves custom constructor normalizations across both new Model() and collection.create()', async () => {
    const direct = new CustomNormalizedModel({
      name: 'Direct',
      metadata: { score: 12, nested: true },
    });
    expect(direct.name).toBe('Direct');
    expect(direct.metadata).toBe('{"score":12,"nested":true}');
    expect(direct.getMetadata()).toEqual({ score: 12, nested: true });

    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['CustomNormalizedModel'],
    });
    const collection = await CustomNormalizedCollection.create({ db });
    const saved = await collection.create({
      name: 'ViaCollection',
      metadata: { stage: 'finals' } as unknown as string,
    });
    expect(saved.name).toBe('ViaCollection');
    expect(saved.metadata).toBe('{"stage":"finals"}');
    expect(saved.getMetadata()).toEqual({ stage: 'finals' });

    const reloaded = await collection.get(String(saved.id));
    expect(reloaded?.getMetadata()).toEqual({ stage: 'finals' });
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
