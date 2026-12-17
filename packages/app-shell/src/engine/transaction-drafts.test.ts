import { describe, expect, it } from 'vitest';
import { SHIPPED_TEMPLATES } from '../lib/templates/shipped.ts';
import type { BusinessSettings } from './business-settings.ts';
import type { AppDefinition, TransactionBinding } from './definition.ts';
import {
  type CreateInvoiceDraftRequest,
  describeSaleInvoiceDraft,
  parseInvoiceDraftFacts,
  prepareSaleInvoiceDraft,
  purchaseOrderDraftDefaults,
  type SaleInvoiceDraftSource,
} from './transaction-drafts.ts';

const money = { type: 'money', money: { currency: 'CAD', scale: 2 } } as const;
const text = { type: 'text' } as const;
const sale: TransactionBinding = {
  model: 'Sale',
  kind: 'sale',
  header: { counterparty: 'buyer', subtotal: 'itemSubtotal', total: 'gross' },
  lines: {
    model: 'SaleLine',
    parentField: 'sale',
    subject: 'product',
    unit: 'unit',
    quantity: 'quantity',
    unitPrice: 'unitPrice',
    amount: 'extended',
  },
};
const selection = {
  source: { model: 'Sale', id: 'sale-1' },
  targetModel: 'Invoice',
};
const settings: BusinessSettings = {
  version: 1,
  revision: 7,
  businessId: '793e4a9b-268a-47db-9aa9-02349b489e7e',
  values: {
    organizationName: 'Juniper Farm',
    organizationAddress: '22 Farm Road',
    invoiceTerms: 'Pay by bank transfer',
    invoiceDueDays: 14,
    invoiceTax: { mode: 'rate', basisPoints: 500 },
  },
};

function fixture() {
  const invoice = SHIPPED_TEMPLATES.find(
    ({ id }) => id === 'customers-invoices-cad',
  )?.template.definition;
  const order = SHIPPED_TEMPLATES.find(
    ({ id }) => id === 'supplier-purchase-orders',
  )?.template.definition;
  if (!invoice?.transactions || !order?.transactions) {
    throw new Error(
      'The shipped invoice and purchase-order bindings are required.',
    );
  }
  const def: AppDefinition & {
    businessSettings: BusinessSettings;
    transactions: TransactionBinding[];
  } = structuredClone({
    ...invoice,
    models: {
      ...invoice.models,
      ...order.models,
      Sale: { fields: { buyer: text, itemSubtotal: money, gross: money } },
      SaleLine: {
        fields: {
          sale: { type: 'reference', ref: 'Sale' },
          product: text,
          unit: text,
          quantity: { type: 'number' },
          unitPrice: money,
          extended: money,
        },
      },
    },
    transactions: [...invoice.transactions, ...order.transactions, sale],
    businessSettings: settings,
  });
  const source: SaleInvoiceDraftSource = {
    row: {
      id: 'sale-1',
      buyer: 'Harbor Café',
      itemSubtotal: 2501,
      gross: 2501,
    },
    lines: [
      {
        id: 'line-a',
        sale: 'sale-1',
        product: 'Tomatoes',
        unit: 'kg',
        quantity: 1.25,
        unitPrice: 400,
        extended: 500,
      },
      {
        id: 'line-b',
        sale: 'sale-1',
        product: 'Apples',
        unit: 'case',
        quantity: 1,
        unitPrice: 2001,
        extended: 2001,
      },
    ],
    references: { Customer: { 'customer-1': 'Harbor Café' } },
    settingsRevision: '7',
  };
  const request = (facts: CreateInvoiceDraftRequest['facts'] = {}) => ({
    ...selection,
    attemptId: 'a7d138a7-aa48-481e-8a47-eaf3f295583e',
    expectedRevision: describeSaleInvoiceDraft(def, selection, source).revision,
    facts,
  });
  return { def, source, request };
}

describe('prepare a draft from verified sale facts', () => {
  it('keeps both source identities, exact units and prices and confirmed defaults in the write plan', () => {
    const { def, request, source } = fixture();
    const description = describeSaleInvoiceDraft(def, selection, source);
    expect(description).toMatchObject({
      buyerLabel: 'Harbor Café',
      counterpartyModel: 'Customer',
      dueDays: 14,
      taxRate: 500,
      defaults: { organization: 'Juniper Farm', tax: '1.25' },
    });
    expect(description.counterpartyId).toBeUndefined();
    const result = prepareSaleInvoiceDraft(
      def,
      request({
        date: '2026-12-14',
        counterpartyAddress: '10 Dock Street',
        discount: '0',
      }),
      source,
    );
    expect(result).toEqual({
      buyerLabel: 'Harbor Café',
      header: {
        issued: '2026-12-14',
        due: '2026-12-28',
        status: 'Draft',
        organization: 'Juniper Farm',
        organizationAddress: '22 Farm Road',
        counterpartyAddress: '10 Dock Street',
        terms: 'Pay by bank transfer',
        tax: 125,
        discount: 0,
        total: 2626,
      },
      lines: [
        {
          sourceId: 'line-a',
          values: {
            description: 'Tomatoes',
            unit: 'kg',
            quantity: 1.25,
            unitPrice: 400,
          },
        },
        {
          sourceId: 'line-b',
          values: {
            description: 'Apples',
            unit: 'case',
            quantity: 1,
            unitPrice: 2001,
          },
        },
      ],
    });
    expect(source.row).toEqual({
      id: 'sale-1',
      buyer: 'Harbor Café',
      itemSubtotal: 2501,
      gross: 2501,
    });
  });

  it('allows explicit overrides and keeps unknown amounts separate from zero', () => {
    const { def, request, source } = fixture();
    def.businessSettings.values.invoiceTax = undefined;
    const result = prepareSaleInvoiceDraft(
      def,
      request({ organizationAddress: '18 Orchard Lane', discount: '0' }),
      source,
    );
    expect(result.header).toMatchObject({
      status: 'Draft',
      organizationAddress: '18 Orchard Lane',
      discount: 0,
    });
    for (const key of ['tax', 'total', 'number', 'issued', 'due'])
      expect(result.header).not.toHaveProperty(key);
    expect(
      describeSaleInvoiceDraft(def, selection, source).defaults
        .organizationAddress,
    ).toBe('22 Farm Road');
  });

  it('only links a customer proved by the scoped authority or the same explicit sale reference', () => {
    const { def, request, source } = fixture();
    const input = request({ counterpartyId: 'customer-1' });
    expect(() => prepareSaleInvoiceDraft(def, input, source)).toThrow(
      'unavailable',
    );
    const linked = prepareSaleInvoiceDraft(def, input, source, {
      model: 'Customer',
      id: 'customer-1',
    });
    expect(linked.header.customer).toBe('customer-1');

    const linkedDef: AppDefinition = {
      ...def,
      models: {
        ...def.models,
        Sale: {
          fields: {
            ...def.models.Sale.fields,
            buyer: { type: 'reference', ref: 'Customer' },
          },
        },
      },
    };
    const linkedSource = {
      ...source,
      row: { ...source.row, buyer: 'customer-1' },
    };
    const description = describeSaleInvoiceDraft(
      linkedDef,
      selection,
      linkedSource,
    );
    expect(description.defaults.counterpartyId).toBe('customer-1');
    expect(
      prepareSaleInvoiceDraft(
        linkedDef,
        { ...input, expectedRevision: description.revision, facts: {} },
        linkedSource,
      ).header.customer,
    ).toBe('customer-1');
    expect(() =>
      describeSaleInvoiceDraft(linkedDef, selection, {
        ...linkedSource,
        references: {},
      }),
    ).toThrow('unavailable');
  });

  it('fences source and settings changes and compares line sets independently of read order', () => {
    const { def, request, source } = fixture();
    const before = request();
    expect(
      describeSaleInvoiceDraft(def, selection, {
        ...source,
        lines: source.lines.toReversed(),
      }).revision,
    ).toBe(before.expectedRevision);
    expect(() =>
      prepareSaleInvoiceDraft(def, before, {
        ...source,
        settingsRevision: '8',
      }),
    ).toThrow('Reload');
    expect(() =>
      prepareSaleInvoiceDraft(def, before, {
        ...source,
        lines: [{ ...source.lines[0], product: 'Squash' }, source.lines[1]],
      }),
    ).toThrow('Reload');
  });

  it('refuses mismatched currency, source membership, drafts and fractional minor-unit amounts', () => {
    const { def, source } = fixture();
    const changed = structuredClone(def);
    changed.models.InvoiceLine.fields.unitPrice.money = {
      currency: 'USD',
      scale: 2,
    };
    expect(() => describeSaleInvoiceDraft(changed, selection, source)).toThrow(
      'unavailable',
    );
    for (const line of [
      { ...source.lines[0], sale: 'sale-2' },
      { ...source.lines[0], quantity: 1.001 },
      { ...source.lines[0], extended: 499 },
    ])
      expect(() =>
        describeSaleInvoiceDraft(def, selection, {
          ...source,
          lines: [line, source.lines[1]],
        }),
      ).toThrow('unavailable');
    const drafted: AppDefinition = {
      ...def,
      models: {
        ...def.models,
        Sale: { fields: { ...def.models.Sale.fields, status: text } },
      },
      transactions: def.transactions.map((binding) =>
        binding.model === 'Sale'
          ? { ...binding, header: { ...binding.header, status: 'status' } }
          : binding,
      ),
    };
    expect(() =>
      describeSaleInvoiceDraft(drafted, selection, {
        ...source,
        row: { ...source.row, status: 'Draft' },
      }),
    ).toThrow('unavailable');
  });

  it('refuses fabricated money, reference or line fields from the client', () => {
    for (const unexpected of [
      { total: '25' },
      { lines: [] },
      { reference: 'INV-0001' },
      { status: 'Paid' },
    ]) {
      expect(() => parseInvoiceDraftFacts(unexpected)).toThrow(
        'valid invoice draft fields',
      );
    }
    const { def, source, request } = fixture();
    expect(() =>
      prepareSaleInvoiceDraft(def, request({ tax: '0.001' }), source),
    ).toThrow('precision');
    expect(() =>
      prepareSaleInvoiceDraft(def, request({ date: '2026-02-29' }), source),
    ).toThrow('valid dates');
  });
});

it('PO defaults only fill explicit writable organization fields and leave the supplier, items and dates to purchasing', () => {
  const { def } = fixture();
  expect(purchaseOrderDraftDefaults(def, 'PurchaseOrder')).toEqual({
    organization: 'Juniper Farm',
    organizationAddress: '22 Farm Road',
  });
  expect(purchaseOrderDraftDefaults(def, 'Invoice')).toEqual({});
});
