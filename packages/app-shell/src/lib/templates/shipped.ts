// The shipped starting points. They cover what the shipped cookbooks
// (packages/cli/cookbooks: bakery, mechanic, welder, yoga studio) have in
// common for everyday work: customers, invoices, quotes and jobs, stock and
// suppliers, and appointments. Small on purpose: plain models and fields the
// owner reshapes with the assistant afterwards. No records, no method code.
import type { FieldDef } from '../../engine/index.ts';
import type { TemplateEntry } from './catalog.ts';

const text = (label: string, required = false): FieldDef => ({
  type: 'text',
  label,
  ...(required ? { required } : {}),
});
const money = (label: string): FieldDef => ({
  type: 'money',
  label,
  money: { currency: 'USD', scale: 2 },
});
const ref = (label: string, to: string): FieldDef => ({
  type: 'reference',
  label,
  ref: to,
});
const choice = (label: string, choices: string[]): FieldDef => ({
  type: 'choice',
  label,
  choices,
});
const entry = (
  e: Omit<TemplateEntry, 'template'> & {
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
    definition: { format: 1, name: e.name, recipes: [], models: e.models },
  },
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
  entry({
    id: 'customers-invoices',
    name: 'Customers and invoices',
    description: 'Know who you bill, what you billed and what is unpaid.',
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
          number: text('Invoice number', true),
          customer: ref('Customer', 'Customer'),
          issued: { type: 'date', label: 'Issued' },
          due: { type: 'date', label: 'Due' },
          total: money('Total'),
          status: choice('Status', ['Draft', 'Sent', 'Paid', 'Overdue']),
        },
      },
    },
  }),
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
