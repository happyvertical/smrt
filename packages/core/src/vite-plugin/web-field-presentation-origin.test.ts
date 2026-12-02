import { describe, expect, it } from 'vitest';
import type {
  FieldDefinition,
  SmartObjectDefinition,
} from '../scanner/types.js';
import { buildWebFieldDefinitions } from './web-collections.js';

const object = (
  fields: Record<string, FieldDefinition>,
  qualifiedName: SmartObjectDefinition['qualifiedName'] = '@happyvertical/smrt-assets:Asset',
): SmartObjectDefinition => ({
  name: 'asset',
  className: 'Asset',
  qualifiedName,
  filePath: 'src/Asset.ts',
  collection: 'assets',
  fields,
  methods: {},
  decoratorConfig: {},
});
describe('owning generated web schema presentation hints', () => {
  it('retains enum caption provenance without changing values, controls or literals', () => {
    const source = object({
      state: Object.assign(
        {
          type: 'text' as const,
          enum: ['DRAFT', 'singleDevice', 'custom', 'cleared', '', 2],
          _meta: { enumLabelKeys: { cleared: 'inherited.key' } },
        },
        {
          enumLabels: { custom: '', unknown: 'Must not leak' },
          enumLabelKeys: {
            cleared: null,
            singleDevice: 'explicit.key',
            unknown: 'bad.key',
          },
        },
      ),
    });
    const before = structuredClone(source);
    const field = buildWebFieldDefinitions(source).state;
    expect(field).toMatchObject({
      enumLabels: { custom: '' },
      enumLabelKeys: {
        DRAFT: 'assets.fields.Asset.state.values.DRAFT.label',
        singleDevice: 'explicit.key',
        cleared: null,
      },
    });
    expect(Object.keys(field?.enumLabelKeys ?? {})).toEqual([
      'DRAFT',
      'singleDevice',
      'cleared',
    ]);
    expect(field).not.toHaveProperty('enum');
    expect(field).not.toHaveProperty('role');
    expect(source).toEqual(before);
  });
  it('keeps enum hints literal for host identities and ignores malformed inherited maps', () => {
    const source = object({
      state: {
        type: 'text',
        enum: ['draft'],
        _meta: {
          enumLabels: { draft: 'Custom draft' },
          enumLabelKeys: { draft: null },
        },
      },
    });
    source.qualifiedName = '@example/app:Asset';
    expect(buildWebFieldDefinitions(source).state).toMatchObject({
      enumLabels: { draft: 'Custom draft' },
      enumLabelKeys: { draft: null },
    });
    source.fields.state = {
      type: 'text',
      enum: ['draft'],
      _meta: {
        enumLabels: ['bad'],
        enumLabelKeys: ['bad'],
      },
    };
    expect(
      buildWebFieldDefinitions(source).state?.enumLabelKeys,
    ).toBeUndefined();
  });

  it('creates qualified default hints for actual schema fields and source help', () => {
    const fields = {
      created_at: { type: 'datetime' },
      createdAt: { type: 'datetime' },
      name: { type: 'text', description: 'Code help' },
    } satisfies Record<string, FieldDefinition>;
    const before = structuredClone(fields);
    expect(buildWebFieldDefinitions(object(fields))).toMatchObject({
      created_at: { labelKey: 'assets.fields.Asset.created_at.label' },
      createdAt: { labelKey: 'assets.fields.Asset.createdAt.label' },
      name: {
        labelKey: 'assets.fields.Asset.name.label',
        descriptionKey: 'assets.fields.Asset.name.description',
        description: 'Code help',
      },
    });
    expect(fields).toEqual(before);
  });
  it('preserves explicit keys, literal labels including empty text, and null hint clears', () => {
    const result = buildWebFieldDefinitions(
      object({
        createdAt: {
          type: 'datetime',
          labelKey: null,
          _meta: { labelKey: 'inherited.key' },
        },
        updatedAt: { type: 'datetime', _meta: { labelKey: 'explicit.key' } },
        empty: Object.assign({ type: 'text' } as FieldDefinition, {
          label: '',
        }),
        literal: Object.assign({ type: 'text' } as FieldDefinition, {
          label: 'Created at',
        }),
        help: {
          type: 'text',
          description: 'Host help',
          descriptionKey: null,
          _meta: { descriptionKey: 'inherited.help' },
        },
      }),
    );
    expect(result.createdAt?.labelKey).toBeNull();
    expect(result.updatedAt?.labelKey).toBe('explicit.key');
    expect(result.empty).toMatchObject({ label: '' });
    expect(result.empty?.labelKey).toBeUndefined();
    expect(result.literal).toMatchObject({ label: 'Created at' });
    expect(result.literal?.labelKey).toBeUndefined();
    expect(result.help).toMatchObject({
      description: 'Host help',
      descriptionKey: null,
    });
  });
  it('leaves unqualified and foreign host schema defaults without invented origins', () => {
    for (const qualifiedName of [
      undefined,
      '@example/application:Asset',
      'invalid:Asset',
    ] as const) {
      const source = object({
        createdAt: { type: 'datetime', description: 'Custom host help' },
      });
      source.qualifiedName = qualifiedName;
      expect(buildWebFieldDefinitions(source)).toEqual({
        createdAt: { type: 'datetime', description: 'Custom host help' },
      });
    }
  });
  it('qualifies write-through aliases without changing link names or supplied definitions', () => {
    const source = object({});
    source.writeThroughFields = {
      phone: { type: 'text', description: 'A phone number.' },
    };
    const before = structuredClone(source);
    expect(buildWebFieldDefinitions(source).phone).toMatchObject({
      type: 'text',
      labelKey: 'assets.fields.Asset.phone.label',
      descriptionKey: 'assets.fields.Asset.phone.description',
      description: 'A phone number.',
    });
    expect(source).toEqual(before);
  });
});
