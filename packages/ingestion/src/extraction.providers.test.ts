import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getPDFReader } from '@happyvertical/pdf';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { createSDKExtractionAdapter as AdapterFactory } from './extraction.js';
import { extractWithProviders } from './extraction-providers.js';
import {
  embeddedPDF,
  extractionRequest,
  fixtureIdentity,
  multipageTIFF,
  recordedToneWAV,
} from './test-support/extraction-fixtures.js';

async function builtAdapter(): Promise<typeof AdapterFactory> {
  const module = await import(
    /* @vite-ignore */ pathToFileURL(resolve('dist/server.js')).href
  );
  return module.createSDKExtractionAdapter;
}
describe('real local SDK provider integration (no remote quality claims)', () => {
  it('verifies frozen corpus digests and real scanned/mixed PDF page rendering', async () => {
    const root = new URL('./test-support/extraction-corpus/', import.meta.url);
    const manifest = JSON.parse(
      await readFile(new URL('manifest.json', root), 'utf8'),
    );
    for (const entry of manifest.entries) {
      const bytes = await readFile(new URL(entry.file, root));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(
        entry.sha256,
      );
      expect(bytes.byteLength).toBe(entry.byteLength);
    }
    expect(
      (await sharp(await readFile(new URL('scene.jpg', root))).metadata())
        .format,
    ).toBe('jpeg');
    for (const file of ['scanned.pdf', 'mixed.pdf']) {
      const client = await getPDFReader({
        provider: 'unpdf',
        enableOCR: false,
      });
      const result = await extractWithProviders(
        extractionRequest(
          await readFile(new URL(file, root)),
          'application/pdf',
        ),
        {
          pdf: {
            client,
            identity: { provider: 'unpdf', model: 'none', version: 'unknown' },
          },
          ocr: {
            identity: fixtureIdentity,
            capabilities: async () => ({
              canPerformOCR: true,
              supportedLanguages: [],
              supportedFormats: ['png'],
            }),
            performOCR: async ([image]) => {
              expect(
                (await sharp(image.data as Uint8Array).metadata()).format,
              ).toBe('png');
              return { text: 'Injected raster observation', confidence: 100 };
            },
          },
        },
      );
      expect(result.errors).toEqual([]);
      expect(result.status).toBe('complete');
      expect(result.segments.at(-1)?.text).toBe('Injected raster observation');
    }
  });
  it('extracts JSON source context through the built disposable adapter', async () => {
    const create = await builtAdapter();
    const adapter = create({ nativeMemoryIsolation: 'host-enforced' });
    const text = '{"captureSource":"document","captureId":"capture-1"}';
    const request = extractionRequest(Buffer.from(text), 'application/json');
    const result = await adapter.extract(request);
    expect(result.status).toBe('complete');
    expect(result.evidence).toEqual(request.evidence);
    expect(result.segments[0].text).toBe(text);
    expect(result.automaticActionEligible).toBe(false);
  });
  it('sends bounded oriented vision derivatives through the packaged child and installed SDK', async () => {
    let sent:
      | {
          messages: Array<{
            content: Array<{ type: string; image_url?: { url: string } }>;
          }>;
        }
      | undefined;
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      sent = JSON.parse(Buffer.concat(chunks).toString());
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          id: 'local-image',
          object: 'chat.completion',
          model: 'gpt-4o',
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: 'Synthetic visible worksheet',
              },
            },
          ],
        }),
      );
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No server');
    try {
      const create = await builtAdapter();
      const adapter = create({
        nativeMemoryIsolation: 'host-enforced',
        imageMode: 'vision',
        visionImageLimits: { maxEdge: 1024, maxEncodedBytes: 128 * 1024 },
        vision: {
          identity: { provider: 'openai', model: 'gpt-4o', version: 'fixture' },
          options: {
            type: 'openai',
            apiKey: 'local-fixture-only',
            baseUrl: `http://127.0.0.1:${address.port}/v1`,
            defaultModel: 'gpt-4o',
          },
        },
      });
      const bytes = await sharp({
        create: { width: 4000, height: 3000, channels: 3, background: 'white' },
      })
        .withMetadata({ orientation: 6 })
        .jpeg()
        .toBuffer();
      const input = extractionRequest(bytes, 'image/jpeg');
      input.limits.maxPixels = 12_000_000;
      input.limits.timeoutMs = 15_000;
      const result = await adapter.extract(input);
      expect(result.errors).toEqual([]);
      expect(result.status).toBe('complete');
      const url = sent?.messages[0].content.find(
        (part) => part.type === 'image_url',
      )?.image_url?.url;
      if (!url) throw new Error('Missing SDK image request');
      expect(url.startsWith('data:image/jpeg;base64,')).toBe(true);
      const derivative = Buffer.from(url.split(',')[1], 'base64');
      expect(derivative.length).toBeLessThanOrEqual(128 * 1024);
      const metadata = await sharp(derivative).metadata();
      expect([metadata.width, metadata.height]).toEqual([768, 1024]);
      expect(result.imagePreparations).toEqual([
        expect.objectContaining({
          maxEdge: 1024,
          maxEncodedBytes: 128 * 1024,
          sourceOrientation: 6,
          width: 768,
          height: 1024,
          encodedBytes: derivative.length,
        }),
      ]);
      expect(result.evidence).toEqual(input.evidence);
      expect(JSON.stringify(result)).not.toContain('local-fixture-only');
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
  it('extracts generated embedded PDF through actual installed PDF SDK', async () => {
    const client = await getPDFReader({ provider: 'unpdf', enableOCR: false });
    const result = await extractWithProviders(
      extractionRequest(embeddedPDF(), 'application/pdf'),
      {
        pdf: {
          client,
          identity: { provider: 'unpdf', model: 'none', version: 'unknown' },
        },
      },
    );
    expect(result.status).toBe('complete');
    expect(result.segments[0].text).toContain('Retained invoice 42');
    expect(result.segments[0].location).toEqual({ kind: 'page', page: 1 });
  });
  it('decodes two actual TIFF IFDs with sharp and keeps original-page mapping', async () => {
    const bytes = multipageTIFF();
    expect((await sharp(bytes).metadata()).pages).toBe(2);
    const pixels: number[] = [];
    const result = await extractWithProviders(
      extractionRequest(bytes, 'image/tiff'),
      {
        ocr: {
          identity: fixtureIdentity,
          capabilities: async () => ({
            canPerformOCR: true,
            supportedLanguages: [],
            supportedFormats: ['png'],
          }),
          performOCR: async ([image]) => {
            const decoded = await sharp(image.data as Uint8Array)
              .raw()
              .toBuffer();
            pixels.push(decoded[0]);
            return { text: `page ${pixels.length}`, confidence: 100 };
          },
        },
      },
    );
    expect(pixels).toEqual([255, 0]);
    expect(result.status).toBe('complete');
    // Decoder is real; OCR callback is explicitly injected, not provider accuracy.
    expect(result.segments.map((s) => s.location)).toEqual([
      { kind: 'page', page: 1 },
      { kind: 'page', page: 2 },
    ]);
  });
  it('runs actual installed PDF SDK in packaged disposable process', async () => {
    const create = await builtAdapter();
    const identity = {
      provider: 'unpdf',
      model: 'none',
      version: 'unknown',
      apiKey: 'child-identity-secret-marker',
    };
    const adapter = create({
      nativeMemoryIsolation: 'host-enforced',
      pdf: {
        provider: 'unpdf',
        identity,
      },
    });
    const result = await adapter.extract(
      extractionRequest(embeddedPDF(), 'application/pdf'),
    );
    expect(result.errors).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(
      'child-identity-secret-marker',
    );
    expect(Object.keys(result.segments[0].provenance).sort()).toEqual([
      'model',
      'provider',
      'version',
    ]);
    expect(result.segments[0].text).toContain('Retained invoice 42');
  });
  it('terminates a hung actual speech HTTP adapter and reports safe timeout', async () => {
    let received = false;
    const server = createServer((_request, _response) => {
      received = true;
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No server');
    try {
      const create = await builtAdapter();
      const adapter = create({
        nativeMemoryIsolation: 'host-enforced',
        speech: {
          identity: {
            provider: 'openai-compatible',
            model: 'test',
            version: 'unknown',
          },
          options: {
            type: 'openai-compatible',
            baseUrl: `http://127.0.0.1:${address.port}/v1`,
            model: 'test',
          },
        },
      });
      const request = extractionRequest(recordedToneWAV(), 'audio/wav');
      request.limits.timeoutMs = 5000;
      const result = await adapter.extract(request);
      expect(received).toBe(true);
      expect(result.status).toBe('failed');
      expect(result.errors).toContainEqual({
        category: 'timeout',
        location: { kind: 'source' },
      });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
  it('uses actual Unlimited-OCR HTTP SDK and discards its synthetic confidence', async () => {
    let requests = 0;
    const server = createServer((request, response) => {
      requests++;
      request.resume();
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [
            { message: { content: 'Local deterministic OCR response' } },
          ],
        }),
      );
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    try {
      const create = await builtAdapter();
      const adapter = create({
        nativeMemoryIsolation: 'host-enforced',
        ocr: {
          identity: {
            provider: 'unlimited-ocr',
            model: 'Unlimited-OCR',
            version: 'unknown',
          },
          options: {
            baseUrl: `http://127.0.0.1:${address.port}`,
            transport: 'direct',
            stream: false,
          },
        },
      });
      const bytes = await readFile(
        new URL('./test-support/extraction-corpus/scene.jpg', import.meta.url),
      );
      const result = await adapter.extract(
        extractionRequest(bytes, 'image/jpeg'),
      );
      expect(result.errors).toEqual([]);
      expect(requests).toBe(1);
      expect(result.segments).toHaveLength(1);
      expect(
        result.segments.every(
          (segment) => segment.confidence === null && segment.boxes === null,
        ),
      ).toBe(true);
      expect(result.automaticActionEligible).toBe(false);
      expect(result.capabilities[0]).toMatchObject({
        truncation: 'unknown',
        usage: 'unknown',
      });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
  it('retains a completed page when the next actual OCR HTTP call times out', async () => {
    const server = createServer((request, _response) => {
      request.resume();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    try {
      const create = await builtAdapter();
      const adapter = create({
        nativeMemoryIsolation: 'host-enforced',
        pdf: {
          provider: 'unpdf',
          identity: { provider: 'unpdf', model: 'none', version: 'unknown' },
        },
        ocr: {
          identity: {
            provider: 'unlimited-ocr',
            model: 'Unlimited-OCR',
            version: 'unknown',
          },
          options: {
            baseUrl: `http://127.0.0.1:${address.port}`,
            transport: 'direct',
            stream: false,
          },
        },
      });
      const bytes = await readFile(
        new URL('./test-support/extraction-corpus/mixed.pdf', import.meta.url),
      );
      const request = extractionRequest(bytes, 'application/pdf');
      request.limits.timeoutMs = 5000;
      const pending = adapter.extract(request);
      const excess = await adapter.extract(request);
      expect(excess.errors[0].category).toBe('limit');
      const result = await pending;
      expect(result.status).toBe('partial');
      expect(result.segments[0].text).toContain('Embedded first page');
      expect(result.errors).toContainEqual({
        category: 'timeout',
        location: { kind: 'source' },
      });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
  it('cancels before provider startup and refuses video without invoking a provider', async () => {
    const create = await builtAdapter();
    const adapter = create({ nativeMemoryIsolation: 'host-enforced' });
    const request = extractionRequest();
    request.signal = AbortSignal.abort();
    expect((await adapter.extract(request)).errors[0].category).toBe(
      'cancelled',
    );
    expect(
      (
        await adapter.extract(
          extractionRequest(Buffer.from('video'), 'video/mp4'),
        )
      ).status,
    ).toBe('unsupported');
  });
});
const hostConfig = {
  nativeMemoryIsolation: 'host-enforced',
  imageMode: 'vision',
  vision: { identity: fixtureIdentity },
  observeAnswerRegions: true,
  visionImageLimits: { maxEdge: 256, maxEncodedBytes: 32768 },
} as const;
async function hostFactory(): Promise<
  typeof import('./extraction.js').createHostVisionExtractionAdapter
> {
  return (
    await import(
      /* @vite-ignore */ pathToFileURL(resolve('dist/server.js')).href
    )
  ).createHostVisionExtractionAdapter;
}
async function photo() {
  return extractionRequest(
    await sharp({
      create: { width: 640, height: 320, channels: 3, background: 'white' },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer(),
    'image/jpeg',
  );
}
describe('host-bound vision with a disposable decoder', () => {
  it('authorizes one bounded, oriented photo and preserves pinned observations', async () => {
    const create = await hostFactory();
    const input = await photo();
    input.evidence.mediaType = ' IMAGE/JPEG; name=photo.jpg ';
    const calls: string[] = [];
    input.beforeProviderCall = async () => {
      calls.push('authorized');
    };
    let sent = '';
    const result = await create(hostConfig, {
      visionClient: {
        async chat(messages, options) {
          calls.push('chat');
          sent = JSON.stringify({ messages, options });
          return {
            finishReason: 'stop',
            model: fixtureIdentity.model,
            reasoning: 'private model metadata',
            content: JSON.stringify({
              observations: 'handwritten 7',
              observedRegions: {
                version: 1,
                coordinateSpace: 'display-oriented',
                regions: [{ id: 'a', text: '7', rect: [0.1, 0.1, 0.2, 0.2] }],
              },
            }),
          };
        },
      },
    }).extract(input);
    expect(result.errors).toEqual([]);
    expect(calls).toEqual(['authorized', 'chat']);
    const { messages, options } = JSON.parse(sent);
    expect(options).toEqual({
      signal: {},
      model: fixtureIdentity.model,
      maxTokens: input.limits.maxTokens,
    });
    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: expect.stringContaining('observedRegions') },
          {
            type: 'image_url',
            image_url: {
              url: expect.stringMatching(/^data:image\/jpeg;base64,/),
            },
          },
        ],
      },
    ]);
    const encoded = Buffer.from(
      messages[0].content[1].image_url.url.split(',')[1],
      'base64',
    );
    expect(encoded.length).toBeLessThanOrEqual(32768);
    expect(await sharp(encoded).metadata()).toMatchObject({
      width: 128,
      height: 256,
    });
    expect(result).toMatchObject({
      status: 'complete',
      evidence: input.evidence,
      imagePreparations: [
        {
          width: 128,
          height: 256,
          sourceOrientation: 6,
          encodedBytes: encoded.length,
        },
      ],
      segments: [
        {
          kind: 'observation',
          text: 'handwritten 7',
          provenance: fixtureIdentity,
          observedRegions: { regions: [{ text: '7' }] },
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('private model metadata');
  });
  it('never calls chat for forged content, PDFs, denied authority or plain text', async () => {
    const create = await hostFactory();
    let calls = 0;
    const adapter = create(hostConfig, {
      visionClient: {
        chat: async () => {
          calls++;
          throw new Error('Unexpected chat');
        },
      },
    });
    for (const type of ['image/jpeg', 'application/pdf']) {
      expect(
        (await adapter.extract(extractionRequest(embeddedPDF(), type))).status,
      ).toBe('unsupported');
    }
    const input = await photo();
    input.beforeProviderCall = async () => {
      throw new Error('revoked');
    };
    expect((await adapter.extract(input)).errors[0].category).toBe('cancelled');
    expect((await adapter.extract(extractionRequest())).status).toBe(
      'complete',
    );
    expect(calls).toBe(0);
  });
  it('cancels an in-flight host call and reports no observations', async () => {
    const create = await hostFactory();
    const controller = new AbortController();
    let cancelled = false;
    const result = await create(hostConfig, {
      visionClient: {
        async chat(_messages, options) {
          options?.signal?.addEventListener('abort', () => {
            cancelled = true;
          });
          controller.abort();
          return { content: 'too late', finishReason: 'stop' };
        },
      },
    }).extract({ ...(await photo()), signal: controller.signal });
    expect(cancelled).toBe(true);
    expect(result.errors[0].category).toBe('cancelled');
    expect(result.segments).toEqual([]);
  });
  it.each([
    ['limit', { content: 'partial', finishReason: 'length' }],
    ['limit', { content: 'x'.repeat(65537), finishReason: 'stop' }],
    [
      'malformed_output',
      { content: 'wrong', model: 'silent-fallback', finishReason: 'stop' },
    ],
    ['malformed_output', { content: 'wrong', finishReason: 'tool_calls' }],
  ] as const)('rejects incomplete or misrouted observations (%s)', async (category, reply) => {
    const create = await hostFactory();
    const result = await create(hostConfig, {
      visionClient: { chat: async () => reply },
    }).extract(await photo());
    expect(result.errors[0].category).toBe(category);
    expect(result.segments).toEqual([]);
  });
  it('restricts advisory budgets to desktop photo decoding with sufficient headroom', async () => {
    const create = await hostFactory();
    const sdk = await builtAdapter();
    const client = {
      visionClient: {
        chat: async () => ({
          content: 'visible',
          finishReason: 'stop' as const,
        }),
      },
    };
    const config = {
      ...hostConfig,
      nativeMemoryIsolation: {
        enforcement: 'advisory-host-budget' as const,
        memoryLimitBytes: 512 * 1024 * 1024,
      },
    };
    expect(() => sdk(config)).toThrow();
    expect(() => sdk(hostConfig)).toThrow();
    expect(() =>
      create(
        {
          ...hostConfig,
          vision: { ...hostConfig.vision, options: { type: 'openai' } },
        },
        client,
      ),
    ).toThrow();
    expect(() =>
      create({ ...config, maxConcurrentProcesses: 2 }, client),
    ).toThrow();
    expect(() =>
      create({ ...config, ocr: { identity: fixtureIdentity } }, client),
    ).toThrow();
    if (!['darwin', 'win32'].includes(process.platform)) {
      expect(() => create(config, client)).toThrow();
      return;
    }
    const input = await photo();
    expect((await create(config, client).extract(input)).status).toBe(
      'complete',
    );
    config.nativeMemoryIsolation.memoryLimitBytes = 128 * 1024 * 1024;
    expect(
      (await create(config, client).extract(input)).errors[0].category,
    ).toBe('limit');
  });
});
