import { describe, expect, it } from 'vitest';
import { readBoundedBody, readJsonBody } from './body.js';

function post(body: BodyInit, headers: Record<string, string> = {}) {
  return new Request('https://app.test/x', { method: 'POST', body, headers });
}

describe('readBoundedBody', () => {
  it('reads a body within the limit', async () => {
    const bytes = await readBoundedBody(post('hello'), 10);
    expect(new TextDecoder().decode(bytes)).toBe('hello');
  });

  it('refuses a declared length over the limit before reading', async () => {
    const request = post('x', { 'content-length': '1000' });
    await expect(readBoundedBody(request, 10)).rejects.toMatchObject({
      status: 413,
    });
  });

  it('refuses a streamed body over the limit even with no declared length', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8));
        controller.enqueue(new Uint8Array(8));
        controller.close();
      },
    });
    const request = new Request('https://app.test/x', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit);
    await expect(readBoundedBody(request, 10)).rejects.toMatchObject({
      status: 413,
    });
  });

  it('answers 400 for invalid JSON', async () => {
    await expect(readJsonBody(post('{nope'))).rejects.toMatchObject({
      status: 400,
    });
  });
});
