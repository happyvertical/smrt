import { expect, it } from 'vitest';
import {
  createFieldFromManifest,
  mergeManifestField,
} from './manifest-field-merge.js';

it('retains authored top-level hints and null clears through create and merge without changing schema metadata', () => {
  const input = {
    type: 'text' as const,
    description: 'Source help',
    labelKey: null,
    descriptionKey: 'own.help',
    _meta: { labelKey: 'parent.label', required: true },
  };
  const frozen = structuredClone(input);
  const created = createFieldFromManifest(input);
  expect(created._meta).toMatchObject({
    description: 'Source help',
    labelKey: null,
    descriptionKey: 'own.help',
    required: true,
  });
  const merged = mergeManifestField(created, {
    type: 'text',
    descriptionKey: null,
    labelKey: 'own.label',
    _meta: { descriptionKey: 'parent.help' },
  });
  expect(merged._meta).toMatchObject({
    description: 'Source help',
    descriptionKey: null,
    labelKey: 'own.label',
    required: true,
  });
  expect(input).toEqual(frozen);
});
it('preserves literal captions and finite enum presentation maps on both paths', () => {
  const input = Object.assign(
    { type: 'text' as const, enum: ['DRAFT'] },
    {
      label: '',
      enumLabels: { DRAFT: 'Literal draft' },
      enumLabelKeys: { DRAFT: null },
    },
  );
  for (const field of [
    createFieldFromManifest(input),
    mergeManifestField({ type: 'text', _meta: {} }, input),
  ]) {
    expect(field._meta).toMatchObject({
      label: '',
      enum: ['DRAFT'],
      enumLabels: { DRAFT: 'Literal draft' },
      enumLabelKeys: { DRAFT: null },
    });
    expect(field.type).toBe('text');
  }
});

it('does not let retained top-level hints shadow a newer explicit null clear', () => {
  const merged = mergeManifestField(
    {
      type: 'text',
      labelKey: 'old.label',
      descriptionKey: 'old.help',
      _meta: {},
    },
    { type: 'text', labelKey: null, descriptionKey: null },
  );
  expect(merged.labelKey).toBeNull();
  expect(merged.descriptionKey).toBeNull();
});
