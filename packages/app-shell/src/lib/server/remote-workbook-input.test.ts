import { createHash } from 'node:crypto';
import {
  createSheet,
  createWorkbook,
  getSpreadsheets,
} from '@happyvertical/spreadsheets';
import { afterEach, expect, it, vi } from 'vitest';
import {
  downloadRemoteWorkbook,
  remoteWorkbookOrigins,
  remoteWorkbookUrl,
} from './remote-workbook-input.ts';

const origin = 'https://attachments.example.test';
const origins = remoteWorkbookOrigins([origin]);
const file = {
  file_id: 'file-1',
  download_url: `${origin}/workbook?signature=private-token`,
};

afterEach(() => vi.unstubAllGlobals());

it('requires a documented file object and an exact approved HTTPS origin', () => {
  expect(remoteWorkbookUrl(file, origins).href).toBe(file.download_url);
  for (const input of [
    null,
    { download_url: file.download_url },
    { ...file, file_id: '' },
    { ...file, download_url: 5 },
    { ...file, file_name: {} },
    { ...file, mime_type: 'text/html' },
    { ...file, extra: 'token' },
    ...[
      'https://attachments.example.test.invalid/workbook',
      'https://attachments.example.test:8443/workbook',
      'http://attachments.example.test/workbook',
      'https://user@attachments.example.test/workbook',
      `${origin}/workbook#fragment`,
    ].map((download_url) => ({ ...file, download_url })),
  ])
    expect(() => remoteWorkbookUrl(input, origins)).toThrow('invalid_file');
  expect(() => remoteWorkbookOrigins([`${origin}/path`])).toThrow();
  expect(() => remoteWorkbookUrl(file, remoteWorkbookOrigins([]))).toThrow();
});

it('transfers a real XLSX larger than 16 KiB in multiple chunks', async () => {
  const sheet = createSheet('Orders');
  sheet.cells.set(1, 1, { type: 'text', value: 'Order number' });
  for (let i = 2; i <= 700; i++)
    sheet.cells.set(i, 1, {
      type: 'text',
      value: createHash('sha256').update(String(i)).digest('hex'),
    });
  const xlsx = await getSpreadsheets({ type: 'xlsx' });
  const bytes = await xlsx.write(createWorkbook([sheet]));
  expect(bytes.byteLength).toBeGreaterThan(16 * 1024);
  const fetch = vi.fn(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.subarray(0, 100));
            controller.enqueue(bytes.subarray(100));
            controller.close();
          },
        }),
        { headers: { 'content-type': 'application/octet-stream' } },
      ),
  );
  vi.stubGlobal('fetch', fetch);

  const received = await downloadRemoteWorkbook(
    remoteWorkbookUrl(file, origins),
    5 * 1024 * 1024,
  );
  expect(received).toEqual(bytes);
  expect(fetch).toHaveBeenCalledWith(
    new URL(file.download_url),
    expect.objectContaining({
      redirect: 'error',
      credentials: 'omit',
      signal: expect.any(AbortSignal),
    }),
  );
  const book = await xlsx.read(received, {
    maxInputBytes: 5 * 1024 * 1024,
    maxCells: 1000,
  });
  expect(book.sheets[0].cells.get(700, 1)?.value).toBe(
    sheet.cells.get(700, 1)?.value,
  );
});

it('caps both declared and streamed bytes and cancels an oversized body', async () => {
  for (const declared of [true, false]) {
    const cancel = vi.fn();
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(32));
              controller.enqueue(new Uint8Array(34));
            },
            cancel,
          }),
          { headers: declared ? { 'content-length': '66' } : {} },
        ),
    );
    await expect(
      downloadRemoteWorkbook(new URL(file.download_url), 64),
    ).rejects.toThrow('workbook_too_large');
    expect(cancel).toHaveBeenCalled();
  }
});

it('rejects failed or redirected requests, non-ZIP data and signed URL leakage', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('not ZIP'))
    .mockResolvedValueOnce(Response.redirect('https://other.example.test'))
    .mockRejectedValueOnce(new Error(file.download_url))
    .mockResolvedValueOnce(new Response('expired', { status: 403 }));
  vi.stubGlobal('fetch', fetch);

  const url = new URL(file.download_url);
  await expect(downloadRemoteWorkbook(url, 1024)).rejects.toThrow(
    'invalid_file',
  );
  for (let i = 0; i < 3; i++) {
    const failure = await downloadRemoteWorkbook(url, 1024).catch(
      (error) => error,
    );
    expect(failure).toMatchObject({ message: 'download_failed' });
    expect(JSON.stringify(failure)).not.toContain('private-token');
    expect(failure.cause).toBeUndefined();
  }
});

it('passes a deadline and propagates caller cancellation without leaking its reason', async () => {
  const caller = new AbortController();
  const fetch = vi.fn(async (_url: URL, init: RequestInit) => {
    return new Promise<Response>((_, reject) => {
      init.signal?.addEventListener(
        'abort',
        () => reject(init.signal?.reason),
        { once: true },
      );
    });
  });
  vi.stubGlobal('fetch', fetch);
  const download = downloadRemoteWorkbook(
    new URL(file.download_url),
    1024,
    caller.signal,
  );
  caller.abort(file.download_url);
  await expect(download).rejects.toThrow('download_failed');
});
