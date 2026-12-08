import { describe, expect, it, vi } from 'vitest';
import {
  createManualSearchTool,
  createProductManual,
  type ManualEmbeddingProvider,
  manualSearchInstruction,
} from './index.js';

const chapters = [
  {
    id: 'invoices',
    title: 'Invoices',
    markdown:
      '# Invoices\n\n## Send an invoice\n\nOpen Invoices and select Send.',
  },
  {
    id: 'getting-started',
    title: 'Getting started',
    markdown:
      '## Set up an account\n\nSend an invitation. Invoices are available after setup.',
  },
];
const chapterUrl = (id: string) => `/help/${id}`;

describe('product manual', () => {
  it('renders Markdown and assigns the same unique anchors and URLs to search citations', async () => {
    const manual = createProductManual({
      chapters: [
        {
          id: 'office/invoices',
          title: 'Invoices',
          markdown: [
            '# Invoices',
            'Start here.',
            '## Intro',
            'A section called Intro.',
            '## Send an **invoice**',
            '1. Open Invoices.',
            '2. Select [Send][target].',
            '',
            '| State | Meaning |',
            '| --- | --- |',
            '| Sent | Emailed |',
            '',
            '~~~md',
            '## Example only',
            '~~~',
            '',
            '### Send an invoice',
            '[target]: /invoices',
            'Follow up on the invoice.',
            '## Send an invoice-2',
            'Another way to send an invoice.',
            '',
            'Café',
            '----',
            'Find receipts.',
          ].join('\n'),
        },
      ],
      chapterUrl: (id) => `/help?chapter=${encodeURIComponent(id)}`,
    });
    const chapter = manual.getChapter('office/invoices');
    expect(chapter?.sections.map(({ id, level }) => [id, level])).toEqual([
      ['intro', null],
      ['intro-2', 2],
      ['send-an-invoice', 2],
      ['send-an-invoice-2', 3],
      ['send-an-invoice-2-2', 2],
      ['café', 2],
    ]);
    const invoiceSection = chapter?.sections[2];
    expect(invoiceSection?.html).toContain('<ol>');
    expect(invoiceSection?.html).toContain('<table>');
    expect(invoiceSection?.html).toContain('<a href="/invoices">Send</a>');
    expect(invoiceSection?.html).toContain('## Example only');
    const results = await manual.search('invoice emailed');
    expect(results[0]).toMatchObject({
      chapterId: 'office/invoices',
      chapterTitle: 'Invoices',
      heading: 'Send an invoice',
      url: invoiceSection?.url,
    });
    expect(results[0].text).toContain('2. Select [Send][target].');
    expect((await manual.search('receipts'))[0].url).toBe(
      '/help?chapter=office%2Finvoices#caf%C3%A9',
    );
    expect(manual.getChapter('unknown')).toBeUndefined();
  });

  it('escapes raw markup and rejects unsafe link and image sources', () => {
    const manual = createProductManual({
      chapters: [
        {
          id: 'links',
          title: 'Links',
          markdown: [
            '## Safe links',
            '<img src=x onerror=alert(1)>',
            '[escape](java&#x73;cript:alert%281%29)',
            '[remote](//example.com/path)',
            '![unsafe](data:image/png;base64,AAAA)',
            '[allowed](/help)',
            '[docs](https://example.com/docs)',
          ].join('\n'),
        },
      ],
      chapterUrl,
    });
    const html = manual.getChapter('links')?.sections[0].html;
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('<img');
    expect(html).not.toMatch(/href="(?:javascript:|\/\/)/);
    expect(html).toContain('<a href="/help">allowed</a>');
    expect(html).toContain('<a href="https://example.com/docs">docs</a>');
  });

  it.each([
    '//example.com',
    'javascript:alert(1)',
    '/\\example.com',
    '/help#anchor',
    '/\t/example.com',
    'help',
  ])('rejects an invalid chapter URL %j', (url) => {
    expect(() =>
      createProductManual({ chapters, chapterUrl: () => url }),
    ).toThrow('root-relative');
  });

  it('rejects duplicate chapter IDs and URLs and blank titles', () => {
    expect(() =>
      createProductManual({
        chapters: [chapters[0], chapters[0]],
        chapterUrl,
      }),
    ).toThrow('Duplicate manual chapter id');
    expect(() =>
      createProductManual({
        chapters,
        chapterUrl: () => '/help',
      }),
    ).toThrow('Duplicate manual chapter URL');
    expect(() =>
      createProductManual({
        chapters: [{ ...chapters[0], title: ' ' }],
        chapterUrl,
      }),
    ).toThrow('non-empty id and title');
  });

  it('matches ordinary how-to questions by keyword, boosts headings and handles misses and limits', async () => {
    const manual = createProductManual({ chapters, chapterUrl });
    expect(manual.chapters).toEqual([
      { id: 'invoices', title: 'Invoices', url: '/help/invoices' },
      {
        id: 'getting-started',
        title: 'Getting started',
        url: '/help/getting-started',
      },
    ]);
    const invoice = await manual.search('How do I send invoices?');
    expect(invoice.map(({ chapterId }) => chapterId)).toEqual([
      'invoices',
      'getting-started',
    ]);
    expect(
      (await manual.search('How do I set up my account?'))[0].chapterId,
    ).toBe('getting-started');
    expect(await manual.search('uncovered topic')).toEqual([]);
    expect(await manual.search('   ')).toEqual([]);
    expect(await manual.search('send invoices', 0)).toEqual([]);
    expect(await manual.search('send invoices', Number.NaN)).toEqual([]);
    expect(await manual.search('send invoices', 1)).toEqual(
      invoice.slice(0, 1),
    );

    const longManual = createProductManual({
      chapters: [
        {
          id: 'many',
          title: 'Many',
          markdown: Array.from(
            { length: 8 },
            () => `## Inventory\n\n${'x'.repeat(4_000)}`,
          ).join('\n'),
        },
      ],
      chapterUrl,
    });
    const capped = await longManual.search('inventory', 1000);
    expect(capped).toHaveLength(5);
    expect(capped[0]).toMatchObject({
      url: '/help/many#inventory',
      text: 'x'.repeat(3_000),
    });
    expect(capped[4].url).toBe('/help/many#inventory-5');
  });
});

describe('embedding retrieval', () => {
  it('starts one bounded background pass for concurrent searches, then matches a paraphrase', async () => {
    const batchSizes: number[] = [];
    let releaseBatch: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      releaseBatch = resolve;
    });
    const requests: (readonly string[])[] = [];
    const embed: ManualEmbeddingProvider = async (texts) => {
      requests.push(texts);
      if (texts[0].includes('\n')) {
        batchSizes.push(texts.length);
        await blocked;
      }
      return texts.map((text) =>
        /invoice|bill clients/.test(text) ? [1, 0] : [0, 1],
      );
    };
    const manual = createProductManual({
      chapters: [
        ...chapters,
        ...Array.from({ length: 18 }, (_, index) => ({
          id: `dummy-${index}`,
          title: 'Other',
          markdown: `## Settings\n\n${'z'.repeat(4_000)}`,
        })),
      ],
      chapterUrl,
      embed,
    });
    const first = await Promise.all([
      manual.search('send invoices'),
      manual.search('bill clients'),
    ]);
    expect(first[0][0].url).toBe('/help/invoices#send-an-invoice');
    expect(first[1]).toEqual([]);
    expect(batchSizes).toEqual([16]);
    releaseBatch();
    await vi.waitFor(() => expect(batchSizes).toEqual([16, 4]));
    const paraphrase = await manual.search('bill clients');
    expect(paraphrase[0].url).toBe('/help/invoices#send-an-invoice');
    await manual.search('q'.repeat(1_000));
    expect(requests.at(-1)?.[0]).toHaveLength(512);
    expect(requests.flat().every((text) => text.length <= 3_000)).toBe(true);
  });

  it.each<ManualEmbeddingProvider>([
    async () => {
      throw new Error('offline');
    },
    async () => [],
    async () => [[1], [Number.NaN]],
    async () => [[1], [1, 0]],
    async () => [[0], [0]],
  ])('uses keywords when the passage index fails or gives malformed vectors', async (embed) => {
    const provider = vi.fn(embed);
    const manual = createProductManual({
      chapters,
      chapterUrl,
      embed: provider,
    });
    expect((await manual.search('send invoices'))[0].chapterId).toBe(
      'invoices',
    );
    expect((await manual.search('send invoices'))[0].chapterId).toBe(
      'invoices',
    );
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it('uses keywords when the query vector is invalid or too slow and bounds simultaneous provider calls', async () => {
    const stalled = new Promise<readonly (readonly number[])[]>(() => {});
    const provider = vi
      .fn<ManualEmbeddingProvider>()
      .mockResolvedValueOnce([
        [1, 0],
        [0, 1],
      ])
      .mockResolvedValueOnce([[1]])
      .mockImplementation(() => stalled);
    const manual = createProductManual({
      chapters,
      chapterUrl,
      embed: provider,
    });
    await manual.search('send invoices');
    expect((await manual.search('send invoices'))[0].chapterId).toBe(
      'invoices',
    );
    expect(provider).toHaveBeenCalledTimes(2);
    const results = await Promise.all(
      Array.from({ length: 7 }, () => manual.search('send invoices')),
    );
    expect(results.every((result) => result[0].chapterId === 'invoices')).toBe(
      true,
    );
    expect(provider).toHaveBeenCalledTimes(6);
    await manual.search('send invoices');
    expect(provider).toHaveBeenCalledTimes(6);
  });
});

describe('assistant tool', () => {
  it('checks the current host permission before retrieval on every execution', async () => {
    const manual = createProductManual({ chapters, chapterUrl });
    const search = vi.spyOn(manual, 'search');
    const canReadManual = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('authorization unavailable'))
      .mockResolvedValue(true);
    const tool = createManualSearchTool(manual, canReadManual);
    const input = { query: 'Send an invoice', limit: 1 };
    expect(tool.name).toBe('manual_search');
    expect(tool.parameters.required).toEqual(['query']);
    expect(await tool.execute(input)).toEqual({ results: [] });
    expect(search).not.toHaveBeenCalled();
    expect((await tool.execute(input)).results[0].url).toBe(
      '/help/invoices#send-an-invoice',
    );
    expect(await tool.execute(input)).toEqual({ results: [] });
    expect(await tool.execute({ query: 42 })).toEqual({ results: [] });
    expect(await tool.execute({ query: 'Send', limit: 'many' })).toEqual({
      results: [],
    });
    expect(search).toHaveBeenCalledTimes(1);

    const instruction = manualSearchInstruction({ productName: 'Example App' });
    expect(instruction).toContain('call manual_search first');
    expect(instruction).toContain('Example App');
    expect(instruction).toContain('Help link');
    expect(instruction).toContain('does not cover it');
    expect(
      manualSearchInstruction({
        productName: 'Example App',
        manualName: 'Guide',
      }),
    ).toContain('Guide link');
  });
});
