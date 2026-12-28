import { createDefinitionFetchers } from '@happyvertical/smrt-web';
import { describe, expect, it, vi } from 'vitest';
import { createRecipeScreensSource } from '../source.js';

const definition = {
  name: 'invoices',
  objectRef: 'shop:Invoice',
  className: 'Invoice',
  endpoint: '/invoices',
  fields: {},
  actions: ['list', 'documentLines', 'setDocumentLines'],
  toolDescriptors: [
    {
      action: 'documentLines',
      name: 'invoice_documentlines',
      description: '',
      inputSchema: {},
      readOnly: true,
      route: { method: 'GET', scope: 'item', path: ['lines'] },
    },
    {
      action: 'setDocumentLines',
      name: 'invoice_setdocumentlines',
      description: '',
      inputSchema: {},
      readOnly: false,
      route: {
        method: 'POST',
        scope: 'item',
        path: ['lines'],
        optionsBag: true,
      },
    },
  ],
} as unknown as Parameters<typeof createRecipeScreensSource>[0];

const sourceAnswering = (status: number, body: unknown) => {
  const fetchFn = vi.fn(
    async (_url: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status }),
  );
  const fetchers = createDefinitionFetchers(
    { name: 'invoices', endpoint: '/invoices' },
    '/api',
    fetchFn,
  );
  return { fetchFn, source: createRecipeScreensSource(definition, fetchers) };
};

describe('source.action', () => {
  it('uses the generated route and returns the result', async () => {
    const { source, fetchFn } = sourceAnswering(200, {
      action: 'documentLines',
      result: { lines: [] },
    });
    expect(await source.action?.('a/b', 'documentLines')).toEqual({
      lines: [],
    });
    expect(
      await source.action?.('1', 'setDocumentLines', { lines: [1] }),
    ).toBeDefined();
    const [read, write] = fetchFn.mock.calls;
    expect([read[0], read[1]?.method]).toEqual([
      '/api/invoices/a%2Fb/lines',
      'GET',
    ]);
    expect([write[0], write[1]?.method, write[1]?.body]).toEqual([
      '/api/invoices/1/lines',
      'POST',
      '{"lines":[1]}',
    ]);
  });

  it('refuses an action the model does not offer', async () => {
    const { source, fetchFn } = sourceAnswering(200, {});
    await expect(source.action?.('1', 'recordPayment')).rejects.toThrow(
      'does not offer',
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("rejects with the server's own reason", async () => {
    const { source } = sourceAnswering(400, {
      error: {
        ok: false,
        code: 'INVALID_MONEY_INPUT',
        message: 'Describe every line.',
        status: 400,
      },
    });
    await expect(
      source.action?.('1', 'setDocumentLines', { lines: [] }),
    ).rejects.toMatchObject({ publicMessage: 'Describe every line.' });
  });
});
