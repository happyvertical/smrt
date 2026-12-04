import { describe, expect, it } from 'vitest';
import { type PolicyRowLayer, resolveFieldPolicyLayers } from './policy.js';
import { fieldPolicyHelp, fieldPolicyLabel } from './svelte/interface-text.js';

const fields = new Map([
  [
    'title',
    {
      type: 'text',
      description: 'Code help',
      descriptionKey: 'test.help',
      labelKey: 'test.label',
    },
  ],
]);
const translate = (key: string) =>
  ({ 'test.help': 'Ayuda de código', 'test.label': 'Etiqueta' })[key] ?? key;
function resolve(layers: PolicyRowLayer[] = []) {
  return resolveFieldPolicyLayers('@test:Item', fields, layers).fields.title;
}
describe('field presentation provenance', () => {
  it('retains explicit code metadata keys without altering canonical help', () => {
    const field = resolve();
    expect(field).toMatchObject({
      help: 'Code help',
      helpKey: 'test.help',
      labelKey: 'test.label',
    });
    expect(fieldPolicyHelp(field, translate)).toBe('Ayuda de código');
    expect(fieldPolicyLabel(field, translate)).toBe('Etiqueta');
  });
  for (const layer of ['app', 'tenant', 'user'] as const) {
    it(`clears only explicitly overridden message provenance in ${layer}`, () => {
      const field = resolve([
        {
          layer,
          rows: new Map([['title', { fieldName: 'title', help: 'Code help' }]]),
        },
      ]);
      expect(field.helpKey).toBeUndefined();
      expect(field.labelKey).toBe('test.label');
      expect(fieldPolicyHelp(field, translate)).toBe('Code help');
      const empty = resolve([
        {
          layer,
          rows: new Map([
            ['title', { fieldName: 'title', help: '', label: '' }],
          ]),
        },
      ]);
      expect(empty.helpKey).toBeUndefined();
      expect(empty.labelKey).toBeUndefined();
      expect(fieldPolicyLabel(empty, translate)).toBe('');
    });
  }
  it('keeps inherited keys across null overrides and ignored locked user rows', () => {
    const field = resolve([
      {
        layer: 'tenant',
        rows: new Map([
          [
            'title',
            { fieldName: 'title', locked: true, help: null, label: null },
          ],
        ]),
      },
      {
        layer: 'user',
        rows: new Map([
          [
            'title',
            { fieldName: 'title', help: 'User text', label: 'User title' },
          ],
        ]),
      },
    ]);
    expect(field).toMatchObject({
      helpKey: 'test.help',
      labelKey: 'test.label',
      help: 'Code help',
      locked: true,
    });
  });
});

it('keeps exact custom labels literal and uses catalog membership for missing code hints', () => {
  const custom = resolve([
    {
      layer: 'tenant',
      rows: new Map([['title', { fieldName: 'title', label: 'Title' }]]),
    },
  ]);
  expect(custom.labelKey).toBeUndefined();
  expect(fieldPolicyLabel(custom, translate)).toBe('Title');
  const missing = Object.assign((key: string) => key, {
    hasMessage: () => false,
  });
  expect(fieldPolicyLabel(resolve(), missing, 'Fallback title')).toBe(
    'Fallback title',
  );
  expect(fieldPolicyHelp(resolve(), missing)).toBe('Code help');
});

it('leaves unknown host schemas unkeyed instead of inventing a translation identity', () => {
  const field = resolveFieldPolicyLayers(
    '@my-app:Item',
    new Map([
      ['customLabel', { type: 'text', description: 'Host-authored help' }],
    ]),
    [],
  ).fields.customLabel;
  expect(field.labelKey).toBeUndefined();
  expect(field.helpKey).toBeUndefined();
  expect(fieldPolicyLabel(field, translate, 'Custom label')).toBe(
    'Custom label',
  );
  expect(fieldPolicyHelp(field, translate)).toBe('Host-authored help');
});

it('respects explicit null clears over inherited metadata and inferred stock hints', () => {
  const field = resolveFieldPolicyLayers(
    '@happyvertical/smrt-content:Content',
    new Map([
      [
        'title',
        {
          type: 'text',
          description: 'Code help',
          descriptionKey: null,
          labelKey: null,
          _meta: { descriptionKey: 'test.help', labelKey: 'test.label' },
        },
      ],
    ]),
    [],
  ).fields.title;
  expect(field.helpKey).toBeUndefined();
  expect(field.labelKey).toBeUndefined();
  expect(fieldPolicyHelp(field, translate)).toBe('Code help');
});

it('preserves source text on plain translator misses and malformed lookups', () => {
  const field = {
    label: null,
    labelKey: 'missing.label',
    help: 'Host help',
    helpKey: 'missing.help',
  };
  expect
    .soft(fieldPolicyLabel(field, translate, 'Fallback title'))
    .toBe('Fallback title');
  expect.soft(fieldPolicyHelp(field, translate)).toBe('Host help');
  expect.soft(fieldPolicyHelp({ ...field, help: '' }, translate)).toBe('');
  expect
    .soft(fieldPolicyHelp({ ...field, helpKey: 'constructor' }, translate))
    .toBe('Host help');

  const sameText = Object.assign((key: string) => key, {
    hasMessage: (key: string) => key === field.helpKey,
  });
  expect(fieldPolicyHelp(field, sameText)).toBe('missing.help');
});
