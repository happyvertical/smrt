// The shipped starting points. They cover what the shipped cookbooks
// (packages/cli/cookbooks: bakery, mechanic, welder, yoga studio) have in
// common for everyday work: customers, invoices, quotes and jobs, stock and
// suppliers, and appointments. Small on purpose: plain models and fields the
// owner reshapes with the assistant afterwards. No records, no method code.
import type { FieldDef, TransactionBinding } from '../../engine/index.ts';
import type { TemplateEntry } from './catalog.ts';

const text = (label: string, required = false): FieldDef => ({
  type: 'text',
  label,
  ...(required ? { required } : {}),
});
const money = (label: string, currency = 'USD'): FieldDef => ({
  type: 'money',
  label,
  money: { currency, scale: 2 },
});
const ref = (label: string, to: string, required = false): FieldDef => ({
  type: 'reference',
  label,
  ref: to,
  ...(required ? { required } : {}),
});
const choice = (label: string, choices: string[]): FieldDef => ({
  type: 'choice',
  label,
  choices,
});
const entry = (
  e: Omit<TemplateEntry, 'template'> & {
    transactions?: TransactionBinding[];
    models: Record<
      string,
      { label: string; titleField: string; fields: Record<string, FieldDef> }
    >;
  },
): TemplateEntry => ({
  id: e.id,
  name: e.name,
  description: e.description,
  icon: e.icon,
  template: {
    format: 1,
    definition: {
      format: 1,
      name: e.name,
      recipes: [],
      models: e.models,
      ...(e.transactions ? { transactions: e.transactions } : {}),
    },
  },
});

const lineFields = (parent: string, label: string, currency: string) => ({
  document: ref(label, parent, true),
  description: text('Description', true),
  unit: text('Unit'),
  quantity: { type: 'number', label: 'Quantity', required: true } as const,
  unitPrice: { ...money('Unit price', currency), required: true },
});

const documentFields = (currency: string) => ({
  organization: text('Your organization'),
  organizationAddress: text('Your address'),
  counterpartyAddress: text('Billing address'),
  terms: text('Terms'),
  tax: money('Tax', currency),
  discount: money('Discount', currency),
  total: money('Total', currency),
});

const documentHeader = {
  reference: 'number',
  status: 'status',
  organization: 'organization',
  organizationAddress: 'organizationAddress',
  counterpartyAddress: 'counterpartyAddress',
  terms: 'terms',
  tax: 'tax',
  discount: 'discount',
  total: 'total',
} as const;

const documentLines = {
  parentField: 'document',
  subject: 'description',
  unit: 'unit',
  quantity: 'quantity',
  unitPrice: 'unitPrice',
} as const;

const invoiceTemplate = (currency: 'USD' | 'CAD') =>
  entry({
    id: currency === 'USD' ? 'customers-invoices' : 'customers-invoices-cad',
    name: `Customers and invoices (${currency})`,
    description: 'Keep customers and prepare itemized invoices for print.',
    icon: 'receipt',
    models: {
      Customer: {
        label: 'Customers',
        titleField: 'name',
        fields: {
          name: text('Name', true),
          email: text('Email'),
          phone: text('Phone'),
          notes: text('Notes'),
        },
      },
      Invoice: {
        label: 'Invoices',
        titleField: 'number',
        fields: {
          number: text('Invoice number'),
          customer: ref('Customer', 'Customer'),
          issued: { type: 'date', label: 'Invoice date' },
          due: { type: 'date', label: 'Due date' },
          status: {
            ...choice('Status', ['Draft', 'Sent', 'Paid', 'Overdue']),
            required: true,
          },
          ...documentFields(currency),
        },
      },
      InvoiceLine: {
        label: 'Invoice lines',
        titleField: 'description',
        fields: lineFields('Invoice', 'Invoice', currency),
      },
    },
    transactions: [
      {
        kind: 'invoice',
        model: 'Invoice',
        header: {
          ...documentHeader,
          counterparty: 'customer',
          date: 'issued',
          dueDate: 'due',
        },
        lines: { ...documentLines, model: 'InvoiceLine' },
      },
    ],
  });

const purchaseOrderTemplate = entry({
  id: 'supplier-purchase-orders',
  name: 'Supplier purchase orders (CAD)',
  description: 'Keep suppliers and prepare itemized purchase orders for print.',
  icon: 'receipt',
  models: {
    Supplier: {
      label: 'Suppliers',
      titleField: 'name',
      fields: {
        name: text('Name', true),
        email: text('Email'),
        phone: text('Phone'),
      },
    },
    PurchaseOrder: {
      label: 'Purchase orders',
      titleField: 'number',
      fields: {
        number: text('Purchase order number'),
        supplier: ref('Supplier', 'Supplier'),
        ordered: { type: 'date', label: 'Order date' },
        delivery: { type: 'date', label: 'Delivery date' },
        status: {
          ...choice('Status', ['Draft', 'Ordered', 'Received', 'Cancelled']),
          required: true,
        },
        ...documentFields('CAD'),
        counterpartyAddress: text('Supplier address'),
      },
    },
    PurchaseOrderLine: {
      label: 'Purchase order lines',
      titleField: 'description',
      fields: lineFields('PurchaseOrder', 'Purchase order', 'CAD'),
    },
  },
  transactions: [
    {
      kind: 'purchase-order',
      model: 'PurchaseOrder',
      header: {
        ...documentHeader,
        counterparty: 'supplier',
        date: 'ordered',
        dueDate: 'delivery',
      },
      lines: { ...documentLines, model: 'PurchaseOrderLine' },
    },
  ],
});

export const SHIPPED_TEMPLATES: TemplateEntry[] = [
  entry({
    id: 'contacts',
    name: 'Contacts',
    description: 'Keep the people and organizations you work with.',
    icon: 'people',
    models: {
      Contact: {
        label: 'Contacts',
        titleField: 'name',
        fields: {
          name: text('Name', true),
          email: text('Email'),
          phone: text('Phone'),
          organization: text('Organization'),
          notes: text('Notes'),
        },
      },
    },
  }),
  invoiceTemplate('USD'),
  invoiceTemplate('CAD'),
  purchaseOrderTemplate,
  entry({
    id: 'jobs-quotes',
    name: 'Jobs and quotes',
    description: 'Track quotes and the work you have booked.',
    icon: 'wrench',
    models: {
      Client: {
        label: 'Clients',
        titleField: 'name',
        fields: {
          name: text('Name', true),
          email: text('Email'),
          phone: text('Phone'),
        },
      },
      Job: {
        label: 'Jobs',
        titleField: 'title',
        fields: {
          title: text('Job', true),
          client: ref('Client', 'Client'),
          status: choice('Status', ['Quote', 'Booked', 'In progress', 'Done']),
          quote: money('Quote'),
          due: { type: 'date', label: 'Due' },
          notes: text('Notes'),
        },
      },
    },
  }),
  entry({
    id: 'stock-suppliers',
    name: 'Stock and suppliers',
    description: 'Count what you have and know who to reorder from.',
    icon: 'box',
    models: {
      Supplier: {
        label: 'Suppliers',
        titleField: 'name',
        fields: {
          name: text('Name', true),
          email: text('Email'),
          phone: text('Phone'),
        },
      },
      Item: {
        label: 'Stock items',
        titleField: 'name',
        fields: {
          name: text('Item', true),
          sku: text('SKU'),
          quantity: { type: 'integer', label: 'In stock' },
          reorderAt: { type: 'integer', label: 'Reorder at' },
          needsReorder: {
            type: 'boolean',
            label: 'Needs reorder',
            calculated: {
              op: 'lte',
              left: { col: 'quantity' },
              right: { col: 'reorderAt' },
            },
          },
          supplier: ref('Supplier', 'Supplier'),
          location: text('Location'),
        },
      },
    },
  }),
  entry({
    id: 'appointments',
    name: 'Appointments',
    description: 'Keep a calendar of who is coming and when.',
    icon: 'calendar',
    models: {
      Member: {
        label: 'Members',
        titleField: 'name',
        fields: {
          name: text('Name', true),
          email: text('Email'),
          phone: text('Phone'),
        },
      },
      Appointment: {
        label: 'Appointments',
        titleField: 'title',
        fields: {
          title: text('Appointment', true),
          member: ref('Member', 'Member'),
          day: { type: 'date', label: 'Day' },
          time: text('Time'),
          notes: text('Notes'),
        },
      },
    },
  }),
];
