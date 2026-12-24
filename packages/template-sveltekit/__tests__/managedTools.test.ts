import { describe, expect, it, vi } from 'vitest';
import { MINOR_UNITS_HINT } from '@happyvertical/smrt-chat';
import { managedCookbookAI, plainAmountsAI } from '../host/managed-local-model.js';
import { approvalDetails, changeProblem } from '../host/approval-details.js';
import {
  checkedAnswer,
  convertAmounts,
  plainResult,
  fitLocalTools,
  localAnswer,
  localConversation,
  localRecordsPrompt,
  localToolResult,
  withPlainAmounts,
} from '../host/managed-tools.js';

const tool = (name: string, fields = 1) => ({
  name,
  description: `${name} records`,
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: Object.fromEntries(
      Array.from({ length: fields }, (_, index) => [
        `field${index}`,
        { type: 'string', description: 'd'.repeat(100), maxLength: 9 },
      ]),
    ),
  },
});
const isRead = (name: string) => name.endsWith('_read');

describe('what a downloaded model is shown of the lists', () => {
  const field = (label: string, more = {}) => ({
    name: label,
    label,
    type: 'text',
    hidden: false,
    ...more,
  });
  const described = (count: number) =>
    JSON.stringify({
      status: 'ok',
      lists: [
        ...Array.from({ length: count }, (_, at) => ({
          id: `@pkg:Built${at}`,
          label: `Built ${at}`,
          origin: 'pre-built',
          fields: Array.from({ length: 20 }, (_, n) => field(`Detail ${n}`)),
        })),
        {
          id: '@app:Suppliers',
          label: 'Suppliers',
          origin: 'yours',
          fields: [
            field('Name'),
            field('Profile Id'),
            field('Kind', { options: ['Farm', 'Mill'] }),
            field('Due', { type: 'datetime', hidden: true }),
          ],
        },
      ],
    });

  it('names every list, the person\u2019s own first, within its room', () => {
    const text = localToolResult(described(30), 3_000);
    expect(text.length).toBeLessThanOrEqual(3_000);
    const { lists } = JSON.parse(text);
    expect(lists).toHaveLength(31);
    expect(lists[0]).toEqual({
      list: 'Suppliers',
      fields: 'Name, Kind (Farm/Mill), Due (datetime, hidden)',
    });
    expect(lists[1].fields).toContain('Detail 19');
    expect(lists.at(-1)).toEqual({ list: 'Built 29' });
    expect(text).not.toContain('@app:');
  });
});

describe('tools offered to a downloaded model', () => {
  it('keeps field names that look like keywords, and drops what the app checks itself', () => {
    const [only] = fitLocalTools(
      [
        {
          name: 'a_create',
          parameters: {
            type: 'object',
            required: ['title'],
            properties: { title: { type: 'string', maxLength: 5 }, default: { type: 'string' } },
          },
        },
      ],
      isRead,
    );
    expect(only.parameters).toEqual({
      type: 'object',
      required: ['title'],
      properties: { title: { type: 'string' }, default: { type: 'string' } },
    });
  });

  it('gives up descriptions first, then removals, then changes, and lookups last', () => {
    const tools = [tool('a_create', 6), tool('a_delete', 6), tool('a_read', 6), tool('a_update', 6)];
    const names = (max: number) => fitLocalTools(tools, isRead, max).map(({ name }) => name);
    expect(JSON.stringify(fitLocalTools(tools, isRead, 100_000))).toContain('ddd');
    expect(names(1_600)).toEqual(tools.map(({ name }) => name));
    expect(JSON.stringify(fitLocalTools(tools, isRead, 1_600))).not.toContain('ddd');
    expect(names(1_000)).toEqual(['a_create', 'a_read', 'a_update']);
    expect(names(350)).toEqual(['a_read']);
  });

  it('offers the lists being talked about before the rest', () => {
    const tools = ['categories', 'equipment', 'suppliers'].flatMap((list) =>
      ['create', 'delete', 'update'].map((verb) => tool(`${list}_${verb}`, 6)),
    );
    const names = (about: string) =>
      fitLocalTools(tools, isRead, 1_000, about).map(({ name }) => name);
    expect(names('Delete the supplier Seed Co')).toEqual([
      'suppliers_create',
      'suppliers_delete',
      'suppliers_update',
    ]);
    expect(names('Which category?')).toContain('categories_delete');
    expect(names('')).not.toContain('suppliers_delete');
  });

  it('refuses a change to a record that changes nothing', async () => {
    const problem = (args: Record<string, unknown>, update = true) =>
      changeProblem(args, [], async () => null, { update });
    expect(await problem({ id: 'a' })).toMatch(/changes nothing/);
    expect(await problem({ id: 'a', phone: null })).toBeNull();
    expect(await problem({ id: 'a' }, false)).toBeNull();
  });

  it('keeps the descriptions of lookups when only some have to go', () => {
    const tools = [tool('a_create', 6), tool('a_delete', 6), tool('a_read', 6), tool('a_update', 6)];
    const described = (max: number) =>
      fitLocalTools(tools, isRead, max)
        .filter((entry) => JSON.stringify(entry).includes('ddd'))
        .map(({ name }) => name);
    expect(described(3_600)).toEqual(['a_create', 'a_read', 'a_update']);
    expect(described(2_300)).toEqual(['a_read']);
  });
});

describe('the conversation a downloaded model sees', () => {
  const earlier = [
    { role: 'system', content: 'Rules' },
    { role: 'user', content: 'Add Maple Cafe' },
    { role: 'assistant', content: 'Maple Cafe has been added.' },
    { role: 'user', content: 'Sell potatoes' },
    { role: 'assistant', content: 'To which customer?' },
  ];

  it('gives earlier turns as notes, never as answers to copy', () => {
    const seen = localConversation([...earlier, { role: 'user', content: 'Riverside' }]);
    expect(seen?.messages.map(({ role }) => role)).toEqual(['system', 'user']);
    const system = seen?.messages[0].content;
    expect(system).toContain('Owner: Add Maple Cafe');
    expect(system).toContain('You: To which customer?');
    expect(system).not.toContain('has been added');
  });

  it('keeps this exchange whole, with its instruction to answer now', () => {
    const calls = [{ id: '1', type: 'function', function: { name: 'a_read', arguments: '{}' } }];
    const seen = localConversation([
      ...earlier,
      { role: 'user', content: 'Riverside' },
      { role: 'assistant', content: '', tool_calls: calls },
      { role: 'tool', tool_call_id: '1', content: '[{"id":"x","tenantId":"t","email":null}]' },
      { role: 'user', content: 'Answer now' },
    ]);
    expect(seen?.latest).toBe('Riverside');
    expect(seen?.messages.slice(1)).toEqual([
      { role: 'user', content: 'Riverside' },
      { role: 'assistant', content: '', toolCalls: [{ id: '1', name: 'a_read', arguments: '{}' }] },
      { role: 'tool', toolCallId: '1', content: '[{"id":"x"}]' },
      { role: 'user', content: 'Answer now' },
    ]);
  });

  it('shows whole rows and says how many are missing', () => {
    const rows = Array.from({ length: 50 }, (_, id) => ({ id, name: 'n'.repeat(40) }));
    for (const value of [rows, { status: 'ok', stock: rows }]) {
      const text = localToolResult(JSON.stringify(value), 1_000);
      expect(text.length).toBeLessThanOrEqual(1_000);
      const seen = JSON.parse(text);
      const shown = (seen.rows ?? seen.stock).length;
      expect(shown).toBeGreaterThan(5);
      expect(seen.notShown).toBe(50 - shown);
    }
    expect(localToolResult('x'.repeat(50), 10)).toBe(`${'x'.repeat(10)}… (cut short)`);
  });
});

it('lists every value of a held change, by name', async () => {
  const names = new Map([['sku-1', 'Potatoes'], ['cust-1', 'Riverside Grocer']]);
  await expect(
    approvalDetails(
      {
        operationId: 'op',
        customerId: 'cust-1',
        taxExempt: false,
        email: '',
        lines: [{ skuId: 'sku-1', quantity: 5, unitPrice: 3 }, { skuId: 'gone', operationId: 'nested' }],
        sourceType: 'invoice',
        sourceId: '2026-12-22T10:00:31Z',
        effectiveAt: '2026-06-15T12:00:00Z',
        tags: [],
        address: {},
        note: 'n'.repeat(400),
      },
      async () => names,
    ),
  ).resolves.toEqual([
    { label: 'Customer', value: 'Riverside Grocer' },
    { label: 'Tax exempt', value: 'No' },
    { label: 'Email', value: '(empty)' },
    { label: 'Lines 1: Product', value: 'Potatoes' },
    { label: 'Lines 1: Quantity', value: '5' },
    { label: 'Lines 1: Unit price', value: '3' },
    { label: 'Lines 2: Product', value: 'Unknown record (gone)' },
    { label: 'Lines 2: Operation', value: 'Unknown record (nested)' },
    { label: 'Source type', value: 'invoice' },
    // An id that looks like a time is still shown as it is.
    { label: 'Source', value: '2026-12-22T10:00:31Z' },
    {
      label: 'Date',
      // Local time with its zone, never a bare UTC stamp.
      value: expect.stringMatching(/^Jun\.? 1[456], 2026, .*\d:\d\d.*[A-Z]/),
    },
    { label: 'Tags', value: '(empty)' },
    { label: 'Address', value: '(empty)' },
    { label: 'Note', value: `${'n'.repeat(300)}… (400 characters in all)` },
  ]);
});

it('shows an amount in its own currency, then the field\'s', async () => {
  const shown = async (args: Record<string, unknown>) =>
    (
      await approvalDetails(
        args,
        async () => new Map(),
        (field) => field === 'creditLimit',
        undefined,
        undefined,
        () => 'JPY',
      )
    ).find(({ label }) => label === 'Credit limit')?.value;
  // Yen have no minor unit; dollars have two digits of it.
  expect(await shown({ creditLimit: 125000 })).toBe('125000 JPY');
  expect(await shown({ creditLimit: 125000, currency: 'CAD' })).toBe(
    '1250.00 CAD',
  );
  expect(
    await shown({
      creditLimit: 125000,
      creditLimitCurrency: 'USD',
      currency: 'CAD',
    }),
  ).toBe('1250.00 USD');
});

it('sends a change that could not succeed back to the model', async () => {
  const records: Record<string, string[] | null> = {
    '@x/products:Sku': ['sku-1'],
    '@x/inventory:InventoryLocation': ['shed'],
    '@x/commerce:Order': ['order-1'],
    '@x/commerce:PurchaseOrder': [],
    // Not something this person may look up.
    '@x/commerce:Vendor': null,
  };
  const field = { type: 'string' };
  const schema = {
    type: 'object',
    additionalProperties: true,
    properties: { effectiveAt: field },
  } as const;
  const check = (
    args: Record<string, unknown>,
    options: Parameters<typeof changeProblem>[3] = { schema },
  ) =>
    changeProblem(
      args,
      Object.keys(records),
      async (model) => (records[model] ? new Set(records[model]) : null),
      options,
    );
  const effectiveAt = '2026-12-22T10:00:00Z';
  await expect(
    check({
      skuId: 'sku-1',
      locationId: 'shed',
      contractId: 'order-1',
      effectiveAt,
      sourceId: 'DELIVERY-1',
      vendorId: 'unseen',
      lotId: 'any',
    }),
  ).resolves.toBeNull();
  for (const [name, args] of Object.entries({
    skuId: { lines: [{ skuId: 'sku-1' }, { skuId: 'EGG' }] },
    locationId: { locationId: 'HENHOUSE' },
    contractId: { contractId: 'made-up' },
  }))
    await expect(check(args)).resolves.toMatch(new RegExp(`^${name} is not`));
  // A real record of the wrong kind.
  await expect(check({ skuId: 'shed' })).resolves.toMatch(/^skuId/);
  for (const wrong of ['2026-12-22', '2026-02-30T12:00:00Z'])
    await expect(check({ effectiveAt: wrong })).resolves.toMatch(
      /^effectiveAt must be a full UTC time/,
    );
  await expect(check({ effectiveAt: 20261222 })).resolves.toMatch(
    /effectiveAt must be string/,
  );
  // A list record's own id is checked against its own list.
  const model = '@x/products:Sku';
  await expect(check({ id: 'shed' }, { model })).resolves.toMatch(/^id/);
  await expect(check({ id: 'sku-1' }, { model })).resolves.toBeNull();
  await expect(check({ id: 'made-up' }, {})).resolves.toBeNull();
  // The owner's own link fields are not named for the id they hold.
  const uuid = '0f0f0f0f-1111-4222-8333-444444444444';
  const links = new Map([
    ['location', '@x/inventory:InventoryLocation'],
    ['hive', '@app/lists:Beehive'],
  ]);
  await expect(check({ location: 'shed' })).resolves.toBeNull();
  for (const made of [{ location: uuid }, { hive: 'North Field' }])
    await expect(check(made, { links })).resolves.toMatch(
      /links to a record in another list/,
    );
  // A list that cannot be looked up here is left to the save itself.
  await expect(check({ hive: uuid }, { links })).resolves.toBeNull();
  await expect(
    approvalDetails(
      { hive: uuid, location: '' },
      async () => new Map([[uuid, 'North Field']]),
      undefined,
      undefined,
      (name) => links.has(name),
    ),
  ).resolves.toEqual([
    { label: 'Hive', value: 'North Field' },
    { label: 'Location', value: '(empty)' },
  ]);
});

it('tells the model the time, the usual currency, and when recording is off', () => {
  const plain = localRecordsPrompt('2026-12-22');
  expect(plain).not.toMatch(/recording is off|undefined/);
  const told = localRecordsPrompt('2026-12-22', {
    now: '2026-12-22T22:10:00Z',
    currency: 'CAD',
    recordingOff: true,
  });
  expect(told).toContain('For effectiveAt use 2026-12-22T22:10:00Z');
  expect(told).toContain('Prices are in CAD');
  expect(told).toContain('"Turn on recording"');
});

it('leaves record ids out of an answer', () => {
  const id = '29f46dc6-e395-496f-98e6-1c7e268d5fe8';
  expect(localAnswer(`No. It still exists with ID ${id}. Anything else?`)).toBe(
    'No. It still exists. Anything else?',
  );
  expect(localAnswer(`Maple Cafe (${id}), Birch (ID: ${id})`)).toBe(
    'Maple Cafe, Birch',
  );
  expect(localAnswer('Eggs (42 dozen) with labels')).toBe(
    'Eggs (42 dozen) with labels',
  );
});

describe('checkedAnswer', () => {
  const months = {
    list: 'Past sales',
    rows: [
      { month: '2026-06', 'sum amount': '297.70 CAD' },
      { month: '2026-07', 'sum amount': '403.80 CAD' },
      { month: '2026-09', 'sum amount': '1378.30 CAD' },
    ],
    overall: [{ 'sum amount': '2079.80 CAD' }],
  };
  const check = (text: string, result: unknown = months) =>
    checkedAnswer(text, [
      { role: 'user', content: 'How did I do in 2026?' },
      { role: 'tool', content: JSON.stringify(result) },
    ]);
  const written = `Past sales:
- June 2026: 297.70 CAD
- July 2026: 403.80 CAD
- September 2026: 1378.30 CAD
- Total: 2079.80 CAD`;

  it('replaces a miscopied figure with the app’s own', () => {
    expect(check('You sold 318.80 CAD in July 2026.')).toBe(written);
  });
  it('replaces a real figure given to the wrong month', () => {
    expect(check('You sold 297.70 CAD in July 2026.')).toBe(written);
  });
    it('replaces swapped figures', () => {
    for (const text of [
      'June 2026 was 403.80 CAD and July 2026 was 297.70 CAD.',
      'July 2026 was best with 1378.30 CAD, ahead of September 2026.',
      'You sold 2,079.80 CAD in July 2026.',
    ])
      expect(check(text)).toBe(written);
  });
  it('writes a list of figures itself', () => {
    expect(
      check('June 2026: 297.70, July 2026: 403.80, September 2026: 1,378.30'),
    ).toBe(written);
  });
  it('keeps a short answer that matches', () => {
    for (const text of [
      'Your best month was September 2026, with 1,378.30 CAD.',
      'In all you sold 2,079.80 CAD.',
      'Two months were slower than July 2026.',
    ])
      expect(check(text)).toBe(text);
  });
  it('says so when a looked-up record does not hold the figure', () => {
    const rows = { list: 'Products', records: [{ price: '12.50 CAD' }] };
    expect(check('It costs 12.50 CAD.', rows)).toBe('It costs 12.50 CAD.');
    expect(check('It costs 21.50 CAD.', rows)).toMatch(/could not match/);
  });
  it('leaves an answer with no lookup alone', () => {
    expect(
      checkedAnswer('About 500.', [{ role: 'user', content: 'Hi' }]),
    ).toBe('About 500.');
  });
});

describe('amounts for a small model', () => {
  const money = { type: 'integer', description: `Price. ${MINOR_UNITS_HINT}` };
  const parameters = {
    type: 'object',
    properties: {
      creditLimit: money,
      quantity: { type: 'number' },
      currency: { type: 'string' },
      lines: {
        type: 'array',
        items: { type: 'object', properties: { unitPrice: money } },
      },
    },
  };
  it('asks for plain amounts and says nothing of cents', () => {
    const offered = JSON.stringify(withPlainAmounts({ parameters }));
    expect(offered).not.toContain('cents');
    expect(offered).toContain('12.50');
  });
  it('shows a change’s result in the amounts the model gave', () => {
    const result = (value: unknown) =>
      JSON.parse(plainResult(parameters, JSON.stringify(value)));
    expect(
      result({ data: { creditLimit: 50_000, quantity: 2 }, ok: true }),
    ).toEqual({ data: { creditLimit: 500, quantity: 2 }, ok: true });
    // A line takes the currency of the order it is on.
    const yen = { currency: 'JPY', lines: [{ unitPrice: 650 }] };
    expect(result(yen)).toEqual(yen);
    expect(plainResult(parameters, 'Not saved')).toBe('Not saved');
    expect(plainResult({}, '{"creditLimit":1}')).toBe('{"creditLimit":1}');
  });
  it('stores minor units, nested ones and other currencies included', () => {
    const convert = (args: unknown) =>
      JSON.parse(convertAmounts(parameters, JSON.stringify(args), 'minor'));
    expect(
      convert({ creditLimit: 500, quantity: 2, lines: [{ unitPrice: 6.5 }] }),
    ).toEqual({ creditLimit: 50_000, quantity: 2, lines: [{ unitPrice: 650 }] });
    expect(convert({ creditLimit: '19.99' })).toEqual({ creditLimit: 1999 });
    expect(convert({ creditLimit: 500, currency: 'JPY' })).toMatchObject({
      creditLimit: 500,
    });
        const yen = {
      properties: { price: money, priceCurrency: { default: 'JPY' } },
    };
    expect(convertAmounts(yen, '{"price":500}', 'minor')).toBe('{"price":500}');
    expect(convert({ creditLimit: 'lots' })).toEqual({ creditLimit: 'lots' });
  });
  it('gives a model on the owner’s own server plain amounts too', async () => {
    const made = (creditLimit: number) => ({
      id: 'call',
      type: 'function' as const,
      function: { name: 'edit', arguments: JSON.stringify({ creditLimit }) },
    });
    const inner = vi.fn(async (_messages: unknown, _options?: unknown) => ({
      content: '',
      finishReason: 'tool_calls' as const,
      toolCalls: [made(980)],
    }));
    const { toolCalls } = await plainAmountsAI({ chat: inner } as never).chat(
      [
        { role: 'user', content: 'Make it $980.' },
        { role: 'assistant', content: '', tool_calls: [made(1250)] },
      ] as never,
      {
        tools: [{ type: 'function', function: { name: 'edit', parameters } }],
      } as never,
    );
    expect(toolCalls).toEqual([made(98_000)]);
    const [messages, options] = inner.mock.calls[0];
    expect(messages).toMatchObject([{}, { tool_calls: [made(12.5)] }]);
    expect(JSON.stringify(options)).not.toContain('cents');
  });
  it('reads an amount in the currency the changed record already has', async () => {
    const price = {
      properties: {
        id: {},
        price: money,
        priceCurrency: { type: 'string', default: 'USD' },
      },
    };
    const ask = (name: string, args: unknown) =>
      plainAmountsAI(
        {
          chat: async () => ({
            content: '',
            toolCalls: [
              {
                id: 'call',
                type: 'function',
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          }),
        } as never,
        async (tool, id) =>
          tool === 'edit' && id === 'tokyo'
            ? { priceCurrency: 'JPY' }
            : undefined,
      )
        .chat(
          [{ role: 'user', content: 'Make it 500.' }] as never,
          {
            tools: [
              { type: 'function', function: { name: 'edit', parameters: price } },
            ],
          } as never,
        )
        .then(({ toolCalls }) => toolCalls![0].function);
    const stored = async (args: unknown) =>
      JSON.parse((await ask('edit', args)).arguments).price;
    expect(await stored({ id: 'tokyo', price: 500 })).toBe(500);
    expect(await stored({ id: 'boston', price: 500 })).toBe(50_000);
    expect(
      await stored({ id: 'tokyo', price: 500, priceCurrency: 'USD' }),
    ).toBe(50_000);
    // The app also knows it as `shop.edit`; unconverted, that must not run.
    expect((await ask('shop.edit', { id: 'boston', price: 500 })).name).toBe(
      'unknown_shop.edit',
    );
  });
  it('shows the model its own call back as it made it', () => {
    const made = JSON.stringify({ creditLimit: 12.5 });
    const kept = convertAmounts(parameters, made, 'minor');
    expect(convertAmounts(parameters, kept, 'plain')).toBe(made);
  });
});

it('shows the unit a quantity is counted in', async () => {
  const eggs = '29f46dc6-e395-496f-98e6-1c7e268d5fe8';
  const units = async () => new Map([[eggs, 'dozen']]);
  const quantity = async (line: Record<string, unknown>) =>
    (
      await approvalDetails(
        { lines: [{ skuId: eggs, quantity: 24, ...line }] },
        async () => new Map([[eggs, 'Eggs']]),
        undefined,
        units,
      )
    ).find(({ label }) => label.endsWith('Quantity'))?.value;
  expect(await quantity({})).toBe('24 dozen');
  expect(await quantity({ unit: 'each' })).toBe('24');
});

it('writes a report plainly', () => {
  const answer = checkedAnswer('Honey 1, Eggs 2, Kale 3', [
    { role: 'user', content: 'How many of each?' },
    {
      role: 'tool',
      content: JSON.stringify({
        list: 'Past sales',
        rows: [
          {
            product: 'Honey',
            unit: 'jar 500g',
            'sum amount': '499.70 CAD',
            'sum quantity': '35 jar 500g',
            count: 1,
          },
          { product: 'Kale', unit: 'bunch', 'average amount': '9.00 CAD' },
        ],
        overall: [{ 'sum amount': '508.70 CAD', count: 38 }],
      }),
    },
  ]);
  expect(answer).toBe(`Past sales:
- Honey: 499.70 CAD, 35 jar 500g (1 record)
- Kale, bunch: average 9.00 CAD
- Total: 508.70 CAD (38 records)`);
});

it('lets a model that was cut off answer without its tools', async () => {
  const asked: { tools: unknown[]; last: string }[] = [];
  const provider = {
    chat: async (request: {
      messages: { content: string }[];
      tools: unknown[];
    }) => {
      asked.push({
        tools: request.tools,
        last: request.messages.at(-1)!.content,
      });
      if (request.tools.length)
        throw Object.assign(new Error('cut'), { code: 'incomplete-reply' });
      return { text: 'You have two suppliers.', toolCalls: [] };
    },
  };
  const ai = managedCookbookAI({
    model: 'local',
    selected: async () => provider as never,
    permitted: async () => true,
    unavailable: () => new Error('unavailable'),
    tools: { isRead: () => true },
  });
  const messages = [{ role: 'user' as const, content: 'Which suppliers?' }];
  const reply = await ai.chat(messages, {
    tools: [
      {
        type: 'function',
        function: { name: 'suppliers_read', parameters: { type: 'object' } },
      },
    ],
  });
  expect(reply.content).toBe('You have two suppliers.');
  expect(asked.map(({ tools }) => tools.length)).toEqual([1, 0]);
  expect(asked[1].last).toContain('only if a result above says so');
});

it('never runs a tool the model was not offered', async () => {
  const call = { id: 'a', name: 'suppliers_delete', arguments: '{"id":"1"}' };
  let text = 'Done.';
  const ai = managedCookbookAI({
    model: 'local',
    selected: async () =>
      ({
        chat: async ({ tools }: { tools: unknown[] }) => {
          if (tools.length)
            throw Object.assign(new Error('cut'), { code: 'incomplete-reply' });
          return { text, toolCalls: [call] };
        },
      }) as never,
    permitted: async () => true,
    unavailable: () => new Error('unavailable'),
    tools: { isRead: () => true },
  });
  const ask = () =>
    ai.chat([{ role: 'user', content: 'Delete Hill Farm.' }], {
      tools: [
        {
          type: 'function',
          function: { name: 'suppliers_delete', parameters: { type: 'object' } },
        },
      ],
    });
  const reply = await ask();
  expect(reply.toolCalls).toBeUndefined();
  expect(reply.finishReason).toBe('stop');
  text = ' ';
  await expect(ask()).rejects.toThrow('unavailable');
});
