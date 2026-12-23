import { describe, expect, it } from 'vitest';
import { approvalDetails } from '../host/approval-details.js';
import {
  fitLocalTools,
  localConversation,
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
    { label: 'Tags', value: '(empty)' },
    { label: 'Address', value: '(empty)' },
    { label: 'Note', value: `${'n'.repeat(300)}… (400 characters in all)` },
  ]);
});
