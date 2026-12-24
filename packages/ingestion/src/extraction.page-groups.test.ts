import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { extractWithProviders } from './extraction-providers.js';
import type {
  ExtractionRequest,
  ExtractionResult,
} from './extraction-types.js';

const bytes = new TextEncoder().encode('%PDF-fixture');
const request = (maxOutputBytes = 1_000_000): ExtractionRequest => ({
  bytes,
  evidence: {
    mediaType: 'application/pdf',
    byteLength: bytes.byteLength,
    contentHash: createHash('sha256').update(bytes).digest('hex'),
  } as ExtractionRequest['evidence'],
  configurationRevision: 'test',
  limits: {
    maxBytes: 1_000,
    maxPages: 1_000,
    maxPixels: 1_000,
    maxOutputBytes,
    timeoutMs: 60_000,
    maxTokens: 10,
    workerHeapMb: 128,
  },
});

function reader(pageCount: number, extractText: ReturnType<typeof vi.fn>) {
  return {
    identity: { provider: 'fake', model: 'none', version: '1' },
    client: {
      checkCapabilities: async () => ({
        canExtractMetadata: true,
        canExtractText: true,
      }),
      extractMetadata: async () => ({ pageCount }),
      extractText,
      renderPages: async () => [],
    },
  } as never;
}

const pageText = async (_: unknown, { pages }: { pages: number[] }) =>
  pages.map((page) => `page ${page}`).join('\n\n');

describe('PDF pages read in groups', () => {
  it('opens the document once per group and keeps each page apart', async () => {
    const extractText = vi.fn(pageText);
    const result = await extractWithProviders(request(), {
      pdf: reader(120, extractText),
    });
    expect(extractText).toHaveBeenCalledTimes(3);
    expect(result.status).toBe('complete');
    expect(result.segments).toHaveLength(120);
    expect(result.segments[119]).toMatchObject({
      text: 'page 120',
      location: { kind: 'page', page: 120 },
    });
  });

  it('reads pages one by one when a group answer cannot be separated', async () => {
    const extractText = vi.fn(
      async (_: unknown, { pages }: { pages: number[] }) =>
        pages.length > 1 ? 'one block' : `page ${pages[0]}`,
    );
    const result = await extractWithProviders(request(), {
      pdf: reader(3, extractText),
    });
    expect(result.segments.map((segment) => segment.text)).toEqual([
      'page 1',
      'page 2',
      'page 3',
    ]);
  });

  it('keeps the groups already read when a later one stops the run', async () => {
    const stop = new AbortController();
    const seen: ExtractionResult[] = [];
    const extractText = vi.fn(
      async (source: unknown, options: { pages: number[] }) => {
        if (options.pages[0] > 50) stop.abort();
        return pageText(source, options);
      },
    );
    const result = await extractWithProviders(
      { ...request(), signal: stop.signal },
      { pdf: reader(120, extractText) },
      (partial) => seen.push(partial),
    );
    expect(result.status).toBe('partial');
    expect(result.segments).toHaveLength(50);
    expect(result.usage).toMatchObject({ pages: 50, pageCount: 120 });
    expect(seen.at(-1)?.segments).toHaveLength(50);
  });
});
