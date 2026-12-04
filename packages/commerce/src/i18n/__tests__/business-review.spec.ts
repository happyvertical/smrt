import { flushSync, mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import type { InvoiceRecordScreenData } from '../../invoice-record-screen.js';
import type { InvoiceRecordScreenProps } from '../../svelte/index.js';
import type { MoneyEditorProps } from '../../svelte/invoices/money-editor.js';
import { messageCatalog } from '../catalog.js';
import Harness from './BusinessReviewHarness.svelte';

const message = (locale: string, key: string) =>
  messageCatalog.messages.find((m) => m.locale === locale && m.key === key)
    ?.template;
const switchLocale = async () => {
  document.querySelector<HTMLButtonElement>('[data-switch]')?.click();
  await tick();
};
const submit = (value: string) => {
  const button = document.querySelector<HTMLButtonElement>(
    `button[value="${value}"]`,
  );
  expect(button).toBeTruthy();
  button?.form?.dispatchEvent(
    new SubmitEvent('submit', {
      bubbles: true,
      cancelable: true,
      submitter: button,
    }),
  );
};

it('reactively renders all four owned inherited tax sources without altering code identities or draft values', async () => {
  const sources = ['exempt-customer', 'customer', 'product', 'app'] as const;
  const money: MoneyEditorProps = {
    mode: 'v2',
    draft: {
      currency: 'CAD',
      lineAmountType: 'exclusive',
      roundingScope: 'line',
      lines: sources.map((source, i) =>
        Object.freeze({
          id: `line-${i}`,
          description: 'Caller line',
          quantity: '1',
          unitPrice: '1.00',
          discountType: 'none',
          discountValue: '0',
          taxMode: 'inherit',
          inheritedTaxCodeId: 'gst',
          inheritedTaxCodeSource: source,
        }),
      ),
    },
    taxCodes: [
      {
        id: 'gst',
        code: 'GST',
        kind: 'taxable',
        components: [
          { taxComponentId: 'gst-component', percent: '5', compound: false },
        ],
      },
    ],
  };
  const before = JSON.stringify(money),
    app = mount(Harness, { target: document.body, props: { money } });
  try {
    flushSync();
    for (const locale of ['en', 'es', 'en']) {
      const labels = [
        ...document.querySelectorAll<HTMLOptionElement>('option[value=""]'),
      ].map((o) => o.textContent);
      const names =
        locale === 'en'
          ? [
              'customer is exempt',
              'from customer',
              'from product',
              'app default',
            ]
          : [
              'cliente exento',
              'del cliente',
              'del producto',
              'valor predeterminado de la aplicación',
            ];
      names.forEach((name) => {
        expect(labels).toContain(`GST · ${name}`);
      });
      expect(
        [
          ...document.querySelectorAll<HTMLOptionElement>(
            'option[value="gst"]',
          ),
        ].every((o) => o.value === 'gst'),
      ).toBe(true);
      expect(JSON.stringify(money)).toBe(before);
      await switchLocale();
    }
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

it('keeps expiry and payment due date captions distinct on all thirteen canonical contract identities', () => {
  for (const model of [
    'Agreement',
    'Cart',
    'Contract',
    'Estimate',
    'Lease',
    'LicenseSale',
    'Order',
    'ProductionOrder',
    'PurchaseContract',
    'PurchaseOrder',
    'SalesContract',
    'SupplierQuote',
    'WholesaleOrder',
  ]) {
    expect(message('es', `commerce.fields.${model}.expiryDate.label`)).toBe(
      'Fecha de caducidad',
    );
    expect(message('es', `commerce.fields.${model}.dueDate.label`)).toBe(
      'Fecha de vencimiento',
    );
  }
});

it('re-renders owned preview rejection and complete success feedback in en/es/en while preserving reason and request values', async () => {
  const app = mount(Harness, { target: document.body });
  try {
    flushSync();
    const reason = document.querySelector<HTMLTextAreaElement>(
      'textarea[name="reason"]',
    );
    expect(reason).toBeTruthy();
    if (reason) reason.value = 'Caller reason / raw_KEY';
    submit('simulate-rejection');
    await tick();
    const key =
      'commerce.pricing_version_preview.the_source_changed_your_reason_and_request_identity_are_retained_';
    for (const locale of ['en', 'es', 'en']) {
      expect(document.querySelector('[role="alert"]')?.textContent).toBe(
        message(locale, key),
      );
      expect(
        document.querySelector<HTMLTextAreaElement>('textarea[name="reason"]')
          ?.value,
      ).toBe('Caller reason / raw_KEY');
      expect(
        document.querySelector<HTMLInputElement>('input[name="requestId"]')
          ?.value,
      ).toBe('preview-retained-request');
      await switchLocale();
    }
    submit('accept');
    await tick();
    for (const locale of ['es', 'en', 'es']) {
      expect(document.querySelector('[role="status"]')?.textContent).toBe(
        message(
          locale,
          'commerce.pricing_version_preview.decision_outcome',
        )?.replace('{intent}', 'accept'),
      );
      await switchLocale();
    }
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

it('localizes a successful preview immediately and after locale switching, preserving the raw intent', async () => {
  const app = mount(Harness, { target: document.body });
  try {
    flushSync();
    await switchLocale();
    submit('accept');
    await tick();
    for (const locale of ['es', 'en', 'es']) {
      expect(document.querySelector('[role="status"]')?.textContent).toBe(
        message(
          locale,
          'commerce.pricing_version_preview.decision_outcome',
        )?.replace('{intent}', 'accept'),
      );
      await switchLocale();
    }
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

it.each([
  'Caller custom failure / raw_KEY',
  'commerce.pricing_version_preview.the_source_changed_your_reason_and_request_identity_are_retained_',
])('preserves caller-returned error text literally: %s', async (hostError) => {
  const app = mount(Harness, { target: document.body, props: { hostError } });
  try {
    flushSync();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      hostError,
    );
    await switchLocale();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      hostError,
    );
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

it.each([
  false,
  true,
])('localizes related credit rows in place with action authorization %s', async (canCreateCreditNote) => {
  const known = [
    ['draft', 'Draft', 'Borrador'],
    ['sent', 'Sent', 'Enviado'],
    ['viewed', 'Viewed', 'Visto'],
    ['partial', 'Partial', 'Parcial'],
    ['paid', 'Paid', 'Pagado'],
    ['overdue', 'Overdue', 'Vencido'],
    ['cancelled', 'Cancelled', 'Cancelado'],
    ['written_off', 'Written off', 'Dado de baja'],
  ] as const;
  const opaque = [
    'Sent',
    ' sent',
    'commerce.fields.Invoice.status.values.sent.label',
    'provider-approved',
    'constructor',
  ];
  const statuses = [...known.map(([status]) => status), ...opaque];
  const issueDate = '2026-12-04T00:15:00.000Z';
  const invalidDate = '2026-02-30T00:15:00.000Z';
  const data: InvoiceRecordScreenData = {
    invoiceId: 'invoice-credit-proof',
    kind: 'invoice',
    status: 'sent' as InvoiceRecordScreenData['status'],
    currency: 'CAD',
    storedTotals: {
      subtotal: 10_000,
      discount: 0,
      tax: 500,
      total: 10_500,
      lineAmountType: 'exclusive',
      roundingScope: 'document',
      showNetSubtotal: true,
      taxes: [],
    },
    creditNotes: statuses.map((status, index) => ({
      id: `credit-id-${index}`,
      invoiceNumber: `CN-ORIGINAL-${index}`,
      status,
      issueDate: index === statuses.length - 1 ? invalidDate : issueDate,
      totalMinor: 12_345 + index,
    })),
  };
  const original = structuredClone(data);
  const onCreateCreditNote = vi.fn();
  const invoiceRecord: InvoiceRecordScreenProps = {
    data,
    screen: {
      definition: {
        className: 'Invoice',
        objectRef: '@happyvertical/smrt-commerce:Invoice',
        fields: { invoiceNumber: { type: 'text' } },
      },
      record: { id: data.invoiceId, invoiceNumber: 'INV-ORIGINAL' },
      mode: 'view',
      canCustomize: false,
    },
    canCreateCreditNote,
    onCreateCreditNote,
  };
  const target = document.createElement('div');
  document.body.append(target);
  const app = mount(Harness, { target, props: { invoiceRecord } });
  try {
    flushSync();
    const rows = () => [
      ...target.querySelectorAll('.smrt-invoice-record-screen__credits li'),
    ];
    const originalRows = rows();
    expect(originalRows).toHaveLength(statuses.length);
    const localized = (locale: 'en' | 'es', captionIndex: 1 | 2) => {
      const expectedDay = new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(new Date(issueDate));
      const currentRows = rows();
      expect(
        currentRows.map((row) => row.querySelector('span')?.textContent),
      ).toEqual([...known.map((row) => row[captionIndex]), ...opaque]);
      for (const [index, row] of currentRows.entries()) {
        expect(row).toBe(originalRows[index]);
        expect(row.querySelector('strong')?.textContent).toBe(
          original.creditNotes[index]?.invoiceNumber,
        );
        const time = row.querySelector('time');
        expect(time?.getAttribute('datetime')).toBe(
          original.creditNotes[index]?.issueDate,
        );
        expect(time?.textContent).toBe(
          index === statuses.length - 1 ? '2026-02-30' : expectedDay,
        );
      }
      expect(data).toEqual(original);
    };
    const actionButton = (caption: string) =>
      [...target.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === caption,
      );

    localized('en', 1);
    const actionMenu = target.querySelector<HTMLButtonElement>(
      '[data-smrt-component="RecordHeader"] button[aria-haspopup="dialog"]',
    );
    expect(Boolean(actionMenu)).toBe(canCreateCreditNote);
    actionMenu?.click();
    await tick();
    expect(Boolean(actionButton('Create credit note'))).toBe(
      canCreateCreditNote,
    );
    target.querySelector<HTMLButtonElement>('[data-switch]')?.click();
    await tick();
    localized('es', 2);
    expect(Boolean(actionButton('Crear nota de crédito'))).toBe(
      canCreateCreditNote,
    );
    actionButton('Crear nota de crédito')?.click();
    expect(onCreateCreditNote).toHaveBeenCalledTimes(
      canCreateCreditNote ? 1 : 0,
    );
    target.querySelector<HTMLButtonElement>('[data-switch]')?.click();
    await tick();
    localized('en', 1);
  } finally {
    await unmount(app);
    target.remove();
  }
});
