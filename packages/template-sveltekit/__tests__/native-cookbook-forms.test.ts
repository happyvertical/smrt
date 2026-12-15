import { declaredSurfaceOffer } from '../cookbook-template/src/lib/native-operations/contracts.js';
import type { HostOperationDefinition } from '@happyvertical/smrt-core/operation-surface';
import { describe, expect, it } from 'vitest';
import { type NativeOperationForm, approvedOperationForms, operationFormView, parseOperationForm } from '../cookbook-template/src/lib/native-operations/forms.js';
import { compileCookbookNativeProfile } from '../host/native-profile.js';

const definition: HostOperationDefinition = {
  name: 'draft', tool: 'draft', description: 'Draft', permission: 'draft', effect: 'write', idempotent: true, openWorld: false,
  http: { method: 'POST', path: '/draft' }, cli: { command: ['draft', 'create'] },
  inputSchema: {
    type: 'object', additionalProperties: false,
    required: ['operationId', 'effectiveAt', 'lines'],
    properties: {
      operationId: { type: 'string' }, effectiveAt: { type: 'string' },
      lines: { type: 'array', items: {
        type: 'object', required: ['skuId', 'quantity'], properties: { skuId: { type: 'string' }, quantity: { type: 'number' } },
      } },
    },
  },
};
const authored: NativeOperationForm = {
  recipeId: 'draft', operation: 'draft', title: 'Create draft', consequence: 'Record a draft', success: 'Created',
  fields: {
    effectiveAt: { label: 'Date', widget: 'date' },
    'lines.skuId': { label: 'Product', widget: 'reference', model: '@test/shop:Sku' },
    'lines.quantity': { label: 'Quantity' },
  },
};
const operationId = '00000000-0000-4000-8000-000000000001';

describe('native cookbook form projection', () => {
  it('presents only authorized operations whose authored fields match the schema', () => {
    expect(approvedOperationForms([], [authored])).toEqual([]);
    const mounted = [{ recipeId: 'draft', operations: [definition] }];
    expect(approvedOperationForms(mounted, [{ ...authored, fields: { effectiveAt: authored.fields.effectiveAt } }])).toEqual([]);
    expect(approvedOperationForms(mounted, [authored])).toHaveLength(1);
  });

  it('constructs a typed line, validates scoped options and retains the replay key', async () => {
    const [admitted] = approvedOperationForms([{ recipeId: 'draft', operations: [definition] }], [authored]);
    const view = await operationFormView(admitted, async (model) => {
      expect(model).toBe('@test/shop:Sku');
      return [{ id: 'sku-ours', label: 'Carrots' }];
    });
    const form = new FormData();
    form.set('operationId', operationId);
    form.set('effectiveAt', '2026-12-15');
    form.set('lines.skuId', 'sku-ours');
    form.set('lines.quantity', '1.25');
    form.set('tenantId', 'spoofed');
    expect(parseOperationForm(admitted, view, form)).toMatchObject({
      input: { operationId, effectiveAt: '2026-12-15T00:00:00.000Z', lines: [{ skuId: 'sku-ours', quantity: 1.25 }] },
      invalidField: undefined,
    });
    expect(parseOperationForm(admitted, view, form).input).not.toHaveProperty('tenantId');
    form.set('lines.skuId', 'sku-other');
    expect(parseOperationForm(admitted, view, form).invalidField).toBe('Product');
    form.set('lines.skuId', 'sku-ours');
    form.set('effectiveAt', '2026-02-30');
    expect(parseOperationForm(admitted, view, form).invalidField).toBe('Date');
  });

  it('derives the provider identity from a matching installed offer', () => {
    const manifest = {
      packageName: '@test/commerce', packageVersion: '2.3.4',
      recipes: [{ id: 'draft', label: 'Draft', models: [], nav: [], requires: [], relationships: {
        offers: [{ id: 'draft-v2', interface: '@test/commerce:orders', version: 2, operations: { create: 'draft' } }],
      } }],
    };
    expect(declaredSurfaceOffer(manifest, { recipeId: 'draft', operations: [definition] })).toMatchObject({ id: 'draft-v2', version: 2 });
    expect(() => declaredSurfaceOffer(manifest, { recipeId: 'draft', operations: [{ ...definition, name: 'unrelated' }] })).toThrow(/offer implemented/);
  });

  it('compiles a fixed installed profile and refuses untrusted package selectors', () => {
    const manifests = [
      ['inventory', ['inventory.stock']], ['commerce', ['commerce.market-stock', 'commerce.purchase-stock']],
      ['products', ['products.simple']], ['reports', ['reports.runtime']],
    ].map(([name, ids]) => ({ packageName: `@happyvertical/smrt-${name}`, packageVersion: '1.2.3', recipes: Array.isArray(ids) ? ids.map((id) => ({ id })) : [] }));
    expect(compileCookbookNativeProfile(undefined, manifests)).toContain(' = null');
    expect(() => compileCookbookNativeProfile('../untrusted-module', manifests)).toThrow('Unknown native cookbook profile');
    expect(() => compileCookbookNativeProfile('stock-market', manifests.slice(1))).toThrow(/installed manifest.*inventory/);
    expect(compileCookbookNativeProfile('stock-market', manifests)).toContain("from '@happyvertical/smrt-inventory'");
  });
});
