import { describe, expect, it } from 'vitest';
import { editPayload } from '../edit-payload.js';
import { deriveScreenFields } from '../fields.js';
import type { ScreenCollectionDefinition } from '../types.js';

describe('a number field with choices (#3957)', () => {
  const definition = {
    objectRef: '@test/shop:Bill',
    className: 'Bill',
    name: 'bills',
    fields: {
      level: { type: 'integer', enum: [1, 2] },
      rate: { type: 'decimal', enum: [0.5, 1.5] },
    },
  } as unknown as ScreenCollectionDefinition;
  const fields = deriveScreenFields(definition, null, { mode: 'edit' });

  it('is a list of choices', () => {
    expect(
      fields.map(({ name, kind, options }) => [name, kind, options]),
    ).toEqual([
      ['level', 'select', ['1', '2']],
      ['rate', 'select', ['0.5', '1.5']],
    ]);
  });

  it('sends the number, or nothing when left alone', () => {
    const send = (draft: Record<string, string>) =>
      editPayload({ definition, fields, draft }).values;
    expect(send({ level: '2', rate: '0.5' })).toEqual({ level: 2, rate: 0.5 });
    expect(send({ level: '', rate: '' })).toEqual({});
  });

  it('cannot be emptied once it is set, unless it may hold none', () => {
    const clear = (nullable: boolean) => {
      const model = {
        ...definition,
        fields: { level: { ...definition.fields.level, nullable } },
      };
      return editPayload({
        definition: model,
        fields: deriveScreenFields(model, null, { mode: 'edit' }),
        draft: { level: '' },
        record: { id: 'b-1', level: 1 },
      });
    };
    expect(clear(false)).toEqual({ values: {}, errors: { level: 'required' } });
    expect(clear(true)).toEqual({ values: { level: null }, errors: {} });
  });
});
