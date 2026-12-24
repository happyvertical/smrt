import type { PrincipalRun } from '@happyvertical/smrt-agents';
import type { ApprovingPrincipalTool } from '@happyvertical/smrt-chat';
import {
  CookbookToolError,
  type CookbookToolResult,
} from '@happyvertical/smrt-core/cookbook/tools';
import { describe, expect, it, vi } from 'vitest';
import {
  createListTools,
  LISTS_CHANGE,
  LISTS_DESCRIBE,
  listChange,
  listChangeDetails,
} from '../host/list-tools.js';

const field = (label: string, type = 'text', hidden = false) => ({
  name: label.charAt(0).toLowerCase() + label.slice(1).replace(/ (.)/g, (_, c: string) => c.toUpperCase()),
  label,
  type,
  hidden,
  origin: 'pre-built',
});
const lists = [
  {
    label: 'Customers',
    origin: 'pre-built',
    fields: [
      field('Name'),
      field('Payment terms', 'text', true),
      field('Deposit', 'money'),
      // Kept by the app; the model is not told of them.
      field('Deposit currency'),
      field('Tenant id'),
      field('Display label'),
    ],
  },
  { label: 'Products', origin: 'pre-built', fields: [field('Name')] },
];

describe('what a change means', () => {
  it('uses the app’s own names and drops what a kind ignores', () => {
    expect(
      listChange(
        {
          action: 'add_field',
          list: 'customers',
          field: 'Allergies',
          kind: 'text',
          currency: 'CAD',
          options: ['x'],
        },
        lists,
      ),
    ).toEqual({
      tool: 'app.addField',
      args: { list: 'Customers', label: 'Allergies', kind: 'text' },
    });
    expect(
      listChange(
        { action: 'show_field', list: 'Customers', field: 'payment terms' },
        lists,
      ),
    ).toEqual({
      tool: 'app.showField',
      args: { list: 'Customers', field: 'Payment terms' },
    });
  });
  it('gives money the usual currency, and never invents one', () => {
    const args = {
      action: 'add_field',
      list: 'Products',
      field: 'Deposit',
      kind: 'money',
    };
    expect(listChange(args, lists, 'CAD').args).toMatchObject({
      currency: 'CAD',
    });
    expect(listChange(args, lists).args).not.toHaveProperty('currency');
  });
  it('gives a new list a name field when none is asked for', () => {
    expect(
      listChange(
        {
          action: 'add_list',
          newName: 'Beehives',
          fields: [{ name: 'Checked on', kind: 'date' }],
        },
        lists,
      ).args,
    ).toEqual({
      label: 'Beehives',
      nameField: 'Name',
      fields: [
        { label: 'Name', kind: 'text' },
        { label: 'Checked on', kind: 'date' },
      ],
    });
  });
  it('does not name records by some other text field', () => {
    const nameField = (newName: string, ...names: string[]) =>
      listChange(
        {
          action: 'add_list',
          newName,
          fields: names.map((name) => ({ name, kind: 'text' })),
        },
        lists,
      ).args.nameField;
    expect(nameField('Beehives', 'location')).toBe('Name');
    expect(nameField('Books', 'author', 'title')).toBe('Title');
    expect(nameField('Staff', 'phone', 'full name')).toBe('Full name');
    expect(nameField('Tasks', 'task')).toBe('Task');
  });
  it('says what is missing', () => {
    for (const [args, message] of [
      [{ action: 'add_field', list: 'Products', field: 'Size' }, 'needs kind'],
      [{ action: 'rename_list', list: 'Products' }, 'needs newName'],
      [{ action: 'hide_field', list: 'Products' }, 'needs field'],
      [{ action: 'remove_list' }, 'needs list'],
    ] as const)
      expect(() => listChange(args, lists)).toThrow(message);
  });
});

it('writes new names the way people do', () => {
  const named = (field: string) =>
    listChange(
      { action: 'add_field', list: 'customers', field, kind: 'text' },
      lists,
    ).args.label;
  expect(named('deliveryDay')).toBe('Delivery day');
  expect(named('delivery_day')).toBe('Delivery day');
  expect(named('allergies')).toBe('Allergies');
  for (const kept of ['iPhone', 'eBay ID', 'VAT number', 'Delivery Day'])
    expect(named(kept)).toBe(kept);
  expect(
    listChange(
      { action: 'hide_field', list: 'customers', field: 'paymentTerms' },
      lists,
    ).args.field,
  ).toBe('Payment terms');
});

it('shows the owner the list, the field and its kind', () => {
  expect(
    listChangeDetails(
      'app.addField',
      { list: 'Products', label: 'Size', kind: 'choice', options: ['S', 'L'] },
      '',
    ),
  ).toEqual([
    { label: 'List', value: 'Products' },
    { label: 'Field', value: 'Size' },
    { label: 'Kind', value: 'Choice: S, L' },
  ]);
  expect(
    listChangeDetails(
      'app.removeField',
      { list: 'Products', field: 'Size' },
      '',
    ),
  ).toContainEqual({ label: 'Existing data', value: 'Kept' });
  expect(
    listChangeDetails('app.undo', {}, 'Undid change 4: Added Size to Products.'),
  ).toEqual([{ label: 'Change to reverse', value: 'Added Size to Products.' }]);
  expect(listChangeDetails('recipes.enable', { id: 'x' }, '')).toEqual([]);
});

const app = async (
  answer: (tool: string) => CookbookToolResult | Error,
  permitted = ['app.describe', 'app.addField', 'app.history', 'app.undo'],
  changes: unknown[] = [],
) => {
  const invoke = vi.fn(async (tool: string, _args?: unknown, _by?: unknown) => {
    if (tool === 'app.describe')
      return { status: 'ok', summary: '', revision: 7, lists } as const;
    if (tool === 'app.history')
      return { status: 'ok', summary: '', revision: 7, changes } as const;
    const result = answer(tool);
    if (result instanceof Error) throw result;
    return result;
  });
  const capture = vi.fn(
    (_tool: string, _permissions: readonly string[], work: () => unknown) =>
      work(),
  );
  const context = {
    surface: 'assistant' as const,
    tenantId: 't',
    userId: 'u',
    profileId: 'p',
    threadId: 'thread',
  };
  const tools = await createListTools({
    service: {
      list: async () => permitted.map((name) => ({ name })),
      invoke,
    } as never,
    context,
    capture: capture as never,
  });
  const change = tools.find(
    ({ slug }) => slug === LISTS_CHANGE,
  ) as ApprovingPrincipalTool;
  const ask = (args: Record<string, unknown>) =>
    change.requestApproval({ callId: 'c', args, permissions: ['held'] });
  return { tools, change, ask, invoke, capture, context };
};
const held = {
  status: 'approval_required',
  summary: 'Owner approval required: Added Size to Products.',
  approvalId: 'a1',
} as const;
const size = {
  action: 'add_field',
  list: 'products',
  field: 'Size',
  kind: 'text',
};

describe('asking the owner', () => {
  it('pins the app’s revision and passes on the service’s own request', async () => {
    const { ask, invoke, capture, context, change } = await app(() => held);
    expect(await ask(size)).toMatchObject({ id: 'a1', tool: 'app.addField' });
    expect(invoke).toHaveBeenLastCalledWith(
      'app.addField',
      { list: 'Products', label: 'Size', kind: 'text', expectedRevision: 7 },
      context,
    );
    expect(capture).toHaveBeenCalledWith(
      'app.addField',
      ['held'],
      expect.any(Function),
    );
    await expect(ask(size)).rejects.toThrow('One change to the lists at a time');
    await expect(change.execute({} as never)).rejects.toThrow('approval');
  });
  it('turns a question, a collision or a refusal into words for the model', async () => {
    for (const [answer, message] of [
      [
        {
          status: 'clarification_required',
          summary: 'Which list did you mean?',
          candidates: [{ label: 'Orders' }, { label: 'Quotes' }],
        },
        'There are: Orders, Quotes.',
      ],
      [{ status: 'collision', summary: '“Size” is already used' }, 'already'],
      [new CookbookToolError('forbidden', 'Owners only.'), 'Owners only.'],
    ] as const) {
      const { ask } = await app(() => answer as CookbookToolResult);
      const error = await ask(size).catch((thrown) => thrown);
      expect(error).toMatchObject({ status: 400 });
      expect(error.message).toContain(message);
    }
  });
  it('points to app setup when the name belongs to a part that is off', async () => {
    const { ask } = await app(
      () => ({ status: 'collision', summary: '“Orders” is already used' }),
      ['app.describe', 'app.addList'],
    );
    await expect(ask({ action: 'add_list', newName: 'Orders' })).rejects.toThrow(
      'Review app setup again',
    );
    await expect(
      (
        await app(
          () => ({ status: 'collision', summary: '“Products” is used' }),
          ['app.describe', 'app.addList'],
        )
      ).ask({ action: 'add_list', newName: 'products' }),
    ).rejects.toThrow('“Products” is used');
  });
  it('treats a change that ran unasked as a fault', async () => {
    const { ask } = await app(() => ({ status: 'ok', summary: 'Added' }));
    await expect(ask(size)).rejects.toThrow('without the owner’s approval');
  });
  it('offers only what this person may do', async () => {
    const { change, ask } = await app(() => held);
    expect(change.aiTool.function.parameters).toMatchObject({
      properties: { action: { enum: ['add_field', 'undo'] } },
    });
    await expect(ask({ action: 'remove_list', list: 'x' })).rejects.toThrow();
    expect((await app(() => held, [])).tools).toEqual([]);
    expect(
      (await app(() => held, ['app.describe'])).tools.map(({ slug }) => slug),
    ).toEqual([LISTS_DESCRIBE]);
  });
});

it('undoes a list or field change, and nothing else', async () => {
  const row = (revision: number, type: string, rest = {}) => ({
    revision,
    status: 'applied',
    change: { type },
    ...rest,
  });
  const undo = async (...changes: unknown[]) => {
    const { ask, invoke } = await app(
      () => ({ ...held, summary: 'Undid change 5: x.' }),
      undefined,
      changes,
    );
    const outcome = await ask({ action: 'undo' }).catch(
      (error: Error) => error.message,
    );
    return invoke.mock.calls.some(([tool]) => tool === 'app.undo')
      ? 'asked'
      : outcome;
  };
  expect(await undo(row(5, 'add_field'))).toBe('asked');
  // A recipe or template is journalled as a whole document.
  expect(await undo(row(4, 'add_field'), row(5, 'import'))).toContain(
    'not to a list or field',
  );
  // Undone and abandoned rows are passed over, as the app itself does.
  expect(
    await undo(
      row(3, 'import'),
      row(4, 'add_field'),
      row(5, 'undo', { undoes: 4 }),
      row(6, 'add_field', { status: 'abandoned' }),
    ),
  ).toContain('not to a list or field');
  expect(
    await undo(
      row(3, 'add_field'),
      row(4, 'import'),
      row(5, 'undo', { undoes: 4 }),
    ),
  ).toBe('asked');
  const { change } = await app(() => held, ['app.describe', 'app.undo', 'app.addField']);
  expect(change.aiTool.function.parameters).toMatchObject({
    properties: { action: { enum: ['add_field'] } },
  });
});

it('describes lists in their labels only', async () => {
  const { tools } = await app(() => held);
  const run = { assertToolAllowed() {} } as unknown as PrincipalRun;
  expect(await tools[0].execute({ run, args: {} })).toEqual({
    lists: ['Customers', 'Products'],
  });
  expect(await tools[0].execute({ run, args: { list: 'customers' } })).toEqual({
    list: 'Customers',
    fields: [
      { name: 'Name', kind: 'text' },
      { name: 'Payment terms', kind: 'text', hidden: true },
      { name: 'Deposit', kind: 'money' },
    ],
  });
  await expect(
    tools[0].execute({ run, args: { list: 'Bees' } }),
  ).rejects.toThrow('There are: Customers, Products.');
});
