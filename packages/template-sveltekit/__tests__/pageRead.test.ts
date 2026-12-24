import { expect, it } from 'vitest';
import { asPageRead } from '../host/page-read.js';

it('reads the page as a GET after a form post, keeping the session', () => {
  const url = new URL('http://127.0.0.1/workbook?upload=1&/preview');
  const cookies = { get: () => 'session' };
  const event = {
    url,
    cookies,
    locals: { user: { id: 'owner' } },
    request: new Request(url, {
      method: 'POST',
      headers: { cookie: 'a=b', 'x-kept': 'yes' },
      body: new URLSearchParams({ openingOn: '2026-01-01' }),
    }),
  };
  const read = asPageRead(event);
  expect(read.request.method).toBe('GET');
  expect(read.request.headers.get('x-kept')).toBe('yes');
  expect(read.request.headers.get('content-type')).toBeNull();
  expect(read.cookies).toBe(cookies);
  expect(read.locals).toBe(event.locals);
  expect(event.request.method).toBe('POST');
  expect(event.request.bodyUsed).toBe(false);
});
