import { describe, expect, it } from 'vitest';
import { approvalDetails, changeProblem } from '../host/approval-details.js';
import {
  fitLocalTools,
  localAnswer,
  localConversation,
  localRecordsPrompt,
  localToolResult,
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
