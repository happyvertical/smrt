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
    expect(capped[0].url).toBe('/help/many#inventory');
    expect(capped.every(({ text }) => text.length <= 3_000)).toBe(true);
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
          markdown: `## Settings\n\n${'z'.repeat(1_000)}`,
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

describe('review regression', () => {
  it('keeps heading-only Help anchors and retrieves child steps by their ancestors', async () => {
    const embed = vi.fn<ManualEmbeddingProvider>(async (texts) =>
      texts.map(() => [1]),
    );
    const manual = createProductManual({
      chapters: [
        {
          id: 'billing',
          title: 'Billing',
          markdown: [
            '## Send an invoice',
            '### Office',
            '#### First time',
            'Select Share and enter the address.',
            '### Phone',
            'Open the mobile app.',
          ].join('\n\n'),
        },
      ],
      chapterUrl,
      embed,
    });
    expect(manual.getChapter('billing')?.sections.map(({ id }) => id)).toEqual([
      'send-an-invoice',
      'office',
      'first-time',
      'phone',
    ]);
    expect(await manual.search('send an invoice office', 1)).toEqual([
      {
        chapterId: 'billing',
        chapterTitle: 'Billing',
        heading: 'First time',
        text: 'Select Share and enter the address.',
        url: '/help/billing#first-time',
      },
    ]);
    const corpus = embed.mock.calls[0][0];
    expect(corpus).toHaveLength(2);
    expect(corpus[0]).toContain('Send an invoice\nOffice\nFirst time');
    expect(corpus[1]).toContain('Send an invoice\nPhone');
    expect(corpus[1]).not.toContain('Office');
  });

  it('applies the host similarity floor to intermediate cosine scores', async () => {
    const embed: ManualEmbeddingProvider = async (texts) =>
      texts.map((text) => {
        if (text === 'receivables') return [1, 0];
        const score = text.includes('invoice') ? 0.4 : 0.25;
        return [score, Math.sqrt(1 - score * score)];
      });
    const defaults = createProductManual({ chapters, chapterUrl, embed });
    const configured = createProductManual({
      chapters,
      chapterUrl,
      embed,
      minimumSimilarity: 0.3,
    });
    expect(await defaults.search('receivables')).toEqual([]);
    expect(await configured.search('receivables')).toEqual([]);
    expect(await defaults.search('receivables')).toEqual([]);
    expect(
      (await configured.search('receivables')).map(
        ({ chapterId }) => chapterId,
      ),
    ).toEqual(['invoices']);
    for (const minimumSimilarity of [
      -1,
      1.1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(() =>
        createProductManual({ chapters, chapterUrl, embed, minimumSimilarity }),
      ).toThrow('minimumSimilarity');
    }
    for (const minimumSimilarity of [0, 1]) {
      expect(() =>
        createProductManual({ chapters, chapterUrl, embed, minimumSimilarity }),
      ).not.toThrow();
    }
    const exact = createProductManual({
      chapters: [chapters[0]],
      chapterUrl,
      embed: async (texts) => texts.map(() => [1, 1]),
      minimumSimilarity: 1,
    });
    expect(await exact.search('receivables')).toEqual([]);
    expect((await exact.search('receivables'))[0].chapterId).toBe('invoices');
  });

  it('retrieves the late matched Markdown instead of truncating long sections', async () => {
    const tail = '7. Select **Quarantine label** before release.';
    const embed = vi.fn<ManualEmbeddingProvider>(async (texts) =>
      texts.map((text) =>
        /Quarantine label|isolate the shipment/.test(text) ? [1, 0] : [0, 1],
      ),
    );
    const manual = createProductManual({
      chapters: [
        {
          id: 'shipping',
          title: 'Shipping',
          markdown: [
            '## Inspect inventory',
            ...Array.from(
              { length: 250 },
              () => 'Follow the standard inventory checks.',
            ),
            tail,
            ...Array.from(
              { length: 5 },
              (_, index) =>
                `## Inventory station ${index + 1}\nCheck the station supplies.`,
            ),
          ].join('\n\n'),
        },
      ],
      chapterUrl,
      embed,
    });
    const [keyword] = await manual.search('quarantine label', 1);
    expect(keyword).toMatchObject({
      heading: 'Inspect inventory',
      url: '/help/shipping#inspect-inventory',
    });
    expect(keyword.text).toContain(tail);
    expect(keyword.text.length).toBeLessThanOrEqual(3_000);
    expect(manual.getChapter('shipping')?.sections[0].html).toContain(
      '<strong>Quarantine label</strong>',
    );

    await vi.waitFor(() =>
      expect(embed.mock.calls.flat(2).some((text) => text.includes(tail))).toBe(
        true,
      ),
    );
    const [semantic] = await manual.search('isolate the shipment', 1);
    expect(semantic).toEqual(keyword);
    expect(embed.mock.calls.flat(2).every((text) => text.length <= 3_000)).toBe(
      true,
    );

    const many = await manual.search('inventory', 5);
    expect(many).toHaveLength(5);
    expect(new Set(many.map(({ url }) => url)).size).toBe(5);
  });

  it('ignores apostrophe fragments while retaining possessives and meaningful short terms', async () => {
    const manual = createProductManual({
      chapters: [
        {
          id: 'settings',
          title: 'Settings',
          markdown:
            "## Customer's access\n\nDon’t edit the customer’s PO or X7 access code.",
        },
      ],
      chapterUrl,
    });
    for (const query of [
      "What's the weather?",
      'What’s the weather?',
      "I don't know the weather",
      'I can’t tell the weather',
    ]) {
      expect(await manual.search(query)).toEqual([]);
    }
    for (const query of ['customer', 'PO', 'X7']) {
      expect((await manual.search(query))[0].url).toBe(
        '/help/settings#customers-access',
      );
    }
  });
});

describe('recall regression', () => {
  const opening = '1. Open the dashboard and select Active.';
  const tail = '8. Archive the final packet.';
  const headingQuery = 'How do I close a job?';
  const titleQuery = 'Work orders';
  const bodyQuery = 'close a job and archive';
  const semanticQuery = 'finish the paperwork';
  const longProcedure = [
    {
      id: 'work-orders',
      title: 'Work orders',
      markdown: [
        '## Close a job',
        opening,
        ...Array.from(
          { length: 55 },
          () =>
            '   Check the listed details before proceeding to the next screen.',
        ),
        tail,
      ].join('\n\n'),
    },
  ];

  it.each([
    false,
    true,
  ])('starts at the beginning for heading and title matches (embeddings enabled: %s)', async (withEmbeddings) => {
    const embed = vi.fn<ManualEmbeddingProvider>(async (texts) =>
      texts.map((text) => {
        if (text.includes(opening) || text === bodyQuery) return [0, 1];
        return [1, 0];
      }),
    );
    const manual = createProductManual({
      chapters: longProcedure,
      chapterUrl,
      embed: withEmbeddings ? embed : undefined,
    });
    if (withEmbeddings) {
      await manual.search('uncovered topic');
      expect(embed.mock.calls[0][0].length).toBeGreaterThan(1);
    }
    for (const query of [headingQuery, titleQuery]) {
      const [match] = await manual.search(query, 1);
      expect(match.url).toBe('/help/work-orders#close-a-job');
      expect(match.text).toContain(opening);
      expect(match.text).not.toContain(tail);
    }

    const [specific] = await manual.search(bodyQuery, 1);
    expect(specific.text).toContain(tail);
    expect(specific.url).toBe('/help/work-orders#close-a-job');
    if (withEmbeddings) {
      const [paraphrase] = await manual.search(semanticQuery, 1);
      expect(paraphrase).toEqual(specific);
    }
  });

  it('finds elided words and names while ignoring one-letter prefixes and English contraction fragments', async () => {
    const manual = createProductManual({
      chapters: [
        {
          id: 'accounting',
          title: 'Comptabilité',
          markdown: [
            '## Articles',
            "Ouvrez l'inventaire.",
            '## Pièces',
            'Imprimez le contenu d’une facture.',
            '## Personnel',
            'Envoyez le formulaire à O’Brien.',
            '## Accès',
            "You shouldn't've edited the customer’s PO or X7 access code.",
          ].join('\n\n'),
        },
      ],
      chapterUrl,
    });
    for (const [query, anchor] of [
      ['inventaire', 'articles'],
      ['facture', 'pièces'],
      ['Brien', 'personnel'],
      ['customer', 'accès'],
      ['PO', 'accès'],
      ['X7', 'accès'],
    ]) {
      expect((await manual.search(query))[0]?.url).toBe(
        `/help/accounting#${encodeURIComponent(anchor)}`,
      );
    }
    for (const query of [
      'l',
      'o',
      'What’s the weather?',
      "I shouldn't've checked the weather",
    ]) {
      expect(await manual.search(query)).toEqual([]);
    }
  });
});

describe('heading vocabulary regression', () => {
  const opening =
    '1. To close the job, open the dashboard at the dispatch desk.';
  const tail =
    '8. Archive the packet when the job is closed at the dispatch desk.';
  const bodyQuery = 'close a job and archive';
  const mixedParaphrase = 'finish the paperwork for this order';
  const longProcedure = [
    {
      id: 'work-orders',
      title: 'Work orders',
      markdown: [
        '## Dispatch desk',
        '### Close a job',
        opening,
        ...Array.from(
          { length: 55 },
          () =>
            'Check the listed details before proceeding to the next screen.',
        ),
        tail,
      ].join('\n\n'),
    },
  ];
  const embed: ManualEmbeddingProvider = async (texts) =>
    texts.map((text) =>
      text.includes(opening) || text === bodyQuery ? [0, 1] : [1, 0],
    );

  it.each([
    false,
    true,
  ])('keeps the opening when heading words recur in several chunks (embeddings enabled: %s)', async (withEmbeddings) => {
    const manual = createProductManual({
      chapters: longProcedure,
      chapterUrl,
      embed: withEmbeddings ? embed : undefined,
    });
    if (withEmbeddings) await manual.search('calibration');
    for (const query of [
      'how do I close a job',
      'how do I close a job at the dispatch desk for work orders',
    ]) {
      const [match] = await manual.search(query, 1);
      expect.soft(match.text).toContain(opening);
      expect.soft(match.text).not.toContain(tail);
      expect(match.url).toBe('/help/work-orders#close-a-job');
    }
    const [specific] = await manual.search(bodyQuery, 1);
    expect(specific.text).toContain(tail);
    expect(specific.url).toBe('/help/work-orders#close-a-job');
  });

  it('keeps the nearest excerpt when a semantic paraphrase shares only one title term', async () => {
    const manual = createProductManual({
      chapters: longProcedure,
      chapterUrl,
      embed,
    });
    await manual.search('calibration');
    const [match] = await manual.search(mixedParaphrase, 1);
    expect(match.text).toContain(tail);
    expect(match.url).toBe('/help/work-orders#close-a-job');
  });

  const extraWordQuery = 'how do I close a job today';

  it('starts at the opening for a partial heading match with no embeddings', async () => {
    const manual = createProductManual({ chapters: longProcedure, chapterUrl });
    const [match] = await manual.search(extraWordQuery, 1);
    expect(match.text).toContain(opening);
    expect(match.url).toBe('/help/work-orders#close-a-job');
  });

  it.each([
    false,
    true,
  ])('starts at the opening with a cold index or no semantic match in this section (match elsewhere: %s)', async (matchElsewhere) => {
    const embed = vi.fn<ManualEmbeddingProvider>(async (texts) =>
      texts.map((text) =>
        text === extraWordQuery ||
        (matchElsewhere && text.includes('Track procurement'))
          ? [1, 0]
          : [0, 1],
      ),
    );
    const manual = createProductManual({
      chapters: [
        ...longProcedure,
        {
          id: 'purchasing',
          title: 'Purchasing',
          markdown: '## Track procurement\n\nRecord incoming shipments.',
        },
      ],
      chapterUrl,
      embed,
    });
    const cold = await manual.search(extraWordQuery);
    expect.soft(cold[0].text).toContain(opening);
    expect(cold).toHaveLength(1);
    expect(embed).toHaveBeenCalledTimes(1);
    const warm = await manual.search(extraWordQuery);
    const section = warm.find(({ chapterId }) => chapterId === 'work-orders');
    expect.soft(section?.text).toContain(opening);
    expect(section?.url).toBe('/help/work-orders#close-a-job');
    expect(embed).toHaveBeenLastCalledWith([extraWordQuery]);
    expect(warm.some(({ chapterId }) => chapterId === 'purchasing')).toBe(
      matchElsewhere,
    );
  });
});

describe('strict lexical evidence for on-device Help', () => {
  it('uses only keyword coverage and deduplicates real section citations', () => {
    const embed = vi.fn();
    const manual = createProductManual({
      chapters: [
        {
          id: 'imports',
          title: 'Imports',
          markdown:
            '# Imports\n\n## Workbooks\n\nUpload a workbook before mapping columns.',
        },
      ],
      chapterUrl,
      embed,
    });
    const query = 'Where do I upload workbooks?';
    const results = manual.searchLexicalEvidence(query, 3);
    expect(results.map(({ url }) => url)).toEqual(['/help/imports#workbooks']);
    expect(manual.searchLexicalEvidence(query, 3)).toEqual(results);
    expect(manual.searchLexicalEvidence('Upload an encrypted video.')).toEqual(
      [],
    );
    expect(manual.searchLexicalEvidence('How do I?')).toEqual([]);
    expect(embed).not.toHaveBeenCalled();
  });
});
