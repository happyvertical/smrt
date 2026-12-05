import { describe, expect, it } from 'vitest';
import { field } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import type { RegisteredField } from '../registry/types.js';
import { ObjectRegistry, smrt } from '../registry.js';

@smrt()
class I18nPresentationParent extends SmrtObject {
  @field({
    type: 'text',
    default: 'untitled',
    description: 'Choose a title',
    descriptionKey: 'fixture.title.help',
    labelKey: 'fixture.title.label',
    sensitive: true,
    readonly: true,
    readPermission: 'titles.read',
  })
  title = '';
}

@smrt()
class I18nPresentationChild extends I18nPresentationParent {}

@smrt()
class I18nPresentationCleared extends I18nPresentationParent {
  @field({ description: null, descriptionKey: null, labelKey: null })
  override title = '';
}

function registerManifestField(name: string, definition: RegisteredField) {
  ObjectRegistry.registerFromManifest(name, {
    name: name.toLowerCase(),
    className: name,
    filePath: '',
    collection: '',
    decoratorConfig: {},
    fields: { title: definition },
    methods: {},
  });
}

const hints = {
  description: 'Choose a title',
  descriptionKey: 'fixture.title.help',
  labelKey: 'fixture.title.label',
};

describe('public registry field presentation normalization', () => {
  it('exposes own and inherited decorator hints without changing field semantics', async () => {
    expect(I18nPresentationChild.prototype).toBeInstanceOf(
      I18nPresentationParent,
    );
    for (const name of ['I18nPresentationParent', 'I18nPresentationChild']) {
      const fields = await ObjectRegistry.getAllFields(name);
      expect(fields.get('title')).toMatchObject(hints);
      expect(fields.get('title')).toMatchObject({
        type: 'text',
        _meta: {
          ...hints,
          default: 'untitled',
          sensitive: true,
          readonly: true,
          readPermission: 'titles.read',
        },
      });
    }
  });

  it('preserves explicit child clearing and the original parent metadata', async () => {
    expect(I18nPresentationCleared.prototype).toBeInstanceOf(
      I18nPresentationParent,
    );
    const cleared = (
      await ObjectRegistry.getAllFields('I18nPresentationCleared')
    ).get('title');
    expect(cleared?.description).toBeUndefined();
    expect(cleared?.descriptionKey).toBeNull();
    expect(cleared?.labelKey).toBeNull();
    expect(
      (await ObjectRegistry.getAllFields('I18nPresentationParent')).get(
        'title',
      ),
    ).toMatchObject(hints);
    const original = ObjectRegistry.getClass(
      'I18nPresentationParent',
    )?.fields.get('title');
    expect(original?._meta).toMatchObject(hints);
    expect(original?.descriptionKey).toBeUndefined();
    const first = (
      await ObjectRegistry.getAllFields('I18nPresentationParent')
    ).get('title');
    const second = (
      await ObjectRegistry.getAllFields('I18nPresentationParent')
    ).get('title');
    expect(first).not.toBe(original);
    expect(second).not.toBe(first);
    expect(second).toEqual(first);
  });

  // Robustness fixtures deliberately seed typed public registry records. Normal
  // registration canonicalizes hints into _meta before this read boundary.
  async function readSyntheticField(name: string, definition: RegisteredField) {
    registerManifestField(name, { type: 'text' });
    const registered = ObjectRegistry.getClass(name);
    if (!registered) throw new Error('Missing synthetic fixture');
    const previousFields = registered.fields;
    const previousCache = registered.inheritedFields;
    try {
      registered.fields = new Map([['title', definition]]);
      registered.inheritedFields = new Map([['title', definition]]);
      const before = structuredClone(definition);
      const result = (await ObjectRegistry.getAllFields(name)).get('title');
      expect(definition).toEqual(before);
      expect(result).not.toBe(definition);
      expect(Object.getPrototypeOf(result)).toBe(
        Object.getPrototypeOf(definition),
      );
      return result;
    } finally {
      registered.fields = previousFields;
      registered.inheritedFields = previousCache;
    }
  }

  it('prefers valid top-level hints and respects explicit clears', async () => {
    const definition: RegisteredField = {
      type: 'text',
      default: 'saved',
      sensitive: true,
      readonly: true,
      readPermission: 'titles.read',
      description: 'Top-level help',
      descriptionKey: 'top.help',
      labelKey: null,
      _meta: { ...hints },
    };
    const result = await readSyntheticField(
      'I18nPresentationPriority',
      definition,
    );
    expect(result).toMatchObject(definition);
    const cleared: RegisteredField = {
      type: 'text',
      descriptionKey: null,
      _meta: { ...hints },
    };
    Reflect.set(cleared, 'description', null);
    const clearedResult = await readSyntheticField(
      'I18nPresentationNull',
      cleared,
    );
    expect(clearedResult?.description).toBeUndefined();
    expect(clearedResult?.descriptionKey).toBeNull();
  });

  it('ignores malformed hints and falls back only to valid metadata', async () => {
    const fallback: RegisteredField = { type: 'text', _meta: { ...hints } };
    Reflect.set(fallback, 'description', 42);
    Reflect.set(fallback, 'descriptionKey', {});
    Reflect.set(fallback, 'labelKey', '   ');
    expect(
      await readSyntheticField('I18nPresentationFallback', fallback),
    ).toMatchObject(hints);
    const invalid: RegisteredField = { type: 'text', _meta: {} };
    Reflect.set(invalid, 'description', false);
    Reflect.set(invalid._meta!, 'description', {});
    Reflect.set(invalid._meta!, 'descriptionKey', ' ');
    Reflect.set(invalid._meta!, 'labelKey', 0);
    const result = await readSyntheticField(
      'I18nPresentationMalformed',
      invalid,
    );
    expect(result).not.toHaveProperty('description');
    expect(result).not.toHaveProperty('descriptionKey');
    expect(result).not.toHaveProperty('labelKey');
  });
});
